/**
 * 虾滑（XiaHua）Windows 极速一步直解 NSIS 安装器构建器。
 *
 * 为什么替代 electron-builder 默认 NSIS（提速 5x~8x）：
 * - electron-builder v26 默认 `extractUsing7za` 会用 32 位单线程 Nsis7z 先将 1.5 万+ 零散文件
 *   解压到 `%TEMP%\nsXXXX\7z-out`（触发 Defender 第 1 遍查杀），再用 `CopyFiles` 整份复制到 `$INSTDIR`
 *   （触发 Defender 第 2 遍查杀，跨盘更慢），最后退出前再单线程删光 Temp 的 1.5 万+ 文件；
 *   升级时还会先跑旧版单线程卸载器，导致单次安装动辄 3~5 分钟！
 * - 本构建器生成标准 Unicode MUI2 NSIS 安装包，核心改进：
 *   1. 使用固实多线程 LZMA2 (`-t7z -mx=5 -ms=on -mmt=on`) 将 `win-unpacked` 打包为单个 `app-payload.7z`；
 *   2. 安装器内嵌 64 位 `7za.exe`（~550 KB），安装时直接一步多线程解压至目标 `$INSTDIR`，
 *      零 Temp 二次拷贝、零 1.5 万 Temp 文件清理；
 *   3. 覆盖升级时先对旧 `$INSTDIR` 做 NTFS 原子重命名（< 10ms），解压完成后由后台无窗进程静默清理旧目录，
 *      前台不阻塞等待删除旧版数万文件；
 *   4. 100% 沿用 electron-builder 的 Uninstall UUID (`eb18daf7-f019-5245-a08c-188f77e993bf`)、注册表项与快捷方式规范，
 *      从 v1.0.0 / v1.0.1 / v1.1.0 升级无缝衔接，卸载保留 `%APPDATA%\XiaHua` 用户数据。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const XIAHUA_UNINSTALL_UUID = 'eb18daf7-f019-5245-a08c-188f77e993bf';

function findInElectronBuilderCache(folderPrefix, relSubPath) {
  const cacheBase = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache');
  if (!fs.existsSync(cacheBase)) return '';
  for (const ent of fs.readdirSync(cacheBase, { withFileTypes: true })) {
    if (!ent.isDirectory() || !ent.name.startsWith(folderPrefix)) continue;
    const p1 = path.join(cacheBase, ent.name, relSubPath);
    if (fs.existsSync(p1)) return p1;
    // Nested versioned subfolder (e.g. Cache/nsis-3.0.4.1/nsis-3.0.4.1-xxxx/makensis.exe)
    for (const sub of fs.readdirSync(path.join(cacheBase, ent.name), { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const p2 = path.join(cacheBase, ent.name, sub.name, relSubPath);
      if (fs.existsSync(p2)) return p2;
    }
  }
  return '';
}

export function resolveNsisTools() {
  const makensis = findInElectronBuilderCache('nsis-3', 'makensis.exe')
    || findInElectronBuilderCache('nsis', 'makensis.exe');
  const sevenZa = findInElectronBuilderCache('7zip', path.join('bin', '7za.exe'));
  if (!makensis) {
    throw new Error('未在 electron-builder 缓存中找到 makensis.exe（请先执行一次 electron-builder 初始化缓存）');
  }
  if (!sevenZa) {
    throw new Error('未在 electron-builder 缓存中找到 64 位 7za.exe');
  }
  return { makensis, sevenZa };
}

function calcDirKb(dir) {
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.isFile()) bytes += fs.statSync(p).size;
    }
  }
  return Math.max(1, Math.round(bytes / 1024));
}

function escapeNsisStr(str) {
  return String(str).replace(/\$/g, '$$').replace(/"/g, '$\\"');
}

/**
 * 构建极速一步直解 NSIS 安装包。
 */
