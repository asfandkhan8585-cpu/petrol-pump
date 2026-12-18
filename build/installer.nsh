; Offline local database provisioning. Never replace an existing station book.
!macro customInit
  IfFileExists "D:\*.*" drive_ready
    MessageBox MB_OK|MB_ICONSTOP "FuelFlow needs a D: drive for its local database. Create or connect the D: drive, then run this setup again."
    Abort
  drive_ready:
!macroend

!macro customInstall
  CreateDirectory "D:\KamarMashaniFS_Data"
  ; Permit normal Windows users to save data after this elevated installer exits.
  nsExec::ExecToStack '"$SYSDIR\icacls.exe" "D:\KamarMashaniFS_Data" /grant "*S-1-5-32-545:(OI)(CI)M"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONSTOP "Could not configure write access to D:\KamarMashaniFS_Data. Setup cannot finish. Check the folder permissions and run setup again."
    Abort
  ${EndIf}
  IfFileExists "D:\KamarMashaniFS_Data\db.json" database_ready
    SetOutPath "D:\KamarMashaniFS_Data"
    SetOverwrite off
    File /oname=db.json "${BUILD_RESOURCES_DIR}\default-db.json"
    SetOverwrite on
  database_ready:
  SetOutPath "$INSTDIR"
!macroend
