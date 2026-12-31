@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  前端一键部署（在【远程63】服务器、以管理员身份执行）
REM  对应 Runbook 第 7.2 节
REM  前提：本地 build\* 已上传到 C:\kadou\build_new
REM  说明：静态文件覆盖即可，不需要重启后端，也不需要重载 Nginx
REM ============================================================

set "STAGE=C:\kadou\build_new"
set "TARGET=C:\nginx\html"
set "BACKUP=C:\kadou\backup"
set "SITE_URL=http://127.0.0.1:3000"

echo ============================================================
echo  前端部署（服务器）
echo  新版本：%STAGE%
echo  部署到：%TARGET%
echo ============================================================

net session >nul 2>&1
if errorlevel 1 echo [WARN] 当前不是管理员窗口，写入 %TARGET% 可能失败。

if not exist "%STAGE%\index.html" (
  echo [ERROR] 未找到新前端：%STAGE%\index.html
  echo         请先把本地 build\* 上传到 %STAGE%
  pause
  exit /b 1
)

if not exist "%TARGET%" mkdir "%TARGET%"
if not exist "%BACKUP%" mkdir "%BACKUP%"

for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmmss"') do set "STAMP=%%I"

echo.
echo [1/3] 备份当前前端到 %BACKUP%\html_%STAMP% ...
robocopy "%TARGET%" "%BACKUP%\html_%STAMP%" /E /NFL /NDL /NJH /NJS /NP >nul

echo [2/3] 覆盖前端文件（镜像，删除多余旧文件）...
robocopy "%STAGE%" "%TARGET%" /MIR /NFL /NDL /NJH /NJS /NP
if errorlevel 8 goto :err

if not exist "%TARGET%\index.html" (
  echo [ERROR] 覆盖后未找到 %TARGET%\index.html
  goto :err
)

echo [3/3] 检查 Nginx 进程...
tasklist /FI "IMAGENAME eq nginx.exe" 2>nul | findstr /i "nginx.exe" >nul
if errorlevel 1 (
  echo [WARN] Nginx 未运行，请到 C:\nginx 执行：.\nginx.exe -t 然后 Start-Process .\nginx.exe
)

echo.
echo ============================================================
echo  部署完成
echo  备份目录：%BACKUP%\html_%STAMP%
echo  验证：浏览器打开 %SITE_URL%，按 Ctrl+F5 强制刷新
echo  回滚：把该备份目录内容覆盖回 %TARGET%
echo ============================================================
echo.
pause
exit /b 0

:err
echo.
echo [ERROR] 部署失败。
echo   - 回滚：把 %BACKUP%\html_%STAMP% 内容覆盖回 %TARGET%
echo   - 检查源目录 %STAGE% 是否完整（应包含 index.html、static\、asset-manifest.json）
pause
exit /b 1
