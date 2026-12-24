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
 *   2. 解压到同盘临时目录，成功后切换，失败时保留原安装；
 *   3. 升级和卸载只清理清单中内容未变化的程序文件，不强制关闭进程；
 *   4. 100% 沿用 electron-builder 的 Uninstall UUID (`eb18daf7-f019-5245-a08c-188f77e993bf`)、注册表项与快捷方式规范，
 *      从 v1.0.0 / v1.0.1 / v1.1.0 升级无缝衔接，卸载保留 `%APPDATA%\XiaHua` 用户数据。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import installedFiles from './installed-files.cjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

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
  return String(str).replace(/\$/g, () => '$$').replace(/"/g, '$\\"');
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

  const manifest = JSON.stringify(installedFiles.createManifest(unpackedDir));
  const manifestHash = installedFiles.digest(manifest);
  fs.writeFileSync(path.join(unpackedDir, installedFiles.MANIFEST), manifest);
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
  WriteRegStr HKCU "Software\\${escapeNsisStr(uninstallUuid)}" "ManifestSHA256" "${manifestHash}"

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

  // 测试包永远绑定打包时的独立临时目录，不接受 /D 覆写，也不读取真实安装记录。
  const testDir = path.join(stagingDir, 'isolated install');
  if (skipShortcutsAndRegistry) {
    const relative = path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(stagingDir));
    if (relative.startsWith('..') || path.isAbsolute(relative) || !relative) throw new Error('测试包必须在独立临时目录构建');
  }
  const onInitBlock = skipShortcutsAndRegistry
    ? `
Function .onInit
  StrCpy $INSTDIR "${escapeNsisStr(testDir)}"
  SetSilent silent
FunctionEnd
`
    : `
Function .onInit
  ; NSIS 不接受带引号的 /D 参数，不能静默回退到默认的真实安装目录。
  \${StrStr} $1 $CMDLINE '"/D='
  \${StrStr} $2 $CMDLINE '/D="'
  \${If} $1 != ""
  \${OrIf} $2 != ""
    MessageBox MB_OK|MB_ICONSTOP "安装路径参数无效，请在安装向导中选择目录。" /SD IDOK
    SetErrorLevel 2
    Abort
  \${EndIf}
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
!include "StrFunc.nsh"
${skipShortcutsAndRegistry ? '' : '${StrStr}'}

Name "${escapeNsisStr(productName)} ${escapeNsisStr(version)}"
OutFile "${escapeNsisStr(outputExe)}"
InstallDir "${skipShortcutsAndRegistry ? escapeNsisStr(testDir) : '$LOCALAPPDATA\\Programs\\' + escapeNsisStr(productName)}"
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

!define APP_GUID "${skipShortcutsAndRegistry ? 'XiaHua-isolated-test' : escapeNsisStr(uninstallUuid)}"
!define MANIFEST_HASH "${manifestHash}"
!define CLEAN_HELPER "${escapeNsisStr(path.join(scriptDir, 'installed-files.cjs'))}"
Var OldBackupDir
Var OldHash
Var Stage
!include "${escapeNsisStr(path.join(scriptDir, 'safe-install.nsh'))}"

${onInitBlock}

Section "Install"
  InitPluginsDir
  SetDetailsPrint textonly

  SetOutPath "$PLUGINSDIR"
  !insertmacro StagePayload

  ; 3. 仅释放 64 位 7za.exe 与单个固实压缩包到 $PLUGINSDIR（2 个文件，约 0.4 秒）
  DetailPrint "正在准备高速多线程解压引擎..."
  File "/oname=$PLUGINSDIR\\7za.exe" "${escapeNsisStr(sevenZa)}"
  File "/oname=$PLUGINSDIR\\app-payload.7z" "${escapeNsisStr(payload7z)}"

  ; 4. 先在目标卷验证解压，旧版继续可用，切换失败时可原地恢复。
  DetailPrint "正在高速多线程解压安装 XiaHua ${escapeNsisStr(version)}..."
  nsExec::ExecToStack '"$PLUGINSDIR\\7za.exe" x -y -bb0 -mmt=on "$PLUGINSDIR\\app-payload.7z" -o"$Stage"'
  Pop $0
  Pop $1
  Delete "$PLUGINSDIR\\app-payload.7z"

  !insertmacro SwitchVersion

  DetailPrint "正在完成安装配置与快捷方式..."
  ${regAndShortcutsBlock}

  \${If} $OldBackupDir != ""
    DetailPrint "正在核对旧版安装文件..."
    CopyFiles /SILENT "$INSTDIR\\resources\\runtime\\node.exe" "$PLUGINSDIR"
    !insertmacro CleanOwned "$OldBackupDir" "$OldHash"
    \${If} $0 == 0
      Delete "$OldBackupDir\\Uninstall ${escapeNsisStr(productName)}.exe"
      RMDir "$OldBackupDir"
    \${EndIf}
    IfFileExists "$OldBackupDir\\*.*" 0 +2
      DetailPrint "未匹配的旧文件已保留在 $OldBackupDir"
  \${EndIf}

  DetailPrint "安装完成！"
SectionEnd

Section "Uninstall"
  SetDetailsPrint textonly
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  !insertmacro VerifyInstalled
  CopyFiles /SILENT "$INSTDIR\\resources\\runtime\\node.exe" "$PLUGINSDIR"
  DetailPrint "正在核对安装清单..."
  !insertmacro CleanOwned "$INSTDIR" "\${MANIFEST_HASH}"
  \${If} $0 != 0
    MessageBox MB_OK|MB_ICONSTOP "安装清单校验失败或文件被占用，已停止卸载。" /SD IDOK
    SetErrorLevel 2
    Abort
  \${EndIf}

  DetailPrint "正在移除快捷方式与注册表项..."
  Delete "$DESKTOP\\${escapeNsisStr(shortcutName)}.lnk"
  Delete "$SMPROGRAMS\\${escapeNsisStr(shortcutName)}.lnk"
  DeleteRegKey HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsisStr(uninstallUuid)}"
  DeleteRegKey HKCU "Software\\${escapeNsisStr(uninstallUuid)}"

  ; 严格保留 %APPDATA%\\XiaHua 用户数据，仅删除安装目录程序文件
  DetailPrint "正在移除安装目录文件..."
  Delete "$INSTDIR\\Uninstall ${escapeNsisStr(productName)}.exe"
  RMDir "$INSTDIR"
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
