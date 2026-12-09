; 素笺 PureNote —— 定制 Windows NSIS 安装脚本
; 用 MUI 组件页（Section）呈现可勾选项，最稳妥：
;   · 素笺主程序（必选）
;   · 创建桌面快捷方式（默认勾选）
;   · 开机自动启动（默认不勾）
; 编译参数：makensis -DEXE=.. -DICON=.. -DOUT=.. -DVERSION=..

Unicode true
!ifndef VERSION
  !define VERSION "0.1.0"
!endif
!define PRODUCT "素笺"
!define PRODUCT_EN "PureNote"
!define PUBLISHER "PureNote"
!define MAINBINARYNAME "purenote"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT_EN}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"

!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh

Name "${PRODUCT} ${VERSION}"
!ifdef OUT
  OutFile "${OUT}"
!else
  OutFile "purenote-setup.exe"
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
!define MUI_COMPONENTSPAGE_SMALLDESC

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${MAINBINARYNAME}.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${PRODUCT}"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

; ---------- 安装节 ----------
Section "素笺主程序" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "${EXE}"
!ifdef ICON
  File /oname=icon.ico "${ICON}"
!endif

  ; 开始菜单快捷方式（始终创建）
  CreateDirectory "$SMPROGRAMS\${PRODUCT_EN}"
  CreateShortCut "$SMPROGRAMS\${PRODUCT_EN}\${PRODUCT}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icon.ico" 0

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

Section "创建桌面快捷方式" SecDesktop
  CreateShortCut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section /o "开机自动启动（登录时运行）" SecAutostart
  WriteRegStr HKCU "${RUNKEY}" "${PRODUCT_EN}" "$INSTDIR\${MAINBINARYNAME}.exe"
  DetailPrint "已启用开机自启动"
SectionEnd

; ---------- 卸载 ----------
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
