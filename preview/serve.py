"""把 works 目录起成静态服务，供预览页加载 ES module。"""
import functools
import http.server
import socketserver
import sys
import threading
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent.parent
PORT = 8124


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: A003
        pass


def main():
    socketserver.TCPServer.allow_reuse_address = True
    handler = functools.partial(Handler, directory=str(ROOT))
    server = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    print(f"serving {ROOT} at http://127.0.0.1:{PORT}", flush=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
