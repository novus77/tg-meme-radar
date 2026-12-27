"""Run an isolated local feed for each capability combination."""
import json
import os
import socket
import subprocess
import tempfile
import urllib.request
from pathlib import Path
from zipfile import ZipFile
from hashlib import sha256

root=Path(__file__).resolve().parents[3]
prefix=root/"dist"/"Meme雷达-Chrome侧栏-V"
with ZipFile(str(prefix)+"1.3.0.zip") as old, ZipFile(str(prefix)+"1.4.0.zip") as new:
    manifest=json.loads(old.read("manifest.json"))
    manifest["version"]="1.4.0"
    assert manifest==json.loads(new.read("manifest.json"))
    assert sorted(old.namelist())==sorted(new.namelist())
    for item in new.namelist():
        assert new.read(item)==(root/"packages"/"sidepanel"/item).read_bytes()
    print(len(new.namelist()),sha256(Path(new.filename).read_bytes()).hexdigest())

for details, enhanced, eth in [(1,0,1),(1,1,1),(1,1,0),(0,1,1),(1,0,0)]:
    with tempfile.TemporaryDirectory() as folder:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        assert port not in (3765,3766)
        env=dict(PATH=os.environ["PATH"],HOME=folder,RADAR_EXTENSION_ID="a"*32,RADAR_MARKET_LOOKUP="1",
                 RADAR_TOKEN_DETAILS=str(details),RADAR_LAUNCH_PROGRESS_V1=str(enhanced),RADAR_ETH_TIME=str(eth),RADAR_ETH_SALE="1")
        child=subprocess.Popen(["bun","acceptance/independent-feed.ts",str(port),folder],stdout=subprocess.PIPE,env=env)
        try:
            assert any(line.startswith(b"READY") for line in child.stdout)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/market/status",timeout=3) as response:
                data=json.load(response)
            assert data["tokenDetail"]==bool(details)
            flags=data.get("capabilities",{})
            assert bool(flags.get("ethereumLaunchV1"))==bool(details and eth)
            assert bool(flags.get("launchProgressV1"))==bool(details and enhanced)
            print(port,flags)
        finally:
            child.terminate()
            child.wait(timeout=5)
