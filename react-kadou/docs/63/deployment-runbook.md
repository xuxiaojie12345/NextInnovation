# 前后端分别发布到 Windows 服务器：操作手顺（Runbook）

> 适用场景：测试完成后，把 **React 前端** 与 **FastAPI 后端** **分别发布**到 **Windows 服务器（88888888）**。
>
> **发布方式**
> - **后端**：在【本地】用本地 Python 环境打包成 **exe（PyInstaller）**，上传到服务器直接运行，**服务器不需要安装 Python**
> - **前端**：在【本地】执行 `npm run build`，把 `build\*` 上传到服务器 Nginx 目录
> - 前后端互相独立：只改后端就只发后端，只改前端就只发前端
>
> **位置标识（全文通用）**
> - **【本地】** = 你的开发机（本地 Windows，代码仓库所在电脑，已装好 Python venv / Node）
> - **【远程63】** = `88888888` 这台 Windows 服务器（**管理员 PowerShell**）
> - 未标注的命令默认在 **【远程63】** 执行；标注【本地】的命令**不要**在服务器上执行
>
> 目录示例使用 `C:\kadou\api`、`C:\nginx`，可按实际调整。

---

## 0. 发布前必读（操作位置：【本地】）

### 0.1 两个产物

| 产物 | 生成位置 | 上传到服务器 | 运行方式 |
|---|---|---|---|
| 后端 `kadou-api.exe` + `_internal\` | 【本地】`api_kadou\dist\kadou-api\` | `C:\kadou\api\` | 双击 exe |
| 前端 `build\*` | 【本地】`react-kadou\build\` | `C:\nginx\html\` | Nginx 静态托管 |

服务器只需要：**Nginx + MySQL**。不需要 Python、Node、Git。

### 0.2 前端 API 地址必须置空

`react-kadou\.env.production`

```ini
# 改前（本地后端模式）
REACT_APP_API_BASE_URL=http://localhost:8000

# 改后（远端统一后端模式，留空 = 使用相对路径 /api）
REACT_APP_API_BASE_URL=
```

留空后前端请求变为 `/api/...`，与页面同源，由 Nginx 的 `location /api/` 转发到本机后端，**不需要 CORS，也不需要对外开放 8000 端口**。

> 仓库内 `.env.production` 已置空。CRA 的读取顺序是
> `.env.production.local` > `.env.local` > `.env.production` > `.env`，**先读到者生效**。
> 注意 `.env`（开发用）里也有 `REACT_APP_API_BASE_URL=http://localhost:8000`，
> 一旦删除 `.env.production` 里的这一行，构建就会退回 localhost:8000。
> `build-frontend.bat` 会在构建前检查该值、构建后校验产物，避免带着本机地址发布。

### 0.3 后端数据库配置

exe 里的 `settings.py` 用 `os.getenv("DB_HOST", "默认值")` 读取配置，因此有两种方式：

- **推荐：启动脚本里设置环境变量**（改库不用重新打包）
- 直接改 `settings.py` 的默认值（改库必须重新打包）

本文采用前者，见 2.5 的 `start-api.bat`。

> 注意：打包后 `api_kadou\.env` 不会被自动读取（没有打进包）。不要依赖 `.env`。

---

## 1. 服务器一次性准备（操作位置：【远程63】）

### 1.1 安装软件

| 软件 | 说明 |
|---|---|
| Nginx for Windows | 解压到 `C:\nginx`（不要放桌面/中文路径） |
| MySQL 8 | 若使用已有数据库服务器，本机可不装 |

> **不需要**在服务器安装 Python、Node.js、Git。
> 后端 exe 自带运行时；前端静态文件由 Nginx 托管。

检查：

```powershell
C:\nginx\nginx.exe -v
Get-Service MySQL*
```

### 1.2 建目录

```powershell
New-Item -ItemType Directory -Force C:\kadou\api, C:\kadou\api\logs, C:\kadou\backup, C:\nginx\html
```

