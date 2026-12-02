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
# Watchdog: a hang must fail this step quickly, not run until the job limit.
import threading  # noqa: E402


def _watchdog():
    import os
    import time
    time.sleep(600)
    print("TIMEOUT: the frozen engine did not answer within 10 minutes", flush=True)
    p.kill()
    os._exit(3)


threading.Thread(target=_watchdog, daemon=True).start()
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
# Background grading run (worker processes started while the engine is
# waiting on its input pipe: this hung on Windows before 0.16.1).
import time  # noqa: E402
ids2 = call("scan.import", exam_id=exam["id"], files=[{**f, "name": "again-" + f["name"]} for f in files[:1]])["added"]
st = call("scan.job_start", exam_id=exam["id"], paper_ids=ids + ids2)
for _ in range(600):
    st = call("scan.job_status")
    if not st["running"]:
        break
    time.sleep(0.1)
assert not st["running"] and st["done"] == len(ids + ids2) and st["failed"] == 0, st
print("background grading in frozen engine: OK")
new_files = []
for i in range(10, 12):  # new sheets (identical images would be skipped as duplicates)
    img, _ = make_scan(design, random_spec(layout, seed=i), dpi=150, seed=i)
    new_files.append({"name": f"bg{i}.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()})
st = call("scan.job_import", exam_id=exam["id"], files=new_files)
for _ in range(600):
    st = call("scan.job_status")
    if not st["running"]:
        break
    time.sleep(0.1)
assert not st["running"] and st["imported"]["added"] == 2 and st["done"] == 2 and st["failed"] == 0, st
print("background import + grading in frozen engine: OK")
# "Try an example": the synthetic-sheet generator is bundled and its sheets read.
demo = call("demo.create")
st = call("scan.job_import", exam_id=demo["exam_id"], files=[{"path": f} for f in demo["files"]])
for _ in range(1200):
    st = call("scan.job_status")
    if not st["running"]:
        break
    time.sleep(0.1)
assert not st["running"] and st["imported"]["added"] == 24 and st["failed"] == 0, st
print("built-in example exam in frozen engine: OK")
# Excel report (openpyxl in the frozen build).
assert call("reports.excel", exam_id=exam["id"], lang="ar")["bytes"] > 5000
# Update check over HTTPS (frozen ssl + Windows certificate store).
# Reaching GitHub without an error is what this proves; the releases list may
# be empty right after the public releases repository is created.
upd = call("updates.check")
assert isinstance(upd["releases"], list) and upd["current"], upd
print("update check in frozen engine: OK, latest", upd["latest"], "via", upd.get("source"))
# The fallback source (releases feed + fixed download links) must work too.
feed = call("updates.check", source="feed")
assert isinstance(feed["releases"], list) and all(r["installer"] for r in feed["releases"]), feed
print("update check via releases feed: OK, latest", feed["latest"])
p.stdin.close()
p.wait(timeout=30)
