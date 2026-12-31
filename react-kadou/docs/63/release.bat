@echo off
setlocal EnableExtensions
REM ============================================================
REM  Kadou Release Menu (release.bat)
REM  Keeps the four original scripts untouched; this file only
REM  dispatches to them:
REM      build-backend.bat / build-frontend.bat
REM      deploy-backend.bat / deploy-frontend.bat
REM
REM  Where to run:
REM      [1]-[3] build  -> local dev machine
REM      [4]-[6] deploy -> server 63 (Administrator window)
REM
REM  NOTE: This file is ASCII-only on purpose. UTF-8 / Chinese
REM  text inside a .bat breaks cmd parsing on non-UTF8 Windows
REM  (the window closes immediately), so keep it ASCII.
REM ============================================================

set "DOCS=%~dp0"

:menu
cls
echo ============================================================
echo   Kadou Release Menu
echo ============================================================
echo    [1] Build backend    local   PyInstaller package kadou-api.exe
echo    [2] Build frontend   local   npm run build
echo    [3] Build all        local   1 + 2
echo    [4] Deploy backend   server  stop old - replace - start hidden - health
echo    [5] Deploy frontend  server  backup - overwrite C:\nginx\html
echo    [6] Deploy all       server  backend then frontend
echo    [0] Exit
echo ============================================================
echo   Note: build on this machine, deploy on server 63.
echo         Upload artifacts manually to api_new / build_new.
echo.

choice /c 1234560 /n /m " Select [0-6]: "
if errorlevel 7 goto :end
if errorlevel 6 goto :do_deploy_all
if errorlevel 5 goto :do_deploy_frontend
if errorlevel 4 goto :do_deploy_backend
if errorlevel 3 goto :do_build_all
if errorlevel 2 goto :do_build_frontend
if errorlevel 1 goto :do_build_backend
goto :menu

:do_build_backend
call :check_local
call "%DOCS%build-backend.bat"
goto :after_action

:do_build_frontend
call :check_local
call "%DOCS%build-frontend.bat"
goto :after_action

:do_build_all
call :check_local
call "%DOCS%build-backend.bat"
if errorlevel 1 goto :after_action
call "%DOCS%build-frontend.bat"
goto :after_action

:do_deploy_backend
call :check_server
if errorlevel 1 goto :menu
call "%DOCS%deploy-backend.bat"
call :verify
goto :after_action

:do_deploy_frontend
call :check_server
if errorlevel 1 goto :menu
call "%DOCS%deploy-frontend.bat"
call :verify
goto :after_action

:do_deploy_all
call :check_server
if errorlevel 1 goto :menu
call "%DOCS%deploy-backend.bat"
if errorlevel 1 (
  echo.
  echo [ERROR] Backend deploy failed. Frontend deploy aborted.
  echo         Check the message above / rollback first.
  goto :after_action
)
call "%DOCS%deploy-frontend.bat"
call :verify
goto :after_action

:after_action
echo.
echo [OK] Done. Returning to menu (press 0 to exit).
goto :menu

REM ---- environment check ----
:check_local
if not exist "%DOCS%..\..\package.json" (
  echo.
  echo [WARN] react-kadou project not found. This may not be the dev machine.
)
exit /b 0

:check_server
if exist "C:\kadou" exit /b 0
echo.
echo [WARN] C:\kadou not found. This may not be server 63.
choice /c YN /n /m "  Continue anyway? [Y] Yes  [N] Back to menu: "
if errorlevel 2 exit /b 1
exit /b 0

REM ---- post-deploy health check ----
:verify
echo.
echo ---- Service check ----
echo [backend 8000]
curl.exe -s http://127.0.0.1:8000/api/health
echo.
echo [nginx 3000]
curl.exe -s -o NUL -w "3000 -> %%{http_code}`n" http://127.0.0.1:3000/
echo.
exit /b 0

:end
endlocal
exit /b 0