export function buildFastNsisInstaller({
  unpackedDir,
  outputExe,
  stagingDir,
  version,
  iconPath,
  uninstallUuid = XIAHUA_UNINSTALL_UUID,
  productName = 'XiaHua',
  displayName = `XiaHua ${version}`,
  shortcutName = 'XiaHua',
  publisher = 'gumustudio',
  description = '虾滑（XiaHua）— 面向游戏策划的 AI Agent 桌面工作台',
  compressionLevel = 5,
  skipShortcutsAndRegistry = false,
}) {
  const { makensis, sevenZa } = resolveNsisTools();
  fs.mkdirSync(stagingDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputExe), { recursive: true });

  const payload7z = path.join(stagingDir, 'app-payload.7z');
  fs.rmSync(payload7z, { force: true });

  // 1. 固实多线程 LZMA2 打包 win-unpacked（零非固实 17,000+ 块开销，解压快且包体更小）
  const tPack0 = Date.now();
  console.log(`[fast-installer] Packing solid 7z (mx=${compressionLevel}, solid=on, mmt=on)...`);
  const packRes = spawnSync(
    sevenZa,
    [
      'a',
      '-t7z',
      `-mx=${compressionLevel}`,
      '-m0=lzma2',
      '-ms=on',
      '-mmt=on',
      '-y',
      payload7z,
      '.',
    ],
    { cwd: unpackedDir, stdio: 'inherit' },
  );
  if (packRes.status !== 0 || !fs.existsSync(payload7z)) {
    throw new Error(`7za 打包 app-payload.7z 失败 (exit=${packRes.status})`);
  }
  const payloadMb = (fs.statSync(payload7z).size / 1048576).toFixed(1);
  console.log(`[fast-installer] Solid payload ready: ${payloadMb} MB (${((Date.now() - tPack0) / 1000).toFixed(1)}s)`);

  const estimatedKb = calcDirKb(unpackedDir);
  const nsiPath = path.join(stagingDir, 'xiahua-fast-installer.nsi');

  // 4 段数值版本号供 VIProductVersion 使用
  const verParts = String(version).replace(/[^0-9.]/g, '').split('.').filter(Boolean);
  while (verParts.length < 4) verParts.push('0');
  const viVersion = verParts.slice(0, 4).join('.');

  const regAndShortcutsBlock = skipShortcutsAndRegistry
    ? `; [bench mode] skipped registry and shortcuts`
    : `
  ; 复制图标用于「应用和功能」卸载列表显示
  CopyFiles /SILENT "${escapeNsisStr(iconPath)}" "$INSTDIR\\uninstallerIcon.ico"

  ; 写入卸载程序
  WriteUninstaller "$INSTDIR\\Uninstall ${escapeNsisStr(productName)}.exe"

  ; 写入与 electron-builder 100% 兼容的 HKCU 注册表键（覆盖升级无缝衔接、不产生重复条目）
  WriteRegStr HKCU "Software\\${escapeNsisStr(uninstallUuid)}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\\${escapeNsisStr(uninstallUuid)}" "KeepShortcuts" "true"
  WriteRegStr HKCU "Software\\${escapeNsisStr(uninstallUuid)}" "ShortcutName" "${escapeNsisStr(shortcutName)}"

  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "DisplayName" "${escapeNsisStr(displayName)}"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "DisplayVersion" "${escapeNsisStr(version)}"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "Publisher" "${escapeNsisStr(publisher)}"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "Comments" "${escapeNsisStr(description)}"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "DisplayIcon" "$INSTDIR\\XiaHua.exe,0"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "UninstallString" '"$INSTDIR\\Uninstall ${escapeNsisStr(productName)}.exe"'
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "QuietUninstallString" '"$INSTDIR\\Uninstall ${escapeNsisStr(productName)}.exe" /S'
  WriteRegDWORD HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "NoModify" 1
  WriteRegDWORD HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "NoRepair" 1
  WriteRegDWORD HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}" "EstimatedSize" ${estimatedKb}

  ; 创建桌面与开始菜单快捷方式
  CreateShortCut "$DESKTOP\\${escapeNsisStr(shortcutName)}.lnk" "$INSTDIR\\XiaHua.exe" "" "$INSTDIR\\XiaHua.exe" 0
  CreateShortCut "$SMPROGRAMS\\${escapeNsisStr(shortcutName)}.lnk" "$INSTDIR\\XiaHua.exe" "" "$INSTDIR\\XiaHua.exe" 0
`;

  const onInitBlock = skipShortcutsAndRegistry
    ? `
Function .onInit
FunctionEnd
`
    : `
Function .onInit
  ; 若用户未通过 /D= 指定目录，且存在旧版安装记录，则默认沿用旧版目录实现原地覆盖升级
  StrCmp $INSTDIR "" 0 +2
    StrCpy $INSTDIR "$LOCALAPPDATA\\Programs\\${escapeNsisStr(productName)}"
  ClearErrors
  ReadRegStr $0 HKCU "Software\\${escapeNsisStr(uninstallUuid)}" "InstallLocation"
  IfErrors skipPrevDir
  StrCmp $0 "" skipPrevDir
  ; 仅在命令行未传 /D= 时覆盖默认路径（$INSTDIR 仍等于默认 InstallDir）
  StrCmp $INSTDIR "$LOCALAPPDATA\\Programs\\${escapeNsisStr(productName)}" 0 skipPrevDir
    StrCpy $INSTDIR $0
  skipPrevDir:
FunctionEnd
`;

  const nsiContent = `\uFEFF; 虾滑（XiaHua）极速一步直解 NSIS 安装脚本（由 make-fast-installer.mjs 自动生成）
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

Name "${escapeNsisStr(productName)} ${escapeNsisStr(version)}"
OutFile "${escapeNsisStr(outputExe)}"
InstallDir "$LOCALAPPDATA\\Programs\\${escapeNsisStr(productName)}"
RequestExecutionLevel user
; 内部载荷已是固实 LZMA2，关闭 NSIS 外层二次压缩以实现瞬间写入临时单文件
SetCompress off
BrandingText "XiaHua ${escapeNsisStr(version)}"

VIProductVersion "${viVersion}"
VIAddVersionKey "ProductName" "${escapeNsisStr(productName)}"
VIAddVersionKey "CompanyName" "${escapeNsisStr(publisher)}"
VIAddVersionKey "FileDescription" "${escapeNsisStr(description)}"
VIAddVersionKey "FileVersion" "${escapeNsisStr(version)}"
VIAddVersionKey "ProductVersion" "${escapeNsisStr(version)}"
VIAddVersionKey "LegalCopyright" "Copyright © 2026 ${escapeNsisStr(publisher)}"

!define MUI_ICON "${escapeNsisStr(iconPath)}"
!define MUI_UNICON "${escapeNsisStr(iconPath)}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\\XiaHua.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 虾滑 (XiaHua)"

!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Var OldBackupDir

${onInitBlock}

Section "Install"
  InitPluginsDir
  SetDetailsPrint textonly

  ; 1. 若目标目录已有旧版，先安全结束正在运行的 XiaHua 进程树及独立 CUA 辅助进程，避免文件句柄占用
  IfFileExists "$INSTDIR\\XiaHua.exe" 0 skipKill
    DetailPrint "正在关闭正在运行的虾滑进程..."
    nsExec::ExecToStack 'taskkill /F /IM XiaHua.exe /T'
    Pop $0
    Pop $1
    nsExec::ExecToStack 'taskkill /F /IM dsh-cua-windows.exe /T'
    Pop $0
    Pop $1
    Sleep 350
  skipKill:

  ; 2. 极速覆盖升级：对旧目录做同盘原子重命名（< 10ms），避免前台阻塞删几万个旧文件
  StrCpy $OldBackupDir ""
  IfFileExists "$INSTDIR\\XiaHua.exe" 0 ensureDest
    DetailPrint "正在快速切换旧版本目录..."
    StrCpy $0 "$INSTDIR.__xiahua_old"
    ; 若上次残留有同名前缀目录，先尝试移走或加时间戳后缀
    IfFileExists "$0\\*.*" 0 tryRename
      System::Call 'kernel32::GetTickCount() i .r1'
      StrCpy $0 "$INSTDIR.__xiahua_old_$1"
    tryRename:
    ClearErrors
    Rename "$INSTDIR" "$0"
    IfErrors ensureDest
      StrCpy $OldBackupDir "$0"

  ensureDest:
  CreateDirectory "$INSTDIR"
  SetOutPath "$INSTDIR"

  ; 3. 仅释放 64 位 7za.exe 与单个固实压缩包到 $PLUGINSDIR（2 个文件，约 0.4 秒）
  DetailPrint "正在准备高速多线程解压引擎..."
  File "/oname=$PLUGINSDIR\\7za.exe" "${escapeNsisStr(sevenZa)}"
  File "/oname=$PLUGINSDIR\\app-payload.7z" "${escapeNsisStr(payload7z)}"

  ; 4. 核心提速：64 位多线程 7za 一步直接解压到目标 $INSTDIR（-bb0 静默零 UI 刷屏，零 Temp 二次复制）
  DetailPrint "正在高速多线程解压安装 XiaHua ${escapeNsisStr(version)}..."
  nsExec::ExecToStack '"$PLUGINSDIR\\7za.exe" x -y -bb0 -mmt=on "$PLUGINSDIR\\app-payload.7z" -o"$INSTDIR"'
  Pop $0
  Pop $1
  Delete "$PLUGINSDIR\\app-payload.7z"

  \${If} $0 != 0
    ; 异常回滚：若提取失败且有旧版备份，自动恢复旧版
    \${If} $OldBackupDir != ""
      RMDir /r "$INSTDIR"
      Rename "$OldBackupDir" "$INSTDIR"
    \${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "解压安装失败（7za 退出码: $0）。请确认磁盘空间充足且未有程序锁定安装目录后重试。"
    Abort
  \${EndIf}

  DetailPrint "正在完成安装配置与快捷方式..."
  ${regAndShortcutsBlock}

  ; 5. 后台无窗静默清理旧版目录（零控制台闪烁，用户立刻进入完成页无需干等）
  \${If} $OldBackupDir != ""
    StrCpy $R9 '/c ping 127.0.0.1 -n 2 >nul & rmdir /s /q "$OldBackupDir"'
    System::Call 'shell32::ShellExecuteW(p 0, w "open", w "cmd.exe", w R9, p 0, i 0)'
  \${EndIf}

  DetailPrint "安装完成！"
SectionEnd

Section "Uninstall"
  SetDetailsPrint textonly
  DetailPrint "正在关闭虾滑进程..."
  nsExec::ExecToStack 'taskkill /F /IM XiaHua.exe /T'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /IM dsh-cua-windows.exe /T'
  Pop $0
  Pop $1
  Sleep 300

  DetailPrint "正在移除快捷方式与注册表项..."
  Delete "$DESKTOP\\${escapeNsisStr(shortcutName)}.lnk"
  Delete "$SMPROGRAMS\\${escapeNsisStr(shortcutName)}.lnk"
  DeleteRegKey HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}"
  DeleteRegKey HKCU "Software\\${escapeNsisStr(uninstallUuid)}"

  ; 严格保留 %APPDATA%\\XiaHua 用户数据，仅删除安装目录程序文件
  DetailPrint "正在移除安装目录文件..."
  RMDir /r "$INSTDIR"
SectionEnd
`;

  fs.writeFileSync(nsiPath, nsiContent, 'utf8');

  // 2. 编译极速 NSIS 安装包
  const tCompile0 = Date.now();
  console.log(`[fast-installer] Compiling Unicode MUI2 NSIS installer -> ${outputExe}`);
  const compileRes = spawnSync(makensis, ['/V2', nsiPath], { stdio: 'inherit' });
  if (compileRes.status !== 0 || !fs.existsSync(outputExe)) {
    throw new Error(`makensis 编译极速安装包失败 (exit=${compileRes.status})`);
  }
  const exeMb = (fs.statSync(outputExe).size / 1048576).toFixed(1);
  console.log(`[fast-installer] Built ${path.basename(outputExe)} (${exeMb} MB) in ${((Date.now() - tCompile0) / 1000).toFixed(1)}s`);

  fs.rmSync(payload7z, { force: true });
  return { outputExe, exeBytes: fs.statSync(outputExe).size };
}
