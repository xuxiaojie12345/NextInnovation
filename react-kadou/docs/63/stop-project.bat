@echo off
setlocal EnableExtensions
REM ============================================================
REM  Stop deployed Kadou project (server 63)
REM    1. Disable scheduled tasks (watchdog / autostart / log-cleanup)
REM    2. Stop backend  : C:\kadou\api\kadou-api.exe  (port 8000)
REM    3. Stop frontend : C:\nginx\nginx.exe          (port 3000)
REM  NOTE:
REM    - MySQL is NOT stopped (may be shared with another instance).
REM    - Scheduled tasks are DISABLED (not deleted); re-enable them
REM      to restore auto-start / watchdog.
REM ============================================================

REM ---- require Administrator ----
net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] Please run this script as Administrator.
  echo.
  pause
  exit /b 1
)

set "NGINX_DIR=C:\nginx"

echo.
echo [1/4] Disable scheduled tasks ...
schtasks /End /TN "kadou-api-watchdog" >nul 2>&1
schtasks /Change /TN "kadou-api-watchdog" /DISABLE >nul 2>&1
schtasks /Change /TN "kadou-api-autostart" /DISABLE >nul 2>&1
schtasks /Change /TN "kadou-nginx-autostart" /DISABLE >nul 2>&1
schtasks /Change /TN "kadou-log-cleanup" /DISABLE >nul 2>&1
echo       done.

echo.
echo [2/4] Stop backend (kadou-api.exe) ...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'kadou-api.exe' -and $_.ExecutablePath -like 'C:\kadou\api\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
echo       done.

echo.
echo [3/4] Stop frontend (nginx.exe) ...
if exist "%NGINX_DIR%\nginx.exe" (
  "%NGINX_DIR%\nginx.exe" -p "%NGINX_DIR%" -s stop >nul 2>&1
)
timeout /t 2 /nobreak >nul
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'nginx.exe' -and $_.ExecutablePath -like 'C:\nginx\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
echo       done.

echo.
echo [4/4] Verify ...
tasklist /FI "IMAGENAME eq kadou-api.exe" 2>nul | find /i "kadou-api.exe" >nul
if errorlevel 1 (echo   kadou-api.exe : STOPPED) else (echo   kadou-api.exe : STILL RUNNING)
tasklist /FI "IMAGENAME eq nginx.exe" 2>nul | find /i "nginx.exe" >nul
if errorlevel 1 (echo   nginx.exe     : STOPPED) else (echo   nginx.exe     : STILL RUNNING)
echo.
echo   Listening ports (should be empty):
netstat -ano | findstr ":8000" | findstr LISTENING
netstat -ano | findstr ":3000" | findstr LISTENING
echo.
echo [OK] Project stopped. Scheduled tasks are DISABLED.
echo      To resume, re-enable tasks and start backend / nginx:
echo        schtasks /Change /TN "kadou-api-watchdog" /ENABLE
echo        schtasks /Change /TN "kadou-api-autostart" /ENABLE
echo        schtasks /Change /TN "kadou-nginx-autostart" /ENABLE
echo        schtasks /Change /TN "kadou-log-cleanup" /ENABLE
echo        schtasks /Run /TN "kadou-api-autostart"
echo        C:\nginx\nginx.exe -p C:\nginx
echo.
pause
endlocal
exit /b 0
