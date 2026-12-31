"""PyInstaller 打包用の起動入口。

Windows の凍結プログラムでは --workers を使わず、単一プロセスで起動する。
ポートは環境変数 PORT で変更できる（同一サーバーに複数インスタンスを置く場合）。
"""

import os

import uvicorn

from app.main import app

if __name__ == "__main__":
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=int(os.getenv("PORT", "8000")),
        log_level="info",
    )