### 1.3 关闭休眠（服务器必须常开）

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change monitor-timeout-ac 0
```

---

## 2. 后端：本地打包 exe（操作位置：【本地】）

> 2.1～2.4 全部在【本地】执行；2.5 之后在【远程63】执行。

### 2.1 前提

- 本地 `api_kadou\venv` 可正常运行（`.\venv\Scripts\python.exe -m uvicorn app.main:app` 能启动）
- 本地与服务器同为 **Windows x64**
- 本地 Python 版本以实测为准（当前 **3.14.x**）

### 2.2 入口脚本

仓库内已提供 `api_kadou\run_server.py`：

```python
import os

import uvicorn

from app.main import app

if __name__ == "__main__":
    # 冻结程序固定单进程：Windows 下不要用 --workers
    # 端口可用环境变量 PORT 覆盖（多实例时使用）
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.getenv("PORT", "8000")),
        log_level="info",
    )
```

### 2.3 打包

```powershell
cd C:\kadou\api_kadou
.\venv\Scripts\pip.exe install pyinstaller

.\venv\Scripts\pyinstaller.exe --noconfirm --clean --onedir --name kadou-api `
  --add-data "app/sql;app/sql" `
  --hidden-import pymysql `
  --hidden-import uvicorn.logging `
  --hidden-import uvicorn.loops.auto `
  --hidden-import uvicorn.protocols.http.auto `
  --hidden-import uvicorn.protocols.websockets.auto `
  --hidden-import uvicorn.lifespan.on `
  run_server.py
```

产物目录：`C:\kadou\api_kadou\dist\kadou-api\`

```
dist\kadou-api\
├─ kadou-api.exe        ← 程序
└─ _internal\           ← 依赖，整体上传
```

> 用 `--onedir` 而不是 `--onefile`：启动快、杀毒误报少。

### 2.4 打包后自检（【本地】）

```powershell
cd C:\kadou\api_kadou\dist\kadou-api
.\kadou-api.exe
```

另开一个 PowerShell：

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health
# status  env
# ------  ---
# ok      ...
```

确认成功后在第一个窗口按 `Ctrl+C` 停止。

> 若报缺少模块，按报错补 `--hidden-import <模块名>` 重新打包。

### 2.5 上传与启动（操作位置：【远程63】）

把【本地】`dist\kadou-api\*` 整体上传到【远程63】的 `C:\kadou\api\`（远程桌面复制即可）：

```
C:\kadou\api\
├─ kadou-api.exe
├─ _internal\
├─ logs\                ← 日志目录（提前建好）
└─ start-api.bat        ← 启动脚本
```

新建 `C:\kadou\api\start-api.bat`：

```bat
@echo off
cd /d C:\kadou\api
set APP_ENV=prod
set DB_HOST=127.0.0.1
set DB_PORT=3306
set DB_USER=kadou
set DB_PASS=强密码
set DB_NAME=kadou
.\kadou-api.exe
pause
```

以后每次启动：双击 `start-api.bat`，**保持窗口打开**（关掉窗口即停止后端）。

也可以在 PowerShell 中启动：

```powershell
Start-Process C:\kadou\api\start-api.bat
Invoke-RestMethod http://127.0.0.1:8000/api/health
```

> 工作目录必须是 `C:\kadou\api`，否则 `logs\` 相对路径会跑偏。
> 生产不要加 `--reload`（exe 入口本身也没有）。

---

## 3. 前端：本地构建（操作位置：【本地】）

前提：`react-kadou\.env.production` 的 `REACT_APP_API_BASE_URL` 已置空（第 0.2 节）。

```powershell
cd C:\kadou\react-kadou
npm ci
# 国内网络慢可先设置镜像：npm config set registry https://registry.npmmirror.com
$env:CI="false"
npm run build
```

产物：`C:\kadou\react-kadou\build\`

上传到【远程63】后覆盖 `C:\nginx\html\`：

```powershell
# 【远程63】执行（先把 build 传上来）
Remove-Item C:\nginx\html\* -Recurse -Force
Copy-Item C:\kadou\build\* C:\nginx\html\ -Recurse -Force
```

> 前端是静态文件，覆盖后**不需要重启后端**，也不需要重载 Nginx。

---

## 4. 数据库准备（【本地】导出 → 【远程63】导入）

首次部署需要建库并导入表结构/数据（项目内没有自动建表脚本）。

```powershell
# ↓↓↓ 【本地】执行：导出开发库（按实际 mysqldump 路径）
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" `
  -h <开发库地址> -u <用户> -p --default-character-set=utf8mb4 `
  --single-transaction <库名> > C:\kadou\kadou.sql

# ↓↓↓ 【远程63】执行：导入生产库（先把 kadou.sql 传到 63）
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" `
  -h <生产库地址> -u <用户> -p --default-character-set=utf8mb4 <库名> < C:\kadou\kadou.sql
