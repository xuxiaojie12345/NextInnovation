@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  后端一键部署（在【远程63】服务器、以管理员身份执行）
REM  对应 Runbook 第 7.1 节
REM  前提：本地打包的 dist\kadou-api\* 已上传到 C:\kadou\api_new
REM  说明：默认单实例（8000）。多实例请按 Runbook 第 12 节调整下面的
REM        TARGET / STAGE / API_PORT（实例 B：C:\kadou_b\api / 8001）
REM ============================================================

set "TARGET=C:\kadou\api"
set "STAGE=C:\kadou\api_new"
set "BACKUP=C:\kadou\backup"
set "API_PORT=8000"
set "EXE=kadou-api.exe"

echo ============================================================
echo  后端部署（服务器）
echo  新版本：%STAGE%
echo  部署到：%TARGET%
echo  端口：127.0.0.1:%API_PORT%
echo ============================================================

net session >nul 2>&1
if errorlevel 1 echo [WARN] 当前不是管理员窗口，停止旧进程/启动服务可能失败。

if not exist "%STAGE%\%EXE%" (
  echo [ERROR] 未找到新版本：%STAGE%\%EXE%
  echo         请先把本地 dist\kadou-api\* 上传到 %STAGE%
  pause
  exit /b 1
)

if not exist "%STAGE%\_internal" (
  echo [ERROR] 未找到依赖目录：%STAGE%\_internal
  echo         请把 dist\kadou-api\ 下的全部内容一起上传（不能只传 exe）
  pause
  exit /b 1
)

if not exist "%TARGET%" mkdir "%TARGET%"
if not exist "%TARGET%\logs" mkdir "%TARGET%\logs"
if not exist "%BACKUP%" mkdir "%BACKUP%"

for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmmss"') do set "STAMP=%%I"

echo.
echo [1/6] 备份当前版本到 %BACKUP%\api_%STAMP% ...
robocopy "%TARGET%" "%BACKUP%\api_%STAMP%" /E /NFL /NDL /NJH /NJS /NP >nul

echo [2/6] 停止旧进程（仅匹配 %TARGET% 下的 %EXE%，不影响其他实例）...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq '%EXE%' -and $_.ExecutablePath -like '%TARGET%\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
powershell -NoProfile -Command "$left = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq '%EXE%' -and $_.ExecutablePath -like '%TARGET%\*' }; if ($left) { Write-Host '[ERROR] 旧进程未能停止，请手动结束后重试'; exit 1 }"
if errorlevel 1 goto :err

echo [3/6] 清理旧版本程序文件（保留 logs、start-api.bat）...
if exist "%TARGET%\%EXE%" del /f /q "%TARGET%\%EXE%" >nul 2>&1
if exist "%TARGET%\_internal" rmdir /s /q "%TARGET%\_internal" >nul 2>&1
if exist "%TARGET%\%EXE%" (
  echo [ERROR] 无法删除 %TARGET%\%EXE%，可能仍被占用。
  goto :err
)

echo [4/6] 复制新版本...
robocopy "%STAGE%" "%TARGET%" /E /XF start-api.bat /XD logs /NFL /NDL /NJH /NJS /NP
if errorlevel 8 goto :err

if not exist "%TARGET%\%EXE%" (
  echo [ERROR] 复制后未找到 %TARGET%\%EXE%
  goto :err
)

if not exist "%TARGET%\start-api.bat" (
  echo [WARN] 未找到 %TARGET%\start-api.bat（Runbook 2.5 的启动脚本）
  echo        将直接运行 exe；数据库配置请在首次部署时按 Runbook 建好该脚本。
)

echo [5/6] 隐藏启动后端（无窗口，本窗口可随时关闭，不影响后端运行）...
if exist "%TARGET%\start-api.bat" (
  powershell -NoProfile -Command "Start-Process -FilePath '%TARGET%\start-api.bat' -WorkingDirectory '%TARGET%' -WindowStyle Hidden"
) else (
  echo       [WARN] 未找到 %TARGET%\start-api.bat，将直接运行 exe（数据库配置走 exe 默认值）。
  powershell -NoProfile -Command "Start-Process -FilePath '%TARGET%\%EXE%' -WorkingDirectory '%TARGET%' -WindowStyle Hidden"
)

echo [6/6] 等待启动并检查 health（最多 30 秒）...
powershell -NoProfile -Command "$ok = $false; for ($i = 0; $i -lt 15; $i++) { try { $r = Invoke-RestMethod 'http://127.0.0.1:%API_PORT%/api/health' -TimeoutSec 3; Write-Host ('[OK] health: status=' + $r.status + ' env=' + $r.env); $ok = $true; break } catch { Start-Sleep -Seconds 2 } }; if (-not $ok) { Write-Host '[ERROR] health 检查失败：后端未在 30 秒内就绪'; exit 1 }"
if errorlevel 1 goto :err

echo.
echo ============================================================
echo  部署完成
echo  备份目录：%BACKUP%\api_%STAMP%
echo  回滚：停止 exe 后把该备份目录内容覆盖回 %TARGET%，再启动
echo  日志：%TARGET%\logs\app.log / error.log
echo ============================================================
echo.
pause
exit /b 0

:err
echo.
echo [ERROR] 部署失败。
echo   - 查看日志：%TARGET%\logs\error.log
echo   - 回滚：停止 exe 后把 %BACKUP%\api_%STAMP% 内容覆盖回 %TARGET%
echo   - 手动排查：在 %TARGET% 下直接运行 %EXE% 看报错
pause
exit /b 1
