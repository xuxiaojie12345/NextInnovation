@echo off
chcp 65001 >nul
setlocal EnableExtensions
REM ============================================================
REM  Kadou 健康看门狗（在【远程63】服务器、以 SYSTEM / 管理员执行）
REM  用途：解决「进程活着但卡死」（systemd 的 Restart 也抓不到的情况）
REM  调度：由 register-tasks.bat 注册为「每 3 分钟」计划任务
REM
REM  判定逻辑：
REM    1. /api/health/db 是否 200（会真的查库）
REM       ※ 旧版 exe 没有该端点（404）时，退回 /api/health，只警告不重启
REM    2. nginx.exe 进程是否存在
REM    3. 连续 2 次失败 -> 结束后端进程并重新启动（nginx 缺失时一并拉起）
REM    4. 每次动作追加日志到 C:\kadou\watchdog.log
REM
REM  依赖：Windows 10 1809+ / Server 2019+ 自带的 curl.exe
REM ============================================================

set "API_DIR=C:\kadou\api"
set "API_PORT=8000"
set "NGINX_DIR=C:\nginx"
set "EXE=kadou-api.exe"
set "LOG=C:\kadou\watchdog.log"
set "FAIL_FILE=C:\kadou\watchdog.fails"
set "WARN_FILE=C:\kadou\watchdog.nodbendpoint"

if not exist "C:\kadou" mkdir "C:\kadou"

REM ---- 連続失敗回数の読み込み ----
set "FAILS=0"
if exist "%FAIL_FILE%" set /p FAILS=<"%FAIL_FILE%"
if not defined FAILS set "FAILS=0"

REM ---- 1. 後端の健康チェック（DB 込み）----
set "CODE="
for /f %%C in ('curl.exe -s -o NUL -w "%%{http_code}" --max-time 10 "http://127.0.0.1:%API_PORT%/api/health/db" 2^>nul') do set "CODE=%%C"

if "%CODE%"=="200" goto :api_ok
if "%CODE%"=="404" goto :fallback_health

:api_fail
set /a FAILS+=1
>"%FAIL_FILE%" echo %FAILS%
>>"%LOG%" echo [%date% %time%] [FAIL] 後端応答なし http_code=%CODE% 連続失敗=%FAILS%
goto :check_nginx

REM 旧版 exe（未重新打包）= /api/health/db が 404。DB を見ない軽量版で判定する
:fallback_health
if not exist "%WARN_FILE%" (
  >>"%LOG%" echo [%date% %time%] [WARN] /api/health/db が未実装（旧版 exe）。/api/health で代替監視します。exe を再ビルドすると DB 監視が有効になります。
  >"%WARN_FILE%" echo 404
)
set "CODE="
for /f %%C in ('curl.exe -s -o NUL -w "%%{http_code}" --max-time 10 "http://127.0.0.1:%API_PORT%/api/health" 2^>nul') do set "CODE=%%C"
if "%CODE%"=="200" goto :api_ok
goto :api_fail

:api_ok
if exist "%WARN_FILE%" del /f /q "%WARN_FILE%" >nul 2>&1
>"%FAIL_FILE%" echo 0
set "FAILS=0"

:check_nginx
REM ---- 2. Nginx の生存確認 ----
tasklist /FI "IMAGENAME eq nginx.exe" 2>nul | find /i "nginx.exe" >nul
if errorlevel 1 (
  >>"%LOG%" echo [%date% %time%] [FAIL] nginx.exe が未起動 -> 起動します
  if exist "%NGINX_DIR%\nginx.exe" (
    start "" /D "%NGINX_DIR%" "%NGINX_DIR%\nginx.exe"
  ) else (
    >>"%LOG%" echo [%date% %time%] [ERROR] %NGINX_DIR%\nginx.exe が見つかりません
  )
)

REM ---- 3. 連続 2 回失敗 -> 後端を再起動 ----
if %FAILS% LSS 2 goto :end

>>"%LOG%" echo [%date% %time%] [ACTION] 連続 %FAILS% 回失敗のため後端を再起動します
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq '%EXE%' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >>"%LOG%" 2>&1

REM プロセス終了待ち（最大 10 秒）
powershell -NoProfile -Command "for ($i=0; $i -lt 10; $i++) { $p = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq '%EXE%' }; if (-not $p) { exit 0 }; Start-Sleep -Seconds 1 }; exit 1" >>"%LOG%" 2>&1

if exist "%API_DIR%\start-api.bat" (
  powershell -NoProfile -Command "Start-Process -FilePath '%API_DIR%\start-api.bat' -WorkingDirectory '%API_DIR%' -WindowStyle Hidden" >>"%LOG%" 2>&1
) else (
  >>"%LOG%" echo [%date% %time%] [ERROR] %API_DIR%\start-api.bat が見つかりません
)

>"%FAIL_FILE%" echo 0

REM 再起動後の確認（最大 30 秒）
powershell -NoProfile -Command "$ok = $false; for ($i = 0; $i -lt 15; $i++) { try { $r = Invoke-WebRequest 'http://127.0.0.1:%API_PORT%/api/health/db' -UseBasicParsing -TimeoutSec 5; if ([int]$r.StatusCode -eq 200) { $ok = $true; break } } catch {}; Start-Sleep -Seconds 2 }; if ($ok) { exit 0 } else { exit 1 }" >>"%LOG%" 2>&1

if errorlevel 1 (
  >>"%LOG%" echo [%date% %time%] [ERROR] 再起動後も応答なし（%API_DIR%\logs\error.log を確認）
) else (
  >>"%LOG%" echo [%date% %time%] [ACTION] 再起動後の応答確認 OK
)

:end
endlocal
exit /b 0