```

建库与账号（【远程63】执行，如需要）：

```sql
CREATE DATABASE kadou DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
CREATE USER 'kadou'@'%' IDENTIFIED BY '强密码';
GRANT ALL PRIVILEGES ON kadou.* TO 'kadou'@'%';
FLUSH PRIVILEGES;
```

已知问题：`jn_holiday_master.holiday_kind` 为 `varchar(2)`，画面选项「会社休日」「振替休日」（4 字）会报 1406，建议改为 `varchar(10)`。

---

## 5. Nginx 配置（Windows，操作位置：【远程63】）

编辑 `C:\nginx\conf\nginx.conf`，把默认的 `server { ... }` 换成（注意路径用**正斜杠**）：

```nginx
server {
    listen       3000;
    server_name  _;

    root   C:/nginx/html;
    index  index.html;

    charset utf-8;
    client_max_body_size 50m;          # 一括取入 Excel 上传

    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    # 前端与 API 同源：/api 转发给本机后端（exe 监听 8000）
    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    # SPA 路由回退
    location / {
        try_files $uri $uri/ /index.html;
    }

    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    location ~* \.(js|css|png|svg|ico|woff2?)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
}
```

> `nginx.conf` 用 UTF-8 无 BOM 保存；路径不要带空格/中文。

启动与检查：

```powershell
cd C:\nginx
.\nginx.exe -t
Start-Process .\nginx.exe
# 或已在运行时重载配置
.\nginx.exe -s reload
```

停止 Nginx：

```powershell
cd C:\nginx
.\nginx.exe -s stop
```

> Windows 上 Nginx 启动后会在后台运行，关闭命令行窗口不会停止它。

放行防火墙端口：

```powershell
New-NetFirewallRule -DisplayName "Kadou Frontend 3000" -Direction Inbound `
  -Protocol TCP -LocalPort 3000 -Action Allow
```

> 云服务器还需要在控制台安全组放行 3000；**不要**放行 8000、3306。

---

## 6. 首次部署验证（命令：【远程63】，浏览器：【本地】）

以下命令在【远程63】执行：

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health      # 后端 exe
Invoke-RestMethod http://127.0.0.1:3000/api/health      # 经 Nginx
```

在【本地】浏览器打开 `http://88888888:3000`，按第 8 节逐项确认。

---

## 7. 日常发布手顺（前后端分别发布）

### 7.1 只更新后端（操作位置：【本地】打包、【远程63】部署）

【本地】重新打包（命令同 2.3），产物传到【远程63】的 `C:\kadou\api_new\`。

【远程63】部署：

```powershell
# 1) 备份当前版本（出问题可回退）
$ts = Get-Date -Format "yyyyMMdd_HHmm"
Copy-Item C:\kadou\api C:\kadou\backup\api_$ts -Recurse

# 2) 停止正在运行的 exe
Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "kadou-api.exe" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 3) 覆盖程序文件（保留 logs、start-api.bat）
Remove-Item C:\kadou\api\kadou-api.exe -Force -ErrorAction SilentlyContinue
Remove-Item C:\kadou\api\_internal -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item C:\kadou\api_new\* C:\kadou\api\ -Recurse -Force

