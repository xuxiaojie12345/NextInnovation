@echo off
chcp 65001 >nul
REM ============================================================
REM  Kadou 后端启动脚本
REM  放置位置：C:\kadou\api\start-api.bat
REM  使用方：
REM    计划任务 kadou-api-autostart（开机）
REM    计划任务 kadou-api-watchdog （每 3 分钟健康检查后重启）
REM    restart-backend.bat / deploy-backend.bat
REM
REM  注意：
REM    1. 工作目录必须是 C:\kadou\api，否则 logs\ 相对路径会跑偏
REM    2. 默认沿用 exe 内 settings.py 的数据库默认值；
REM       如需覆盖，取消下面 DB_* 的注释并填写实际值
REM    3. 不要加 pause：exe 退出后本脚本应立即结束，
REM       否则会残留一个看不见的命令窗口卡在 pause
REM    4. 不要写成无限循环重启：否则 Stop-Process 停不掉后端，
REM       重启/部署脚本会因端口被占而失败（崩溃由看门狗兜底）
REM ============================================================

cd /d C:\kadou\api

REM set APP_ENV=prod
REM set DB_HOST=172.17.0.63
REM set DB_PORT=3306
REM set DB_USER=root
REM set DB_PASS=1234
REM set DB_NAME=kadou_t7

.\kadou-api.exe
