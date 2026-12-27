"""Offline, independent ABI audit of pinned attempts. No network or production parser."""
from base64 import b64decode
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct
import sys

root = Path(__file__).resolve().parents[1]
folder = root / "fixtures/token-data/coverage"
cohort = json.loads((folder / "cohort.json").read_text())
if "--freeze" in sys.argv:
    rows = {}
    for name in ("sale", "eth"):
        path = root.parents[1] / "docs/新币覆盖评审/源码/raw" / (name + "-proof.jsonl")
        for line in path.read_bytes().splitlines():
            r = json.loads(line)
            result = r["result"]
            sale = result.get("sale", {}).get("data") or {}
            moment = result.get("moment") or {}
            rows[r["chain"], r["ca"]] = dict(
                sha256=sha256(line).hexdigest(), observed=r["at"], calls=len(r["tape"]),
                platform=sale.get("platform"), pct=sale.get("progressPct"),
                proof=moment.get("proof"), reason=result.get("reason") or result.get("sale",{}).get("reason"),
            )
    with (folder / "baseline.json").open("x") as out:
        json.dump([dict(r, baseline=rows.get((r["chain"], r["ca"]))) for r in cohort], out, ensure_ascii=False, indent=2)

base = json.loads((folder / "baseline.json").read_text())
index = {(r["chain"], r["ca"]): r for r in base}
assert len(index) == len(cohort) == 300
for chain in ("solana", "bsc", "ethereum"):
    matches = [r["baseline"] for r in base if r["chain"] == chain]
    print(chain, Counter((r["proof"] or r["platform"] or r["reason"] or "unknown") if r else "pending" for r in matches))

def u64(data, offset):
    return struct.unpack_from("<Q", data, offset)[0]

for line in (folder / "live.jsonl").read_text().splitlines():
    row = json.loads(line)
    tape = row["tape"]
    progress = row["progress"]
    p = progress["data"]
    chain = "bsc" if row["ca"].startswith("0x") else "solana"
    prev = index[chain, row["ca"]]["baseline"]
    assert prev
    if chain == "solana":
        curve = b64decode(tape[0]["data"]["result"]["value"][0]["data"][0])
        logs = tape[-1]["data"]["result"]["meta"]["logMessages"]
        event = next(b64decode(s[14:]) for s in logs if s.startswith("Program data: ") and b64decode(s[14:])[:8].hex()=="1b72a94ddeeb6376")
        pos = 8
        for _ in range(3):
            pos += 4 + struct.unpack_from("<I", event, pos)[0]
        assert curve[81] == event[pos + 200] == 1
        assert u64(curve, 24) > u64(event, pos + 152)
        assert p["ratioPct"] is None and progress["reason"] == "progress_conflict"
    else:
        assert tape[0]["data"]["result"] == "0x38"
        head = tape[1]["data"]["result"]
        assert head["hash"] == p["snapshot"]["hash"]
        words = {}
        for hit in tape[2:]:
            call, pin = json.loads(hit["body"])["params"]
            assert pin == {"blockHash": head["hash"], "requireCanonical": True}
            if "result" not in hit["data"] or call["data"][:10] == "0x313ce567":
                continue
            assert call["data"].endswith(row["ca"][2:])
            raw = hit["data"]["result"][2:]
            words[call["data"][:10]] = [int(raw[i:i+64],16) for i in range(0,len(raw),64)]
        helper = words["0x1f69565f"]
        if helper[0]:
            n, d = helper[8] - helper[7], helper[8]
        else:
            n, d = words["0x62fafcca"][15], 10**18
        assert (str(n),str(d)) == (p["numeratorRaw"],p["denominatorRaw"])
        bp = n * 10000 // d
        assert p["ratioPct"] == ("<0.01" if n and not bp else f"{bp//100}.{bp%100:02}")
    print(row["ca"][:7], prev["platform"],prev["pct"],"->",p["protocol"],p["ratioPct"],progress["reason"],len(tape),row["elapsed"])
