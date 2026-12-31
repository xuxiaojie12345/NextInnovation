@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  前端一键构建（在【本地】执行）
REM  对应 Runbook 第 3 节：npm ci + npm run build
REM  正式发布要求：REACT_APP_API_BASE_URL 必须为空（走同源相对路径 /api，
REM                由 Nginx 的 location /api/ 转发到本机后端）
REM  产物：react-kadou\build\（上传到服务器 C:\kadou\build_new）
REM ============================================================

set "ENV_PROD_NAME=.env.production"

pushd "%~dp0..\..\.." >nul 2>&1
if errorlevel 1 (
  echo [ERROR] 无法定位项目根目录：%~dp0..\..\..
  pause
  exit /b 1
)
set "ROOT=%CD%"
popd

set "WEB_DIR=%ROOT%\react-kadou"
set "BUILD_DIR=%WEB_DIR%\build"
set "ENV_PROD_LOCAL=%WEB_DIR%\.env.production.local"

echo ============================================================
echo  前端构建（本地）
echo  项目目录：%WEB_DIR%
echo ============================================================

if not exist "%WEB_DIR%\package.json" (
  echo [ERROR] 未找到前端项目：%WEB_DIR%
  pause
  exit /b 1
)

if not exist "%WEB_DIR%\package-lock.json" (
  echo [ERROR] 未找到 package-lock.json，npm ci 无法执行。
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] 未找到 npm，请先安装 Node.js 并加入 PATH。
  pause
  exit /b 1
)

REM ---- 计算生效的 API 基地址 ----
REM CRA 读取顺序（先读到者生效）：.env.production.local > .env.local > .env.production > .env
set "API_BASE="
call :read_env "%WEB_DIR%\.env"
call :read_env "%WEB_DIR%\%ENV_PROD_NAME%"
call :read_env "%WEB_DIR%\.env.local"
call :read_env "%ENV_PROD_LOCAL%"

if not "%API_BASE%"=="" (
  echo.
  echo [WARN] 当前生效的 REACT_APP_API_BASE_URL = %API_BASE%
  echo        正式发布必须为空，否则前端会去连本机 %API_BASE%，线上接口会全部失败。
  echo        可自动写入 .env.production.local（优先级最高、已被 .gitignore 忽略）置空。
  choice /c YN /n /m "  [Y] 置空并继续  [N] 终止："
  if errorlevel 2 goto :abort
  > "%ENV_PROD_LOCAL%" echo REACT_APP_API_BASE_URL=
  echo [OK] 已写入 %ENV_PROD_LOCAL%
)

cd /d "%WEB_DIR%"

REM ---- npm ci 智能跳过 ----
REM 用 package.json / package-lock.json 的 SHA256 指纹判断依赖是否变化：
REM   指纹一致且 node_modules 存在 -> 跳过 npm ci，直接打包
REM   指纹不一致 / 首次构建 / node_modules 缺失 -> 执行 npm ci 并记录指纹
REM   构建失败会删除指纹，下次强制重装，避免损坏的 node_modules 被反复跳过
set "STAMP_FILE=%WEB_DIR%\.npmci-stamp"

powershell -NoProfile -Command "$h = (Get-FileHash -LiteralPath '%WEB_DIR%\package-lock.json' -Algorithm SHA256).Hash + (Get-FileHash -LiteralPath '%WEB_DIR%\package.json' -Algorithm SHA256).Hash; if ((Test-Path '%WEB_DIR%\node_modules') -and (Test-Path '%STAMP_FILE%') -and (((Get-Content -LiteralPath '%STAMP_FILE%' -Raw) -replace '\s', '') -eq $h)) { exit 0 } else { exit 1 }"
if errorlevel 1 goto :do_install

echo.
echo [1/3] 依赖未变化（package.json / package-lock.json 指纹一致），跳过 npm ci。
goto :after_install

:do_install
echo.
echo [1/3] npm ci（重新安装依赖）...
call npm ci
if errorlevel 1 goto :err
powershell -NoProfile -Command "(Get-FileHash -LiteralPath '%WEB_DIR%\package-lock.json' -Algorithm SHA256).Hash + (Get-FileHash -LiteralPath '%WEB_DIR%\package.json' -Algorithm SHA256).Hash | Set-Content -LiteralPath '%STAMP_FILE%' -NoNewline"

:after_install
echo.
echo [2/3] npm run build...
set "CI=false"
call npm run build
if errorlevel 1 (
  if exist "%STAMP_FILE%" del /f /q "%STAMP_FILE%" >nul 2>&1
  goto :err
)

if not exist "%BUILD_DIR%\index.html" (
  echo [ERROR] 未生成 %BUILD_DIR%\index.html
  goto :err
)

echo.
echo [3/3] 校验产物中的 API 地址（必须为相对路径 /api）...
findstr /C:"localhost:8000" /C:"127.0.0.1:8000" "%BUILD_DIR%\static\js\*.js" >nul 2>&1
if not errorlevel 1 (
  echo [ERROR] 产物中仍包含 localhost:8000 / 127.0.0.1:8000，禁止发布。
  echo         请检查 .env.production、.env.production.local、.env.local、.env
  goto :err
)
echo [OK] 产物中未检出本机后端地址。

echo.
echo ============================================================
echo  构建完成
echo  产物目录：%BUILD_DIR%
echo  上传：把 build\ 下的全部内容复制到服务器 C:\kadou\build_new\
echo  部署：在服务器执行 deploy-frontend.bat
echo ============================================================
echo.
pause
exit /b 0

REM ---- 从 env 文件读取 REACT_APP_API_BASE_URL 到 API_BASE ----
:read_env
if not exist "%~1" exit /b 0
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%~1") do (
  if /i "%%A"=="REACT_APP_API_BASE_URL" set "API_BASE=%%B"
)
exit /b 0

:abort
echo.
echo [已取消] 请先把 .env.production 的 REACT_APP_API_BASE_URL 置空（REACT_APP_API_BASE_URL=）后重试。
pause
exit /b 1

:err
echo.
echo [ERROR] 构建失败，请查看上方输出。
pause
exit /b 1
