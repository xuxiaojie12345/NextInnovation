@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  一次性注册「开机自启 + 健康看门狗」计划任务
REM  执行位置：【远程63】服务器，右键「以管理员身份运行」
REM
REM  注册内容：
REM    kadou-api-autostart    计算机启动时 -> C:\kadou\api\start-api.bat（SYSTEM・最高权限）
REM    kadou-nginx-autostart  计算机启动时 -> C:\nginx\nginx.exe -p C:\nginx
REM    kadou-api-watchdog     每 3 分钟    -> C:\kadou\watchdog-backend.bat
REM
REM  卸载：register-tasks.bat delete
REM  说明：任务以 SYSTEM 运行，无需登录、无可见窗口（等价于 Linux 的 systemd）
REM ============================================================

set "API_BAT=C:\kadou\api\start-api.bat"
set "NGINX_DIR=C:\nginx"
set "WATCHDOG=C:\kadou\watchdog-backend.bat"
set "WD_SRC=%~dp0watchdog-backend.bat"

net session >nul 2>&1
if errorlevel 1 (
  echo [ERROR] 请以管理员身份运行本脚本。
  pause
  exit /b 1
)

if /i "%~1"=="delete" goto :uninstall

echo ============================================================
echo  注册开机自启 + 看门狗任务
echo ============================================================

if not exist "%API_BAT%" (
  echo [ERROR] 未找到 %API_BAT%
  pause
  exit /b 1
)
if not exist "%NGINX_DIR%\nginx.exe" (
  echo [ERROR] 未找到 %NGINX_DIR%\nginx.exe
  pause
  exit /b 1
)

REM ---- 看门狗脚本部署到 C:\kadou ----
if exist "%WD_SRC%" (
  if not exist "C:\kadou" mkdir "C:\kadou"
  copy /y "%WD_SRC%" "%WATCHDOG%" >nul
  echo [OK] 看门狗已部署：%WATCHDOG%
) else (
  if not exist "%WATCHDOG%" (
    echo [ERROR] 未找到 watchdog-backend.bat（请与本脚本放在同一目录，或先复制到 C:\kadou）
    pause
    exit /b 1
  )
  echo [OK] 使用已有的看门狗：%WATCHDOG%
)

echo.
echo [1/3] 注册后端开机自启...
schtasks /Create /TN "kadou-api-autostart" /SC ONSTART /RU "SYSTEM" /RL HIGHEST /F /TR "%API_BAT%"
if errorlevel 1 goto :err

echo.
echo [2/3] 注册 Nginx 开机自启...
schtasks /Create /TN "kadou-nginx-autostart" /SC ONSTART /RU "SYSTEM" /RL HIGHEST /F /TR "%NGINX_DIR%\nginx.exe -p %NGINX_DIR%"
if errorlevel 1 goto :err

echo.
echo [3/3] 注册健康看门狗（每 3 分钟）...
schtasks /Create /TN "kadou-api-watchdog" /SC MINUTE /MO 3 /RU "SYSTEM" /RL HIGHEST /F /TR "%WATCHDOG%"
if errorlevel 1 goto :err

echo.
echo ============================================================
echo  注册完成
echo ------------------------------------------------------------
echo  立即执行一次看门狗（验证用）：
echo    schtasks /Run /TN "kadou-api-watchdog"
echo  查看任务：
echo    schtasks /Query /TN "kadou-api-watchdog" /V /FO LIST
echo  查看日志：
echo    type C:\kadou\watchdog.log
echo  卸载全部任务：
echo    register-tasks.bat delete
echo ============================================================
echo.
pause
exit /b 0

:uninstall
echo ============================================================
echo  卸载任务
echo ============================================================
schtasks /Delete /TN "kadou-api-watchdog" /F
schtasks /Delete /TN "kadou-nginx-autostart" /F
schtasks /Delete /TN "kadou-api-autostart" /F
echo.
echo [OK] 已删除 3 个任务（不存在的会提示「找不到」）
pause
exit /b 0

:err
echo.
echo [ERROR] 任务注册失败，请确认以管理员身份运行。
pause
exit /b 1