# 4) 启动并验证
Start-Process C:\kadou\api\start-api.bat
Start-Sleep -Seconds 3
Invoke-RestMethod http://127.0.0.1:8000/api/health
```

> 数据库地址/账号变了，只改 `start-api.bat` 里的 `DB_*`，不用重新打包。

### 7.2 只更新前端（操作位置：【本地】构建 → 上传）

```powershell
# 【本地】
cd C:\kadou\react-kadou
npm ci
$env:CI="false"
npm run build
```

把 `build\*` 传到【远程63】后：

```powershell
# 【远程63】
Remove-Item C:\nginx\html\* -Recurse -Force
Copy-Item C:\kadou\build\* C:\nginx\html\ -Recurse -Force
```

前端不需要重启后端、不需要重载 Nginx。浏览器 `Ctrl+F5` 刷新即可。

### 7.3 前后端都更新

按 7.1 与 7.2 分别执行即可，顺序不限。建议先发后端、验证 health 正常，再发前端。

### 7.4 回滚

- 后端：停止 exe，把 `C:\kadou\backup\api_<时间>` 覆盖回 `C:\kadou\api`，重新启动
- 前端：把上一版 `build\*` 重新覆盖到 `C:\nginx\html`

---

## 8. 发布后验证清单（【本地】浏览器 + 【远程63】命令/日志）

【远程63】执行命令 / 查看日志：

- [ ] `Invoke-RestMethod http://127.0.0.1:8000/api/health` 返回 `ok`
- [ ] `Invoke-RestMethod http://127.0.0.1:3000/api/health` 返回 `ok`
- [ ] `C:\kadou\api\logs\` 下日志无异常

【本地】浏览器打开 `http://88888888:3000`：

- [ ] 页面打开正常，F12 Console 无报错
- [ ] 接口请求为 `http://88888888:3000/api/...`（**不是** localhost:8000）
- [ ] 登录成功，年度选择正常
- [ ] 稼働管理：数据加载、保存成功
- [ ] 要員管理：检索、保存正常
- [ ] 一括取入：能上传 Excel（验证 50m 上传限制）
- [ ] 页面刷新（F5）不出现 404

---

## 9. 常见故障排查（Windows 特化；命令/日志在【远程63】，页面现象在【本地】浏览器确认）

