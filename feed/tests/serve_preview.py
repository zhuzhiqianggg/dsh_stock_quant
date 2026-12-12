"""用本地 HTTP 服务打开预览页（file:// 下 ES module 会被 CORS 拦）。"""
import http.server
import socketserver
import sys
import threading
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent.parent  # C:\Users\zhuzhiqiang\works
PORT = 8123


def serve():
    handler = lambda *a, **k: http.server.SimpleHTTPRequestHandler(*a, directory=str(ROOT), **k)  # noqa: E731
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), handler) as httpd:
        print(f"serving {ROOT} at http://127.0.0.1:{PORT}")
        httpd.serve_forever()


if __name__ == "__main__":
    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    time.sleep(1)
    print(f"预览: http://127.0.0.1:{PORT}/quant-feed/preview/chart-600519.html")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
