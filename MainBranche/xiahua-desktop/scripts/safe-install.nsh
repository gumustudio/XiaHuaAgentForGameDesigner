; 旧版允许自选目录，只识别注册位置与实际结构都吻合的安装。不能按进程名强制结束应用。
!macro RequireIdle exe
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${exe}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r8'
  ${If} $8 == -1
    MessageBox MB_OK|MB_ICONEXCLAMATION "虾滑仍在运行或文件被占用。请保存修改，从托盘彻底退出后重试。" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r8)'
!macroend

!macro VerifyInstalled
  ReadRegStr $7 HKCU "Software\${APP_GUID}" "InstallLocation"
  ${If} $7 != $INSTDIR
  ${OrIfNot} ${FileExists} "$INSTDIR\XiaHua.exe"
  ${OrIfNot} ${FileExists} "$INSTDIR\resources\app.asar"
  ${OrIfNot} ${FileExists} "$INSTDIR\resources\runtime\node.exe"
    MessageBox MB_OK|MB_ICONSTOP "目标目录不是已注册的虾滑安装目录。请使用独立空目录。" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro RequireIdle "XiaHua.exe"
  !insertmacro RequireIdle "resources\runtime\node.exe"
!macroend

; 在同一卷展开新版本，安装检查通过前不改旧目录。
!macro StagePayload
  StrCpy $OldBackupDir ""
  StrCpy $OldHash "legacy"
  FindFirst $0 $1 "$INSTDIR\*.*"
  scanDirectory:
    StrCmp $1 "" emptyDirectory
    StrCmp $1 "." nextEntry
    StrCmp $1 ".." nextEntry
    FindClose $0
    !insertmacro VerifyInstalled
    ReadRegStr $OldHash HKCU "Software\${APP_GUID}" "ManifestSHA256"
    StrCmp $OldHash "" 0 +2
      StrCpy $OldHash "legacy"
    StrCpy $OldBackupDir "$INSTDIR.__xiahua_old"
    System::Call 'kernel32::GetTickCount() i .r1'
    StrCpy $OldBackupDir "$OldBackupDir._$1"
    Goto prepareStage
  nextEntry:
    FindNext $0 $1
    IfErrors emptyDirectory
    Goto scanDirectory
  emptyDirectory:
    FindClose $0
  prepareStage:
    ${GetParent} "$INSTDIR" $2
    StrCmp $2 "" stageError
    ClearErrors
    CreateDirectory "$2"
    GetTempFileName $Stage "$2"
    IfErrors stageError
    StrCmp $Stage "" stageError
    Delete "$Stage"
    IfErrors stageError
    CreateDirectory "$Stage"
    IfErrors stageError
    Goto stageReady
  stageError:
    MessageBox MB_OK|MB_ICONSTOP "无法创建独立的安装临时目录。" /SD IDOK
    SetErrorLevel 2
    Abort
  stageReady:
!macroend

!macro SwitchVersion
  ${If} $0 != 0
  ${OrIfNot} ${FileExists} "$Stage\XiaHua.exe"
  ${OrIfNot} ${FileExists} "$Stage\resources\xiahua-manifest.json"
    Goto switchError
  ${EndIf}
  ClearErrors
  ${If} $OldBackupDir != ""
    Rename "$INSTDIR" "$OldBackupDir"
    IfErrors switchError
  ${Else}
    ; 仅尝试移除空目录，有文件则后面的 Rename 失败，绝不覆盖。
    RMDir "$INSTDIR"
  ${EndIf}
  ClearErrors
  Rename "$Stage" "$INSTDIR"
  IfErrors 0 switched
  ${If} $OldBackupDir != ""
    ClearErrors
    Rename "$OldBackupDir" "$INSTDIR"
    IfErrors 0 switchError
    MessageBox MB_OK|MB_ICONSTOP "旧版目录已保留在 $OldBackupDir，请检查磁盘。" /SD IDOK
  ${EndIf}
  switchError:
    ; Stage 只能来自上方新建的空临时目录。
    RMDir /r "$Stage"
    MessageBox MB_OK|MB_ICONSTOP "解压或切换版本失败，请确认磁盘空间和文件占用。" /SD IDOK
    SetErrorLevel 2
    Abort
  switched:
!macroend

!macro CleanOwned target expected
  File "/oname=$PLUGINSDIR\installed-files.cjs" "${CLEAN_HELPER}"
  nsExec::ExecToStack '"$PLUGINSDIR\node.exe" "$PLUGINSDIR\installed-files.cjs" "${target}" "${expected}" "$INSTDIR\resources\xiahua-manifest.json" "${MANIFEST_HASH}"'
  Pop $0
  Pop $1
!macroend
