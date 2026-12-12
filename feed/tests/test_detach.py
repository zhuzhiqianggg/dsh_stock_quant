"""验证：子进程能否真的活过父进程。

在 ops_bash 里跑 Node，Node 再 spawn 服务——如果 ops_bash 结束时杀掉整棵树，
服务必然死。这个测试把三种启动方式都试一遍。
"""
import subprocess
import sys
import time
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

ROOT = r"C:\Users\zhuzhiqiang\works\quant-feed"


def probe():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8090/health", timeout=2) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


def kill_all():
    subprocess.run(
        ["taskkill", "/F", "/IM", "python.exe"],
        capture_output=True, timeout=15,
    )
    time.sleep(1.5)


def main():
    print(f"初始状态: {'在线' if probe() else '离线'}")

    # 方式 A：cmd /c start
    kill_all()
    print("\n=== 方式 A：cmd /c start /B ===")
    subprocess.Popen(
        ["cmd", "/c", "start", "", "/B", "python", "-m", "src.http.server"],
        cwd=ROOT, creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    time.sleep(5)
    print(f"  5 秒后: {'在线' if probe() else '离线'}")

    # 方式 B：DETACHED_PROCESS 直接起 python
    kill_all()
    print("\n=== 方式 B：DETACHED_PROCESS ===")
    subprocess.Popen(
        ["python", "-m", "src.http.server"],
        cwd=ROOT, creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    time.sleep(5)
    online_b = probe()
    print(f"  5 秒后: {'在线' if online_b else '离线'}")

    # 方式 B 的进程在父进程（本脚本）退出后还在吗？
    # 由外层再检查一次
    if not online_b:
        kill_all()
        print("\n=== 方式 C：nohup 风格后台 ===")
        subprocess.Popen(
            ["python", "-u", "-m", "src.http.server"],
            cwd=ROOT,
            stdout=open("C:/Users/zhuzhiqiang/works/quant-feed/_feed.log", "wb"),
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
        )
        time.sleep(5)
        print(f"  5 秒后: {'在线' if probe() else '离线'}")

    print()
    print("注意：本脚本退出后还要再查一次，才知道进程是否活过父进程。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
