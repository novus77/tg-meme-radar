"""Verify both panels against recorded public integration responses."""
import json
import re
from pathlib import Path

root = Path(__file__).parent
for folder in ("live14-bcM4rd","live14-5jGBwp","live14-a7zWPK"):
    report = json.loads((root / folder / "report.json").read_text())
    assert not report["errors"]
    for r in report["results"]:
        left, right = r["pair"]
        assert {k for k in left.keys()|right.keys() if left.get(k)!=right.get(k)} <= {"asOfMs"}
        for pattern in (r"价格\n([^\n]+)",r"持币地址\n([^\n]+)",r"买入\t([^\n]+)",r"卖出\t([^\n]+)"):
            a,b = [re.search(pattern,t)[1] for t in r["text"]]
            assert a==b,(r["name"],a,b)
        p=(left["detail"].get("launchProgress") or {}).get("data") or {}
        if p.get("ratioPct"):
            assert all(p["ratioPct"]+"%" in t and p["protocol"] in t for t in r["text"])
        if p.get("verification")=="estimated":
            assert all("估算" in t for t in r["text"])
        if left.get("reason")=="low_liquidity":
            assert all("价格\n—" in t for t in r["text"])
        print(folder,r["name"],left["state"],p.get("ratioPct"),"OK")
