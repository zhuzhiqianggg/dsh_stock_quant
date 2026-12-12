"""quant-feed HTTP 接口。

只读服务，默认绑定 127.0.0.1，不对外。

    GET /health                 采集状态、库统计、数据新鲜度
    GET /bars?code=600519&limit=250
    GET /universe?include_index=0
    GET /quote?code=600519      最新一根日线当作"收盘价"（不是实时）
    GET /dates?limit=30

为什么用标准库而不是 FastAPI：这个服务只需要几个只读端点，多一个框架依赖
就多一层升级负担。http.server 够用，且零安装。
"""
from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from src.indicators.core import Bar, deviation, ma, volume_ratio  # noqa: E402
from src.indicators.signals import Position, Rules, evaluate  # noqa: E402
from src.store.db import DEFAULT_DB  # noqa: E402
from src.store.shared import get_shared  # noqa: E402

HOST = "127.0.0.1"
PORT = 8090


class FeedHandler(BaseHTTPRequestHandler):
    store_path: str = str(DEFAULT_DB)
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # noqa: A003 - stdlib signature
        # 静默常规访问日志，只在出错时打印
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            sys.stderr.write((fmt % args) + "\n")

    # ------------------------------------------------------------ helpers
    def _send(self, payload, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _store(self) -> "Store":
        """取进程内唯一的数据库连接。

        早期每个请求开一个新连接，实测在采集进程持锁时 6 次里失败 5 次
        （DuckDB 同一时刻只允许一个进程打开文件）。改成共用连接后不再冲突。

        共用的 Store 是惰性打开的：第一次请求时创建，之后复用。
        """
        shared = get_shared(self.store_path)
        return shared._store

    # --------------------------------------------------------------- routes
    def do_GET(self):  # noqa: N802 - stdlib
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        try:
            if parsed.path == "/health":
                return self._health()
            if parsed.path == "/bars":
                return self._bars(query)
            if parsed.path == "/universe":
                return self._universe(query)
            if parsed.path == "/quote":
                return self._quote(query)
            if parsed.path == "/dates":
                return self._dates(query)
            if parsed.path == "/signals":
                return self._signals(query)
            if parsed.path == "/news":
                return self._news(query)
            return self._send({"ok": False, "error": f"unknown path {parsed.path}"}, 404)
        except Exception as error:  # noqa: BLE001
            return self._send({"ok": False, "error": f"{type(error).__name__}: {error}"}, 500)

    def _health(self):
        store = self._store()
        try:
            stats = store.stats()
        finally:
            pass
        return self._send({
            "ok": True,
            "service": "quant-feed",
            "db": stats,
            "realtime": False,
            "note": "当前只有日线（通达信官方收盘包）。实时/分时尚未接入。",
        })

    def _bars(self, query):
        code = (query.get("code") or [""])[0].strip()
        if not code:
            return self._send({"ok": False, "error": "code is required"}, 400)
        limit = int((query.get("limit") or ["250"])[0])
        limit = max(1, min(limit, 2000))
        store = self._store()
        try:
            bars = store.bars(code, limit=limit)
        finally:
            pass
        return self._send({"ok": True, "code": code, "count": len(bars), "bars": bars})

    def _universe(self, query):
        include_index = (query.get("include_index") or ["0"])[0] in ("1", "true", "yes")
        day = (query.get("date") or [None])[0]
        store = self._store()
        try:
            rows = store.universe(day, include_index=include_index)
        finally:
            pass
        return self._send({"ok": True, "count": len(rows), "rows": rows})

    def _quote(self, query):
        codes = []
        for c in (query.get("code") or []):
            codes.extend([x.strip() for x in c.split(",") if x.strip()])
        if not codes:
            return self._send({"ok": False, "error": "code is required"}, 400)
        store = self._store()
        out = []
        try:
            for code in codes[:80]:
                bars = store.bars(code, limit=1)
                if not bars:
                    out.append({"code": code, "found": False})
                    continue
                b = bars[0]
                out.append({
                    "code": code, "found": True, "symbol": b["symbol"], "name": b["name"],
                    "date": b["date"], "close": b["close"], "volume": b["volume"], "amount": b["amount"],
                    "stale": True,
                })
        finally:
            pass
        return self._send({"ok": True, "realtime": False, "quotes": out})

    def _news(self, query):
        """抓实时新闻并分级。结果带 60 秒缓存，避免每个请求都打外网。"""
        import time as _time

        limit = max(1, min(int((query.get("limit") or ["40"])[0]), 100))
        min_level = (query.get("min_level") or [""])[0]

        now = _time.time()
        cls = self.__class__
        cached = getattr(cls, "_newsCache", None)

        # 首次请求：必须同步拉一次，否则没数据
        if cached is None:
            from src.news import fetch_eastmoney
            items = fetch_eastmoney(limit=60)
            cached = {"at": now, "items": [i.as_event() for i in items], "refreshing": False}
            cls._newsCache = cached
        elif now - cached["at"] > 60 and not cached.get("refreshing"):
            # 缓存过期：立刻返回旧数据，后台刷新。
            # 同步抓东财要 ~1 秒，用户不该等——这是盯盘页卡顿的真正原因。
            cached["refreshing"] = True

            def _refresh():
                import threading
                import time as __t
                from src.news import fetch_eastmoney
                try:
                    fresh = fetch_eastmoney(limit=60)
                    cls._newsCache = {
                        "at": __t.time(),
                        "items": [i.as_event() for i in fresh],
                        "refreshing": False,
                    }
                except Exception:  # noqa: BLE001
                    cls._newsCache["refreshing"] = False

            import threading as __threading
            __threading.Thread(target=_refresh, daemon=True).start()

        items = cached["items"]
        if min_level:
            order = {"P2": 0, "P1": 1, "P3": 2, "P0": 3}
            items = [i for i in items if order.get(i["level"], 9) <= order.get(min_level, 9)]

        return self._send({
            "ok": True,
            "count": len(items[:limit]),
            "cached_seconds": round(now - cached["at"], 1),
            "items": items[:limit],
        })

    def _signals(self, query):
        """在真实 K 线上跑 BS 信号。

        图上的标记和下单判断都来自这里——同一个 evaluate()，
        不存在"看图一套、下单另一套"的偏差。

        参数：
          code      必填
          limit     K 线根数，默认 120（够算 MA20 和回看）
          cost      可选，持仓成本价；给了就按持仓状态判断卖点
        """
        code = (query.get("code") or [""])[0].strip()
        if not code:
            return self._send({"ok": False, "error": "code is required"}, 400)
        limit = max(30, min(int((query.get("limit") or ["250"])[0]), 1200))
        cost_raw = (query.get("cost") or [None])[0]

        store = self._store()
        try:
            raw = store.bars(code, limit=limit)
        finally:
            pass

        if not raw:
            return self._send({"ok": False, "error": f"no bars for {code}"}, 404)

        bars = [Bar(date=b["date"], open=b["open"], high=b["high"], low=b["low"],
                    close=b["close"], volume=int(b["volume"])) for b in raw]

        position = None
        if cost_raw is not None:
            try:
                cost = float(cost_raw)
                if cost > 0:
                    position = Position(cost=cost, shares=100)
            except ValueError:
                pass

        signals = evaluate(bars, position)
        # 四条均线：行情软件的标准配置，能看出多空排列
        ma5 = ma(bars, 5)
        ma10 = ma(bars, 10)
        ma20 = ma(bars, 20)
        ma60 = ma(bars, 60)
        vr = volume_ratio(bars, 5)
        dev = deviation(bars, 3)

        # 涨跌停识别：与前收比较，留容差（主板 10% / 创业板科创板 20% / 北交所 30%）
        def limit_tag(prev_close: float, close: float) -> str | None:
            if not (prev_close and prev_close > 0):
                return None
            pct = (close - prev_close) / prev_close * 100
            for rule in (9.8, 19.6, 29.4, 4.9):
                if rule - 0.3 <= pct <= rule + 1.5:
                    return "up"
                if -rule - 1.5 <= pct <= -rule + 0.3:
                    return "down"
            return None

        # 收益统计：按"买卖都用当天中间价"的规则算这组信号赚了多少
        from src.pnl import analyze as analyze_pnl
        try:
            pnl = analyze_pnl(bars, signals)
            pnl_out = {
                "pair_count": pnl["pair_count"],
                "wins": pnl["wins"],
                "losses": pnl["losses"],
                "win_rate": pnl["win_rate"],
                "total_net": pnl["total_net"],
                "total_fee": pnl["total_fee"],
                "avg_net": pnl["avg_net"],
                "avg_pct": pnl["avg_pct"],
                "best": pnl["best"],
                "worst": pnl["worst"],
                "max_drawdown": pnl["max_drawdown"],
                "avg_days": pnl["avg_days"],
                "holding": pnl["holding"],
                "capital": pnl["capital"],
                "return_pct": pnl["return_pct"],
                "rule": pnl["rule"],
                "capital_note": pnl["capital_note"],
                "pairs": [
                    {"buyDate": p.buy_date, "buyPrice": p.buy_price,
                     "sellDate": p.sell_date, "sellPrice": p.sell_price,
                     "shares": p.shares, "net": p.net, "pct": round(p.pnl_pct, 2),
                     "days": p.days}
                    for p in pnl["pairs"]
                ],
            }
        except Exception as error:  # noqa: BLE001
            pnl_out = {"error": f"{type(error).__name__}: {error}"}

        # 把指标和 K 线一起返回：前端画图和画标记都用这一份，不再重算
        series = []
        for i, b in enumerate(bars):
            prev_close = bars[i - 1].close if i > 0 else (b.open or 0)
            series.append({
                "date": b.date, "open": b.open, "high": b.high, "low": b.low,
                "close": b.close, "volume": b.volume,
                "ma5": ma5[i], "ma10": ma10[i], "ma20": ma20[i], "ma60": ma60[i],
                "volumeRatio": vr[i], "deviation3d": dev[i],
                "limit": limit_tag(prev_close, b.close),
            })

        return self._send({
            "ok": True,
            "code": code,
            "name": raw[-1].get("name"),
            "count": len(bars),
            "position": None if position is None else {"cost": position.cost},
            "series": series,
            "signals": [
                {"kind": s.kind, "side": s.side, "date": s.date, "price": s.price,
                 "reason": s.reason, "detail": s.detail}
                for s in signals
            ],
            "pnl": pnl_out,
        })

    def _dates(self, query):
        limit = int((query.get("limit") or ["30"])[0])
        store = self._store()
        try:
            days = store.dates(limit=max(1, min(limit, 400)))
        finally:
            pass
        return self._send({"ok": True, "count": len(days), "dates": days})


def make_server(db_path: str = str(DEFAULT_DB), host: str = HOST, port: int = PORT) -> ThreadingHTTPServer:
    handler = type("BoundFeedHandler", (FeedHandler,), {"store_path": db_path})
    return ThreadingHTTPServer((host, port), handler)


def serve(db_path: str = str(DEFAULT_DB), host: str = HOST, port: int = PORT) -> None:
    server = make_server(db_path, host, port)
    print(f"quant-feed 监听 http://{host}:{port}  数据库 {db_path}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    serve()
