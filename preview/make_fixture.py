"""生成页面核对用的 state 数据。"""
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(__file__).resolve().parent / "desk-fixture.json"

DESK = {
    "ok": True, "seq": 12,
    "teams": [{
        "id": "quant", "name": "量化交易团队", "tradingMode": "simulated",
        "members": [
            {"id": "pm", "name": "主理人", "role": "组合经理", "stage": "decide",
             "skills": ["a"], "description": "统筹", "personality": "只看归谁"},
            {"id": "risk", "name": "风控官", "role": "风控官", "gate": "risk",
             "canApprove": True, "veto": True, "skills": ["b"], "description": "否决", "personality": "不信"},
            {"id": "introspector", "name": "自省官", "role": "经验教训", "stage": "review",
             "skills": ["c"], "description": "事后审视", "personality": "不找借口"},
        ],
    }],
    "approvals": [], "meeting": [
        {"by": "pm", "byName": "主理人", "at": "2026-12-12T08:35:00Z", "text": "板块确认收敛到电力设备一个方向"},
        {"by": "risk", "byName": "风控官", "at": "2026-12-12T08:40:00Z", "text": "仓位上限 50%，单票不超过 25%"},
    ], "tasks": [], "log": [], "scheduler": {"points": []},
    "book": {
        "account": {"totalAssets": 58000, "availableCash": 58000, "marketValue": 0,
                    "dailyPnl": 1240, "totalPnl": 1240, "initialCapital": 80000},
        "positions": [], "trades": [],
    },
    "graph": {"running": [], "recent": []},
    "chainProgress": {"total": 9, "done": 3, "running": [], "current": "screen"},
    "liveness": {"members": {}}, "chain": [], "gates": [],
    "day": {"date": "2026-12-12", "stages": {
        "macro": {"status": "done", "deliverable": "风险预算 50%"},
        "theme": {"status": "done", "deliverable": "电力设备"},
        "sector": {"status": "running", "startedAt": "2026-12-12T08:35:00Z"},
    }},
    "plan": {"id": "p1", "at": "2026-12-12T09:15:00Z", "lines": [
        {"side": "buy", "code": "300750", "name": "宁德时代", "shares": 100, "price": 206.34,
         "stop": 191.9, "amount": 20634, "anomalyPct": 4, "score": 73,
         "anomaly": {"state": "safe", "allow": True, "label": "安全（4.0%）"},
         "reason": "电力设备强度 86",
         "dims": {"theme": {"score": 86, "note": "电力设备"},
                  "fundamental": {"score": 78, "note": "PE 22.4"},
                  "technical": {"score": 74, "note": "站上 20 日线"},
                  "position": {"score": 52, "note": "+18%"},
                  "anomaly": {"score": 55, "note": "3 日 4%"},
                  "other": {"score": 90, "note": "无解禁"}},
         "wrong": "跌破 191.90"},
    ]},
    "positions": {"corrupt": False, "equity": 58000, "cash": 58000, "totalPct": 24.6,
                  "cashPct": 75.4, "count": 1, "maxPositions": 5, "maxSinglePct": 25,
                  "overLimit": [],
                  "positions": [{"code": "600519", "name": "贵州茅台", "shares": 100,
                                 "costPrice": 1600, "lastPrice": 1542, "marketValue": 154200,
                                 "weightPct": 24.6, "overLimit": False}]},
    "watchlist": [{"code": "601012", "name": "隆基绿能", "trigger": "放量站上 19.20",
                   "invalidate": "跌破 17.11", "priority": 1}],
    "health": [{"name": "板块轮动", "winRate": 62, "profitFactor": 1.9, "health": "ok", "weight": 1},
               {"name": "多因子", "winRate": 38, "profitFactor": 0.8, "health": "paused", "weight": 0}],
    "closing": {"pnl": 1240, "benchmarkPct": -0.31, "excessPct": 1.86, "verdict": "赚在选股",
                "attribution": [{"id": "stock", "label": "选股", "value": 768}],
                "flows": [{"name": "电力设备", "net": 42.8}, {"name": "白酒", "net": -11.6}],
                "news": [{"id": "n1", "level": "P1", "text": "国网投资超预期",
                          "at": "2026-12-12T08:12:00Z"}]},
    "events": [
        {"id": "e1", "level": "P2", "text": "300033 收到证监会立案调查通知书", "at": "2026-12-12T10:31:00Z"},
        {"id": "e2", "level": "P1", "text": "国网 2027 年投资计划超预期 12%", "at": "2026-12-12T08:12:00Z"},
        {"id": "e3", "level": "P0", "text": "某论坛称新能源补贴退坡，未经证实", "at": "2026-12-12T14:08:00Z"},
    ],
    "rules": {
        "reasonDims": [{"id": "theme", "label": "行业题材", "weight": 0.2},
                       {"id": "fundamental", "label": "基本面", "weight": 0.2},
                       {"id": "technical", "label": "技术面", "weight": 0.18},
                       {"id": "position", "label": "股价位置", "weight": 0.14},
                       {"id": "anomaly", "label": "异动风险", "weight": 0.16},
                       {"id": "other", "label": "其他风险", "weight": 0.12}],
        "exitRules": [
            {"id": "stop-loss", "label": "硬止损", "detail": "亏损 ≥ 7%", "action": "all"},
            {"id": "anomaly", "label": "异动风险", "detail": "3 日累计偏离 ≥ 16%", "action": "all"},
            {"id": "concentration", "label": "敞口失控", "detail": "单票占比 > 25%", "action": "trim"},
        ],
        "anomaly": {"hardThreshold": 20, "dangerThreshold": 16, "accelerateThreshold": 12},
    },
}

OUT.write_text(json.dumps(DESK, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"已写入 {OUT}")