| 现象 | 原因 | 处理 |
|---|---|---|
| 页面能开但接口全部失败 | 前端仍指向 `localhost:8000` | 确认 `.env.production` 为空并重新 build |
| 502 Bad Gateway | 后端 exe 未启动/窗口被关闭 | 双击 `start-api.bat`，查看 `C:\kadou\api\logs\` |
| exe 双击闪退 | 缺依赖 / 工作目录不对 / DB 连不上 | 用 PowerShell 在 `C:\kadou\api` 下运行 exe 看报错 |
| exe 报缺少模块 | PyInstaller 漏了 hidden import | 补 `--hidden-import <模块名>` 重新打包 |
| exe 被杀毒拦截 | PyInstaller 误报 | 加白名单，或改用 `--onedir` 重新打包 |
| 日志没生成 | 启动时工作目录不是 `C:\kadou\api` | 用 `start-api.bat`（内含 `cd /d`）启动 |
| 端口被占用 | 8000/3000 已被其他程序占用 | `netstat -ano \| findstr :8000`，按 PID 结束或换端口 |
| 刷新页面 404 | Nginx 缺 `try_files` | 检查 `location /` 配置 |
| 上传 Excel 报 413 | 上传大小限制 | `client_max_body_size 50m` |
| 登录提示系统错误 | DB 连不上/表不存在 | 检查 `start-api.bat` 的 `DB_*`、`api.log`、health 接口 |
| 中文乱码 | 字符集非 utf8mb4 | 库/表 utf8mb4，导入导出带 `--default-character-set=utf8mb4` |
| 页面还是旧版本 | `index.html` 被缓存 | 确认 `location = /index.html` 的 no-cache；Ctrl+F5 |
| 服务器重启后访问不了 | exe 与 Nginx 未启动 | 双击 `start-api.bat`，再启动 `C:\nginx\nginx.exe` |
| 隔天访问不了 | 服务器休眠 | 执行 1.3 的 `powercfg` 设置 |

---

## 10. 附录：一键脚本（`react-kadou\docs\*.bat`）

四个脚本就是上面各节的自动化版本，双击即可运行（路径按脚本所在位置自动推导，仓库放哪都能用）。

| 脚本 | 执行位置 | 作用 | 对应章节 |
|---|---|---|---|
| `build-backend.bat` | 【本地】 | 检查依赖 → 装 PyInstaller → 打包 → 本地启动 exe 自检 health | 2.3 / 2.4 |
| `build-frontend.bat` | 【本地】 | 校验 `REACT_APP_API_BASE_URL` 为空 → `npm ci` + `npm run build` → 校验产物里没有 `localhost:8000` | 3 |
| `deploy-backend.bat` | 【远程63】 | 备份 → 只停 `C:\kadou\api` 下的进程 → 覆盖 → 启动 → 轮询 health | 7.1 |
| `deploy-frontend.bat` | 【远程63】 | 备份 → 镜像覆盖 `C:\nginx\html` → 检查 Nginx 进程 | 7.2 |

执行顺序：`build-backend.bat` → 上传 `api_kadou\dist\kadou-api\*` 到 `C:\kadou\api_new\`；
`build-frontend.bat` → 上传 `react-kadou\build\*` 到 `C:\kadou\build_new\`；
然后在服务器依次跑 `deploy-backend.bat`、`deploy-frontend.bat`。

> 部署脚本以管理员身份运行；多实例（第 12 节）需要先改脚本顶部的 `TARGET` / `STAGE` / `API_PORT`。
> 后端脚本会按 `ExecutablePath` 只结束目标目录下的进程，不会误杀另一个实例。

---

## 11. 与旧模式（服务器 venv + 源码）的切换说明

| 项目 | 旧模式 | 新模式（本 Runbook） |
|---|---|---|
| 后端运行 | 服务器装 Python + venv + uvicorn | 本地打包 exe，服务器直接运行 |
| 服务器依赖 | Python、pip 依赖 | 无（只需 Nginx + MySQL） |
| 后端更新 | 服务器 `git pull` + `pip install` + 重启 | 本地重新打包 → 上传 → 重启 exe |
| 前端更新 | 服务器 `npm run build` | 本地 `npm run build` → 上传 `build\*` |
| 发布粒度 | 一起发布 | 前后端分别发布 |
| 数据库配置 | `settings.py` / `.env` | `start-api.bat` 里的 `DB_*` 环境变量 |
| 对外开放端口 | 3000 | 3000，8000 不暴露 |

---

## 12. 同一台 63 上部署两套（多实例）完整方案

目标：63 上同时存在两套互不影响的发布。

- **实例 A**：前端 3000 + 后端 exe（8000）+ 库 `kadou`
- **实例 B**：前端 3001 + 后端 exe（8001）+ 库 `kadou_b`

### 12.1 隔离清单（先定好，后面全部按这个表执行）

| 项目 | 实例 A | 实例 B |
|---|---|---|
| 前端访问地址 | `http://88888888:3000` | `http://88888888:3001` |
| 后端监听 | `127.0.0.1:8000` | `127.0.0.1:8001` |
| 后端目录 | `C:\kadou\api` | `C:\kadou_b\api` |
| 前端目录 | `C:\nginx\html` | `C:\nginx\html_b` |
| 启动脚本 | `start-api.bat` | `start-api-b.bat` |
| 数据库 | `kadou` | `kadou_b` |
| 日志 | `C:\kadou\api\logs` | `C:\kadou_b\api\logs` |

> 关键：两套的**端口、目录、数据库名、启动脚本**必须全部不同；前端也必须**分别构建**（A、B 都必须把 `REACT_APP_API_BASE_URL` 置空，走相对路径 `/api`，由各自的 Nginx server 转发到各自端口）。

### 12.2 数据库（【远程63】）

```sql
CREATE DATABASE kadou_b DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
CREATE USER 'kadou_b'@'%' IDENTIFIED BY '强密码';
GRANT ALL PRIVILEGES ON kadou_b.* TO 'kadou_b'@'%';
FLUSH PRIVILEGES;
```

导入表结构与初始数据（命令同第 4 节，目标库写 `kadou_b`）。

