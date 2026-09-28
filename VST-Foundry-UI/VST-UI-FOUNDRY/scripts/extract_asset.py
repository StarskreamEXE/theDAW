"""Pull the uploaded UI-pack asset (id t6vtwnp) out of the Foundry session JSON."""

import base64
import json
import os
import sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sess = json.load(
    open(os.path.join(root, "data", "sessions", "latest.json"), encoding="utf-8")
)

found = []


def walk(o, path=""):
    if isinstance(o, dict):
        if o.get("id") == "t6vtwnp":
            found.append((path, o))
        for k, v in o.items():
            walk(v, path + "/" + k)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            walk(v, f"{path}[{i}]")


walk(sess)
if not found:
    print("asset t6vtwnp not found in session")
    sys.exit(1)

for path, obj in found:
    keys = {
        k: (v[:60] + "..." if isinstance(v, str) and len(v) > 60 else v)
        for k, v in obj.items()
    }
    print("FOUND", path, keys)
    for field in ("url", "dataUrl", "src", "data"):
        v = obj.get(field)
        if isinstance(v, str) and v.startswith("data:image"):
            head, b64 = v.split(",", 1)
            out = os.path.join(root, "scratch-ui-pack", "pack_28.png")
            os.makedirs(os.path.dirname(out), exist_ok=True)
            open(out, "wb").write(base64.b64decode(b64))
            print("WROTE", out, len(b64) * 3 // 4, "bytes,", head)
