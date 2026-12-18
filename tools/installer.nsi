; FuelFlow installer - plain NSIS build (SAC-safe, no build-time stub execution)
Unicode true
!include "MUI2.nsh"

!define APPNAME       "FuelFlow"
!define COMPANY       "Kamar Mashani F/S"
!define VERSION       "1.2.0"
!define SRCDIR        "C:\Users\User\Desktop\kamar-mashani-fs\release\win-unpacked"
!define ICON          "C:\Users\User\Desktop\kamar-mashani-fs\build\icon.ico"
!define UNINSTKEY     "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}"

Name "${APPNAME} ${VERSION}"
OutFile "C:\Users\User\Desktop\kamar-mashani-fs\release\FuelFlow Setup 1.2.0.exe"
InstallDir "$PROGRAMFILES64\FuelFlow"
InstallDirRegKey HKLM "Software\${APPNAME}" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "${COMPANY}"

VIProductVersion "1.2.0.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "CompanyName" "${COMPANY}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${APPNAME} Setup"
VIAddVersionKey "LegalCopyright" "${COMPANY}"

!define MUI_ICON   "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\FuelFlow.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APPNAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; Close a running instance so files can be overwritten on upgrade
  nsExec::Exec 'taskkill /F /IM FuelFlow.exe'

  SetOutPath "$INSTDIR"
  File /r "${SRCDIR}\*"

  WriteUninstaller "$INSTDIR\Uninstall FuelFlow.exe"

  CreateShortCut "$DESKTOP\FuelFlow.lnk" "$INSTDIR\FuelFlow.exe" "" "$INSTDIR\FuelFlow.exe" 0
  CreateDirectory "$SMPROGRAMS\FuelFlow"
  CreateShortCut "$SMPROGRAMS\FuelFlow\FuelFlow.lnk" "$INSTDIR\FuelFlow.exe" "" "$INSTDIR\FuelFlow.exe" 0
  CreateShortCut "$SMPROGRAMS\FuelFlow\Uninstall FuelFlow.lnk" "$INSTDIR\Uninstall FuelFlow.exe"

  WriteRegStr   HKLM "Software\${APPNAME}" "InstallDir" "$INSTDIR"
  WriteRegStr   HKLM "${UNINSTKEY}" "DisplayName"     "${APPNAME}"
  WriteRegStr   HKLM "${UNINSTKEY}" "DisplayVersion"  "${VERSION}"
  WriteRegStr   HKLM "${UNINSTKEY}" "Publisher"       "${COMPANY}"
  WriteRegStr   HKLM "${UNINSTKEY}" "DisplayIcon"     "$INSTDIR\FuelFlow.exe"
  WriteRegStr   HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr   HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall FuelFlow.exe"'
  WriteRegStr   HKLM "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall FuelFlow.exe" /S'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM FuelFlow.exe'
  Delete "$DESKTOP\FuelFlow.lnk"
  RMDir /r "$SMPROGRAMS\FuelFlow"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTKEY}"
  DeleteRegKey HKLM "Software\${APPNAME}"
SectionEnd
