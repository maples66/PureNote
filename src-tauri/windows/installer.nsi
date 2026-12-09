; 素笺 Sujian —— 定制 Windows NSIS 安装脚本
; 特性：安装选项页含两个复选框 —— 创建桌面快捷方式、开机自动启动（HKCU Run）。
; 由缓存的 makensis 直接编译（标准 MUI2 + nsDialogs，不依赖 tauri 模板占位符）。
; 编译参数（makensis -D...）：EXE ICON OUT VERSION

Unicode true
!ifndef VERSION
  !define VERSION "0.1.0"
!endif
!define PRODUCT "素笺"
!define PRODUCT_EN "Sujian"
!define PUBLISHER "Sujian"
!define MAINBINARYNAME "sujian"
!define APPID "com.sujian.app"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT_EN}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"

!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh
!include WinVer.nsh

Name "${PRODUCT} ${VERSION}"
!ifdef OUT
  OutFile "${OUT}"
!else
  OutFile "sujian-setup.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT_EN}"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${PRODUCT}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey FileDescription "${PRODUCT}"
VIAddVersionKey LegalCopyright "${PUBLISHER}"

; ---------- MUI ----------
!define MUI_ABORTWARNING
!define MUI_ICON "${NSISDIR}\Contrib\Graphics\Icons\modern-install.ico"
!define MUI_UNICON "${NSISDIR}\Contrib\Graphics\Icons\modern-uninstall.ico"
!define MUI_WELCOMEPAGE_TITLE "欢迎安装 ${PRODUCT}"
!define MUI_WELCOMEPAGE_TEXT "一日一笺，落笔成书。$\r$\n$\r$\n点击 下一步 继续安装。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom OptionsPage OptionsPageLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${MAINBINARYNAME}.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${PRODUCT}"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var hDesktop
Var hAutostart

Function OptionsPage
  !insertmacro MUI_HEADER_TEXT "安装选项" "请选择要执行的操作"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 0 0 100% 14u "创建桌面快捷方式"
  Pop $hDesktop
  ${NSD_SetState} $hDesktop ${BST_CHECKED}

  ${NSD_CreateCheckbox} 0 22u 100% 14u "开机自动启动（登录时运行）"
  Pop $hAutostart
  ${NSD_SetState} $hAutostart ${BST_UNCHECKED}
FunctionEnd

Function OptionsPageLeave
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  File "${EXE}"
!ifdef ICON
  File /oname=icon.ico "${ICON}"
!endif

  ; 开始菜单快捷方式（始终创建）
  CreateDirectory "$SMPROGRAMS\${PRODUCT_EN}"
  CreateShortCut "$SMPROGRAMS\${PRODUCT_EN}\${PRODUCT}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icon.ico" 0

  ; 桌面快捷方式（复选框）
  ${NSD_GetState} $hDesktop $R0
  ${If} $R0 == ${BST_CHECKED}
    CreateShortCut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icon.ico" 0
  ${EndIf}

  ; 开机自启（复选框）
  ${NSD_GetState} $hAutostart $R1
  ${If} $R1 == ${BST_CHECKED}
    WriteRegStr HKCU "${RUNKEY}" "${PRODUCT_EN}" "$INSTDIR\${MAINBINARYNAME}.exe"
    DetailPrint "已启用开机自启动"
  ${Else}
    DeleteRegValue HKCU "${RUNKEY}" "${PRODUCT_EN}"
  ${EndIf}

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" "$INSTDIR\uninstall.exe /S"
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  DeleteRegValue HKCU "${RUNKEY}" "${PRODUCT_EN}"
  Delete "$DESKTOP\${PRODUCT}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_EN}\${PRODUCT}.lnk"
  RMDir "$SMPROGRAMS\${PRODUCT_EN}"
  Delete "$INSTDIR\${MAINBINARYNAME}.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"
SectionEnd
