"""CI check: the frozen engine can recognise papers in parallel worker
processes (spawn + freeze_support) and gives the same answers as one by one."""

import base64
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
import cv2  # noqa: E402

from uniomr.testing.synth import make_scan, random_spec  # noqa: E402

exe = sys.argv[1]
data = tempfile.mkdtemp()
p = subprocess.Popen([exe, "--stdio", "--data-dir", data], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
                     env={**__import__("os").environ, "UNIOMR_WORKERS": "2"})
assert json.loads(p.stdout.readline()) == {"event": "ready"}
n = 0


def call(method, **params):
    global n
    n += 1
    p.stdin.write(json.dumps({"id": n, "method": method, "params": params}) + "\n")
    p.stdin.flush()
    r = json.loads(p.stdout.readline())
    assert "error" not in r, r
    return r["result"]


tpl = call("templates.create", name="CI", question_count=20)
exam = call("exams.create", name="CI", template_id=tpl["id"])
layout = call("layouts.get", layout_id=exam["layout_id"])
design = tpl["design"]
files = []
specs = []
for i in range(4):
    spec = random_spec(layout, seed=i)
    specs.append(spec)
    img, _ = make_scan(design, spec, dpi=150, seed=i)
    files.append({"name": f"p{i}.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()})
ids = call("scan.import", exam_id=exam["id"], files=files)["added"]
out = call("scan.process_many", paper_ids=ids)
assert [x["status"] for x in out] and all(x["status"] != "failed" for x in out), out
for pid, spec in zip(ids, specs):
    ans = {a["question_no"]: a["detected"] for a in call("scan.paper", paper_id=pid, include_image=False)["answers"]}
    assert all(ans[q] == spec.answers.get(q, "") for q in ans), pid
print("parallel recognition in frozen engine: OK")
# Excel report (openpyxl in the frozen build).
assert call("reports.excel", exam_id=exam["id"], lang="ar")["bytes"] > 5000
# Update check over HTTPS (frozen ssl + Windows certificate store).
upd = call("updates.check")
assert upd["releases"] and upd["current"], upd
print("update check in frozen engine: OK, latest", upd["latest"], "via", upd.get("source"))
# The fallback source (releases feed + fixed download links) must work too.
feed = call("updates.check", source="feed")
assert feed["releases"] and feed["releases"][0]["installer"], feed
print("update check via releases feed: OK, latest", feed["latest"])
p.stdin.close()
p.wait(timeout=30)
