; Sena 安装卫生（Tauri NSIS 安装钩子，见 tauri.conf.json → bundle.windows.nsis.installerHooks）
;
; Tauri 自带的「已安装 → 先卸载再安装」只认注册表里登记的那一份，并且只关闭 $INSTDIR 里的进程。
; 下列情况会留下仍在运行 / 开机自启的旧版桌宠，与新版同时抢输入框、互相干扰趴墙：
;   1. 用户换过安装目录：旧目录的程序与卸载器残留；
;   2. 开机自启（HKCU\...\Run\SenaPromptPet）仍指向旧目录的 exe；
;   3. 默认目录 %LOCALAPPDATA%\SenaPromptPet 残留旧版（之后改装到别处）。
; 处理策略：
;   - PREINSTALL：收集上述候选目录，凡不是本次 $INSTDIR 且含 uninstall.exe 的，静默运行其自带卸载器
;     （/S /UPDATE：卸载器会自行关闭该目录正在运行的旧版；/UPDATE 保留用户数据、快捷方式与自启值）；
;   - POSTINSTALL：若用户原本开启了开机自启，把 Run 值改写为本次安装路径（格式与 auto-launch 一致）。
;
; 注意：本文件在 installer.nsi 中被 include 的位置早于 MAINBINARYNAME / PRODUCTNAME 等 !define 与
; $PassiveMode 等变量声明，所以下面的 Function 只使用 NSIS 内置变量；用到 Tauri 定义的逻辑都放在
; NSIS_HOOK_* 宏里（宏在 Section Install 中展开，届时所有定义都已就绪）。

!include LogicLib.nsh
!include FileFunc.nsh

!define SENA_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

Var SenaAutostartCmd
Var SenaCandRegistered
Var SenaCandUninstallKey
Var SenaCandAutostart
Var SenaCandDefault

; 入栈：目录字符串（可能带引号或末尾反斜杠）；出栈：规范化后的目录。
Function SenaNormalizeDir
  Exch $0
  Push $1
  StrCpy $1 $0 1
  StrCmp $1 '"' 0 +2
    StrCpy $0 $0 "" 1
  StrCpy $1 $0 1 -1
  StrCmp $1 '"' 0 +2
    StrCpy $0 $0 -1
  StrCpy $1 $0 1 -1
  StrCmp $1 "\" 0 +2
    StrCpy $0 $0 -1
  Pop $1
  Exch $0
FunctionEnd

; 入栈：Run 值命令行（auto-launch 写入格式为「<exe 路径> --autostart」，路径不加引号，也兼容带引号写法）；
; 出栈：exe 完整路径，解析失败为空串。
Function SenaExePathFromCommand
  Exch $0
  Push $1
  Push $2
  Push $3
  StrCpy $2 $0 1
  StrCmp $2 '"' 0 sena_unquoted
    StrCpy $0 $0 "" 1
    StrCpy $1 0
    sena_quoted_loop:
      StrCpy $2 $0 1 $1
      StrCmp $2 "" sena_not_found
      StrCmp $2 '"' sena_quoted_found
      IntOp $1 $1 + 1
      Goto sena_quoted_loop
    sena_quoted_found:
      StrCpy $0 $0 $1
      Goto sena_done
  sena_unquoted:
    StrLen $3 $0
    StrCpy $1 0
    sena_unquoted_loop:
      IntCmp $1 $3 sena_not_found 0 sena_not_found
      StrCpy $2 $0 4 $1
      StrCmp $2 ".exe" sena_unquoted_found ; StrCmp 不区分大小写
      IntOp $1 $1 + 1
      Goto sena_unquoted_loop
    sena_unquoted_found:
      IntOp $1 $1 + 4
      StrCpy $0 $0 $1
      Goto sena_done
  sena_not_found:
    StrCpy $0 ""
  sena_done:
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; 入栈：候选旧安装目录。若它不是本次安装目录且含 uninstall.exe，则静默运行其卸载器并清掉残留的卸载器与空目录。
Function SenaCleanupOrphanInstall
  Exch $R9
  Push $R8
  Push $0

  Push $R9
  Call SenaNormalizeDir
  Pop $R9
  Push $INSTDIR
  Call SenaNormalizeDir
  Pop $R8

  ${If} $R9 == ""
  ${OrIf} $R9 == $R8 ; StrCmp/== 不区分大小写，与 Windows 路径语义一致
    Goto sena_cleanup_done
  ${EndIf}
  ${IfNot} ${FileExists} "$R9\uninstall.exe"
    Goto sena_cleanup_done
  ${EndIf}

  DetailPrint "Sena: removing previous installation at $R9"
  ClearErrors
  ExecWait '"$R9\uninstall.exe" /S /UPDATE _?=$R9' $0
  ${If} ${Errors}
  ${OrIf} $0 <> 0
    DetailPrint "Sena: previous uninstaller at $R9 returned $0 (left in place)"
    Goto sena_cleanup_done
  ${EndIf}
  ; `_?=` 让卸载器原地运行且不自删，这里补删卸载器与（已空的）目录；非空目录保留。
  Delete "$R9\uninstall.exe"
  RMDir "$R9"

  sena_cleanup_done:
  Pop $0
  Pop $R8
  Pop $R9
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ; 先把所有候选读出来：旧卸载器会删除共享的 Uninstall 键，边读边卸会漏掉后面的候选。
  ReadRegStr $SenaAutostartCmd HKCU "${SENA_RUN_KEY}" "${PRODUCTNAME}"
  ReadRegStr $SenaCandRegistered SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $SenaCandUninstallKey SHCTX "${UNINSTKEY}" "InstallLocation"
  StrCpy $SenaCandAutostart ""
  ${If} $SenaAutostartCmd != ""
    Push $SenaAutostartCmd
    Call SenaExePathFromCommand
    Pop $SenaCandAutostart
    ${If} $SenaCandAutostart != ""
      ${GetParent} $SenaCandAutostart $SenaCandAutostart
    ${EndIf}
  ${EndIf}
  StrCpy $SenaCandDefault "$LOCALAPPDATA\${PRODUCTNAME}"

  Push $SenaCandRegistered
  Call SenaCleanupOrphanInstall
  Push $SenaCandUninstallKey
  Call SenaCleanupOrphanInstall
  Push $SenaCandAutostart
  Call SenaCleanupOrphanInstall
  Push $SenaCandDefault
  Call SenaCleanupOrphanInstall
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 保留用户的开机自启选择，但让它指向本次安装的 exe（与 tauri-plugin-autostart / auto-launch 写入格式一致）。
  ${If} $SenaAutostartCmd != ""
    WriteRegStr HKCU "${SENA_RUN_KEY}" "${PRODUCTNAME}" "$INSTDIR\${MAINBINARYNAME}.exe --autostart"
  ${EndIf}
!macroend
