; Before an update or a removal the open program closes in the clean way, with its database.
; Its own "--quit" waits until it is gone. Only what is still there after that is ended here.
!macro customCheckAppRunning
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
  ${endIf}
  ; The window program's own file may be gone (a virus scanner took it away) while its server and database still run.
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${orIf} ${FileExists} "$INSTDIR\resources\runtime\*.*"
    System::Call 'kernel32::SetEnvironmentVariable(t "PROGRAM_FOLDER", t "$INSTDIR\")'
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Start-Sleep -Milliseconds 500; $$left = Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.Name -notlike 'Uninstall*' -and $$_.ExecutablePath.StartsWith($$env:PROGRAM_FOLDER, 'CurrentCultureIgnoreCase') }; if ($$left) { $$left | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }; Start-Sleep 2 }"`
    Pop $0
  ${endIf}
!macroend

; The installer keeps a copy of itself for an updater. This program has none (a newer file is installed by hand),
; so the copy would only take up space, and nothing would ever delete it.
!macro removeInstallerCopy
  Delete "$LOCALAPPDATA\sales-suite-updater\installer.exe"
  RMDir "$LOCALAPPDATA\sales-suite-updater"
!macroend
!macro customInstall
  !insertmacro removeInstallerCopy
!macroend
!macro customUnInstall
  !insertmacro removeInstallerCopy
!macroend