### 12.3 实例 B 的后端（exe）

【本地】用同一份代码再打包一次（或复制 A 的 `dist\kadou-api\*`），上传到 `C:\kadou_b\api\`。

新建 `C:\kadou_b\api\start-api-b.bat`：

```bat
@echo off
cd /d C:\kadou_b\api
set APP_ENV=prod
set PORT=8001
set DB_HOST=127.0.0.1
set DB_PORT=3306
set DB_USER=kadou_b
set DB_PASS=强密码
set DB_NAME=kadou_b
.\kadou-api.exe
pause
```

> 端口通过环境变量区分：在 `start-api-b.bat` 里 `set PORT=8001` 即可，不需要重新打包。
> 实例 A 的 `start-api.bat` 不设 `PORT`，默认使用 8000。

启动并验证：

```powershell
Start-Process C:\kadou_b\api\start-api-b.bat
Invoke-RestMethod http://127.0.0.1:8001/api/health
```

### 12.4 实例 B 的前端

【本地】构建时同样把 `REACT_APP_API_BASE_URL` 置空：

```powershell
cd C:\kadou\react-kadou
npm ci
$env:REACT_APP_API_BASE_URL = ""
$env:CI = "false"
npm run build
```

产物上传到 `C:\nginx\html_b`。

### 12.5 Nginx 增加实例 B 的 server 块（【远程63】）

保留第 5 节中 A 的 `server { listen 3000; ... }`，追加：

```nginx
server {
    listen       3001;
    server_name  _;

    root   C:/nginx/html_b;
    index  index.html;

    charset utf-8;
    client_max_body_size 50m;

    location /api/ {
        proxy_pass http://127.0.0.1:8001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }

    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    location ~* \.(js|css|png|svg|ico|woff2?)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
}
```

```powershell
cd C:\nginx
.\nginx.exe -t
.\nginx.exe -s reload

New-NetFirewallRule -DisplayName "Kadou B 3001" -Direction Inbound `
  -Protocol TCP -LocalPort 3001 -Action Allow
```

### 12.6 启动与验证

1. 双击 `C:\kadou_b\api\start-api-b.bat`，保持窗口打开。
2. 确认 Nginx 在运行（`Get-Process nginx`）。
3. 【远程63】验证：

```powershell
Invoke-RestMethod http://127.0.0.1:8001/api/health
Invoke-RestMethod http://127.0.0.1:3001/api/health
```

4. 【本地】浏览器打开 `http://88888888:3001`：
   - F12 → Network 中接口应为 `http://88888888:3001/api/...`
   - 登录、检索、保存、一括取入各验证一次
5. 同时打开 `http://88888888:3000`，确认实例 A 不受影响。

### 12.7 日常更新（两套互不影响）

实例 B 后端（【本地】重新打包 → 【远程63】部署）：

```powershell
# 1) 停止 B 的 exe（按目录区分，避免误杀 A）
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq "kadou-api.exe" -and $_.ExecutablePath -like "C:\kadou_b\api\*"
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 2) 覆盖 B 的程序
Copy-Item C:\kadou\api_b_new\* C:\kadou_b\api\ -Recurse -Force

# 3) 启动
Start-Process C:\kadou_b\api\start-api-b.bat
```

实例 B 前端：本地构建后覆盖 `C:\nginx\html_b`。

> 停止进程务必带 `ExecutablePath` 条件，不要误杀实例 A。

### 12.8 注意事项

1. **端口冲突**：先确认 3001/8001 没被占用：`netstat -ano | findstr :8001`。
2. **两个 exe 的进程名相同**：结束进程时务必用 `ExecutablePath` 区分目录。
3. **数据库分开备份**：`kadou` 与 `kadou_b` 各自备份，互不影响。
4. **内存**：两个后端各约 200～400MB，确认 63 内存足够。
5. **重启服务器后**：手动重新启动 A、B 的后端 exe 与 Nginx。
6. **更新前确认目标**：看端口（3000/3001）、目录（`C:\kadou` / `C:\kadou_b`）、库名（`kadou` / `kadou_b`）三处标识，避免改错实例。
