; The updater starts NSIS before exiting. On Windows on Arm, XtaCache can
; still own the x64 image when the standard process check runs. Wait for all
; owners to release the file before that check, without requesting shutdown.
; Leave manual installations and their normal prompts alone.
Var QuarryUpdateGate
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    Push $0
    Push $1
    Push $2
    Push $3
    ; Only the verified in-app handoff opts into draining reconnects.
    ; The app's delete-on-close handle disappears when it exits. Recreate
    ; the signal before checking owners, including servers started in the gap.
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} "$0" "/QUARRYMCP" $1
    ${IfNot} ${Errors}
      StrCpy $3 32
      ${Do}
        ; CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE. Never overwrite a file.
        System::Call 'kernel32::CreateFileW(w "$INSTDIR\${MAINBINARYNAME}.exe.quarry-update", i 0x40000000, i 7, p 0, i 1, i 0x04000000, p 0) p .r0'
        ${If} $0 != -1
          StrCpy $QuarryUpdateGate $0
          ${ExitDo}
        ${EndIf}
        Sleep 150
        IntOp $3 $3 - 1
      ${LoopWhile} $3 > 0
      ${If} $0 == -1
        Abort
      ${EndIf}
    ${EndIf}
    ClearErrors
    ; A session can keep returning its original list even after the owner
    ; exits. Re-register the resource in a fresh session on each retry.
    StrCpy $3 32
    ${Do}
      !insertmacro RestartManager_StartSession $RestartManagerSession
      ${If} $RestartManagerSession == ""
        StrCpy $0 -1
        ${ExitDo}
      ${EndIf}
      !insertmacro RestartManager_RegisterFile $RestartManagerSession "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $0 == 0
        System::Call 'RSTRTMGR::RmGetList(i $RestartManagerSession, *i .r1, *i 0, p 0, *i .r2) i .r0'
      ${EndIf}
      !insertmacro RestartManager_EndSession $RestartManagerSession
      ${If} $0 != ${ERROR_MORE_DATA}
        ${ExitDo}
      ${EndIf}
      Sleep 150
      IntOp $3 $3 - 1
    ${LoopWhile} $3 > 0
    ; A new MCP session or another window may have opened after preflight.
    ; Do not let the passive installer force it to exit.
    ${If} $0 != 0
      nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $AppRunningMessage
      Abort $AppRunningMessage
    ${EndIf}
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $QuarryUpdateGate != ""
    Push $0
    StrCpy $0 $QuarryUpdateGate
    System::Call 'kernel32::CloseHandle(p r0)'
    Pop $0
    StrCpy $QuarryUpdateGate ""
  ${EndIf}
!macroend
