; Windows Sandbox can inherit WebView2 registration without the runtime files.
; The default NSIS check accepts that registration. Repair it before installing
; the app, using the same Microsoft offline installer supplied by Tauri.
!macro EASY_TYPE_FIND_WEBVIEW2
  StrCpy $R8 ""
  ReadRegStr $R9 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${If} ${FileExists} "$PROGRAMFILES32\Microsoft\EdgeWebView\Application\$R9\msedgewebview2.exe"
    StrCpy $R8 "ready"
  ${EndIf}
  ReadRegStr $R9 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${If} ${FileExists} "$LOCALAPPDATA\Microsoft\EdgeWebView\Application\$R9\msedgewebview2.exe"
    StrCpy $R8 "ready"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  Push $R8
  Push $R9
  !insertmacro EASY_TYPE_FIND_WEBVIEW2
  ${If} $R8 != "ready"
    InitPluginsDir
    File "/oname=$PLUGINSDIR\EasyType-WebView2.exe" "${WEBVIEW2INSTALLERPATH}"
    DetailPrint "Repairing the Microsoft Edge WebView2 Runtime..."
    ExecWait '"$PLUGINSDIR\EasyType-WebView2.exe" /silent /install' $R9
    !insertmacro EASY_TYPE_FIND_WEBVIEW2
    ${If} $R8 != "ready"
      MessageBox MB_ICONSTOP "Microsoft Edge WebView2 could not be installed. Please retry the Easy Type installer." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend
