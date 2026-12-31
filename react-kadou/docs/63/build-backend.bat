@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  后端一键打包（在【本地】执行）
REM  对应 Runbook 第 2 节：PyInstaller 打包 kadou-api.exe
REM  前提：api_kadou\venv 已存在且依赖安装完整
REM  产物：api_kadou\dist\kadou-api\（整体上传到服务器 C:\kadou\api_new）
REM ============================================================

set "API_PORT=8000"

pushd "%~dp0..\..\.." >nul 2>&1
if errorlevel 1 (
  echo [ERROR] 无法定位项目根目录：%~dp0..\..\..
  pause
  exit /b 1
)
set "ROOT=%CD%"
popd

set "API_DIR=%ROOT%\api_kadou"
set "PY=%API_DIR%\venv\Scripts\python.exe"
set "DIST_DIR=%API_DIR%\dist\kadou-api"

echo ============================================================
echo  后端打包（本地）
echo  项目目录：%API_DIR%
echo ============================================================

if not exist "%PY%" (
  echo [ERROR] 未找到虚拟环境：%API_DIR%\venv
  echo         请先创建并安装依赖：
  echo           python -m venv venv
  echo           venv\Scripts\python.exe -m pip install -r requirements.txt
  pause
  exit /b 1
)

if not exist "%API_DIR%\run_server.py" (
  echo [ERROR] 未找到入口脚本：%API_DIR%\run_server.py
  pause
  exit /b 1
)

cd /d "%API_DIR%"

echo.
echo [1/4] 检查运行依赖...
"%PY%" -c "import fastapi, uvicorn, pymysql, sqlalchemy" >nul 2>&1
if errorlevel 1 (
  echo [ERROR] venv 中缺少依赖，请先执行：
  echo         "%PY%" -m pip install -r requirements.txt
  pause
  exit /b 1
)

echo [2/4] 安装 PyInstaller...
"%PY%" -m pip install --disable-pip-version-check --quiet pyinstaller
if errorlevel 1 goto :err

echo [3/4] 打包 exe（请勿关闭窗口）...
"%PY%" -m PyInstaller --noconfirm --clean --onedir --name kadou-api ^
  --add-data "app/sql;app/sql" ^
  --hidden-import pymysql ^
  --hidden-import uvicorn.logging ^
  --hidden-import uvicorn.loops.auto ^
  --hidden-import uvicorn.protocols.http.auto ^
  --hidden-import uvicorn.protocols.websockets.auto ^
  --hidden-import uvicorn.lifespan.on ^
  run_server.py
if errorlevel 1 goto :err

if not exist "%DIST_DIR%\kadou-api.exe" (
  echo [ERROR] 未生成 %DIST_DIR%\kadou-api.exe
  goto :err
)

REM SQL 文件必须打进包，否则运行时报 FileNotFoundError
if not exist "%DIST_DIR%\_internal\app\sql\personnel.sql" (
  echo [ERROR] SQL 资源未打进包：_internal\app\sql
  echo         请检查 --add-data "app/sql;app/sql" 是否被改动
  goto :err
)

echo [4/4] 本地自检（启动 exe → 调 health → 停止）...
powershell -NoProfile -Command "$p = Start-Process -FilePath '%DIST_DIR%\kadou-api.exe' -WorkingDirectory '%DIST_DIR%' -PassThru -WindowStyle Hidden; Start-Sleep -Seconds 4; try { $r = Invoke-RestMethod 'http://127.0.0.1:%API_PORT%/api/health' -TimeoutSec 5; Write-Host ('[OK] health: status=' + $r.status + ' env=' + $r.env) } catch { Write-Host ('[ERROR] health 检查失败：' + $_.Exception.Message); Write-Host '        若本机 %API_PORT% 端口已被占用，请先停掉本地后端再重试'; exit 1 } finally { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }"
if errorlevel 1 goto :err

echo.
echo ============================================================
echo  打包完成
echo  产物目录：%DIST_DIR%
echo  上传：把该目录下的全部内容复制到服务器 C:\kadou\api_new\
echo  部署：在服务器执行 deploy-backend.bat
echo ============================================================
echo.
pause
exit /b 0

:err
echo.
echo [ERROR] 打包失败，请查看上方输出。
pause
exit /b 1
