"""The phone as a scanner.

The app opens a small web server on the local network (Wi-Fi) and shows a QR
code. The phone opens the page, takes photos of the answer sheets with its
camera and sends them; they arrive as imported scans of the chosen exam. No
internet, no app to install. The server lives only while the window on the
desktop is open, and only a link with the session's random token works.
"""

from __future__ import annotations

import base64
import json
import secrets
import socket
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import cv2
import numpy as np

from .base import ServiceError

MAX_UPLOAD = 40 << 20  # one photo
IDLE_LIMIT = 2 * 3600  # seconds without activity before the session closes
DEFAULT_PORT = 8790


def lan_addresses() -> list[str]:
    """This computer's addresses on the local network (best first)."""
    found: list[str] = []
    try:  # the interface the system would use to go out (no packet is sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in found:
                found.append(ip)
    except OSError:
        pass
    private = [ip for ip in found if ip.startswith(("192.168.", "10.", "172.")) and not ip.startswith("127.")]
    return private or [ip for ip in found if not ip.startswith("127.")] or ["127.0.0.1"]


def qr_svg(text: str) -> str:
    from reportlab.graphics.barcode import qrencoder as q

    code = q.QRCode(None, q.QRErrorCorrectLevel.M)
    code.addData(text)
    code.make()
    n = code.getModuleCount()
    quiet = 3
    cells = "".join(f"M{c + quiet},{r + quiet}h1v1h-1z" for r in range(n) for c in range(n) if code.isDark(r, c))
    size = n + 2 * quiet
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">'
            f'<rect width="{size}" height="{size}" fill="#fff"/><path d="{cells}" fill="#000"/></svg>')


def _thumb(data: bytes) -> str | None:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None
    h, w = img.shape[:2]
    s = 220 / max(h, w)
    small = cv2.resize(img, (max(1, int(w * s)), max(1, int(h * s))), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return base64.b64encode(buf.tobytes()).decode() if ok else None


class MobileMixin:
    db: Any
    dirs: Any
    _mobile: dict | None = None
    _mobile_server: ThreadingHTTPServer | None = None
    _mobile_lock = threading.Lock()

    # ------------------------------------------------------------------ RPC
    def mobile_start(self, exam_id: int, port: int | None = None) -> dict:
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        with self._mobile_lock:
            if self._mobile_server is None:
                self._mobile_server = self._mobile_listen(port or DEFAULT_PORT)
            same = self._mobile and self._mobile["exam_id"] == exam["id"]
            if not same:
                self._mobile = {"exam_id": exam["id"], "exam_name": exam["name"], "token": secrets.token_urlsafe(12),
                                "received": [], "seen": 0.0, "started": time.time(), "active": time.time()}
        return self.mobile_status()

    def mobile_status(self) -> dict:
        m = self._mobile
        srv = self._mobile_server
        if not m or not srv:
            return {"active": False}
        if time.time() - m["active"] > IDLE_LIMIT:
            self.mobile_stop()
            return {"active": False, "expired": True}
        port = srv.server_address[1]
        hosts = lan_addresses()
        urls = [f"http://{h}:{port}/m/{m['token']}" for h in hosts]
        return {"active": True, "exam_id": m["exam_id"], "exam_name": m["exam_name"], "url": urls[0], "urls": urls,
                "qr_svg": qr_svg(urls[0]), "port": port, "received": m["received"][-60:], "count": len(m["received"]),
                "phone_seen": m["seen"], "phone_online": time.time() - m["seen"] < 12}

    def mobile_stop(self) -> dict:
        with self._mobile_lock:
            srv, self._mobile_server, self._mobile = self._mobile_server, None, None
        if srv:
            threading.Thread(target=srv.shutdown, daemon=True).start()
        return {"active": False}

    # ------------------------------------------------------------------ server
    def _mobile_listen(self, port: int) -> ThreadingHTTPServer:
        services = self

        class Handler(BaseHTTPRequestHandler):
            server_version = "UniOMR"

            def log_message(self, *a: Any) -> None:  # quiet
                pass

            def _session(self) -> tuple[dict | None, list[str]]:
                parts = [unquote(x) for x in urlparse(self.path).path.split("/") if x]
                m = services._mobile
                if len(parts) < 2 or parts[0] != "m" or not m or not secrets.compare_digest(parts[1], m["token"]):
                    return None, parts
                m["seen"] = m["active"] = time.time()
                return m, parts[2:]

            def _send(self, code: int, body: bytes, ctype: str, cache: bool = False) -> None:
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "max-age=86400" if cache else "no-store")
                self.end_headers()
                self.wfile.write(body)

            def _json(self, obj: dict, code: int = 200) -> None:
                self._send(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

            def do_GET(self) -> None:  # noqa: N802
                m, rest = self._session()
                if not m:
                    return self._send(404, "Not found".encode(), "text/plain")
                if rest == ["ping"]:
                    return self._json({"count": len(m["received"]), "exam": m["exam_name"]})
                if not rest:
                    return self._send(200, PAGE.replace("{{EXAM}}", _esc(m["exam_name"])).replace("{{BASE}}", "/m/" + m["token"]).encode(), "text/html; charset=utf-8")
                if len(rest) == 2 and rest[0] == "font" and rest[1] in FONTS:
                    from ..paths import FONTS_DIR

                    return self._send(200, (FONTS_DIR / FONTS[rest[1]]).read_bytes(), "font/ttf", cache=True)
                self._send(404, b"Not found", "text/plain")

            def do_POST(self) -> None:  # noqa: N802
                m, rest = self._session()
                if not m or rest != ["up"]:
                    return self._send(404, b"Not found", "text/plain")
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > MAX_UPLOAD:
                    return self._json({"ok": False, "error": "too_large"}, 413)
                data = self.rfile.read(n)
                q = parse_qs(urlparse(self.path).query)
                name = (q.get("name") or ["phone.jpg"])[0][:80]
                force = (q.get("force") or ["0"])[0] == "1"
                try:
                    out = services._mobile_receive(m, data, name, force)
                except ServiceError as exc:
                    return self._json({"ok": False, "error": str(exc)}, 400)
                except Exception as exc:  # noqa: BLE001
                    return self._json({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                self._json(out)

        last: OSError | None = None
        for p in (port, 0):
            try:
                srv = ThreadingHTTPServer(("0.0.0.0", p), Handler)
                srv.daemon_threads = True
                threading.Thread(target=srv.serve_forever, name="mobile-scanner", daemon=True).start()
                return srv
            except OSError as exc:
                last = exc
        raise ServiceError("mobile_port", f"Cannot open the phone connection: {last}")

    def _mobile_receive(self, m: dict, data: bytes, name: str, force: bool = False) -> dict:
        gray = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
        if gray is None:
            raise ServiceError("bad_image", "Not a photo the app can read")
        # Check the photo now, while the student's sheet is still in hand: a
        # photo that cannot be read well is retaken instead of reviewed later.
        check: dict = {"ok": True, "issue": None}
        if not force:
            try:
                from ..omr.reader import photo_check

                exam = self._exam_row(m["exam_id"])  # type: ignore[attr-defined]
                check = photo_check(gray, self._exam_layout(exam))  # type: ignore[attr-defined]
            except ServiceError:
                check = {"ok": True, "issue": None}  # no layout to check against: let it through
            if not check["ok"]:
                return {"ok": False, "issue": check["issue"], "count": len(m["received"])}
        ext = ".png" if data[:4] == b"\x89PNG" else ".jpg"
        stem = name.rsplit(".", 1)[0] or "phone"
        res = self.scan_import(m["exam_id"], [{"name": f"{stem}-{uuid.uuid4().hex[:6]}{ext}",  # type: ignore[attr-defined]
                                              "data_base64": base64.b64encode(data).decode()}])
        item = {"at": time.time(), "name": name, "paper_ids": res["added"], "duplicate": bool(res["duplicates"]), "thumb": _thumb(data),
                "forced": force}
        m["received"].append(item)
        return {"ok": True, "added": len(res["added"]), "duplicate": item["duplicate"], "count": len(m["received"])}


FONTS = {"r": "IBMPlexSansArabic-Regular.ttf", "s": "IBMPlexSansArabic-SemiBold.ttf", "b": "IBMPlexSansArabic-Bold.ttf"}


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


PAGE = r"""<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#161b24"><title>UniOMR — تصوير الأوراق</title>
<style>
@font-face{font-family:Plex;src:url({{BASE}}/font/r) format("truetype");font-weight:400;font-display:swap}
@font-face{font-family:Plex;src:url({{BASE}}/font/s) format("truetype");font-weight:600;font-display:swap}
@font-face{font-family:Plex;src:url({{BASE}}/font/b) format("truetype");font-weight:700;font-display:swap}
:root{--bg:#eef0f3;--surface:#fff;--surface-2:#f4f5f7;--border:#dfe2e7;--border-strong:#c3c8d1;--fg:#171b22;--muted:#5d6573;
 --accent:#2e7d57;--accent-hover:#276b4a;--accent-soft:#e3f1e9;--accent-fg:#fff;--danger:#b42318;--danger-soft:#fdecea;
 --warning:#9a5b0b;--warning-soft:#fdf1df;--sidebar:#161b24;--sidebar-2:#1f2530;--sidebar-fg:#c8ceda;--sidebar-muted:#7c8596;--on-dark:#7fd0a4}
@media (prefers-color-scheme:dark){:root{--bg:#11141a;--surface:#181c23;--surface-2:#1f242d;--border:#2a303b;--border-strong:#3d4552;--fg:#e6e9ef;--muted:#98a1b0;
 --accent:#6cc596;--accent-hover:#84d3a9;--accent-soft:#173226;--accent-fg:#0b1d13;--danger:#f2877d;--danger-soft:#3a1b19;--warning:#f0b45a;--warning-soft:#36270f;--sidebar:#0c0f14;--sidebar-2:#161a21}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--fg);font:400 15px/1.6 Plex,system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}
svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
header{background:var(--sidebar);color:#fff;padding:calc(14px + env(safe-area-inset-top)) 18px 18px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{font-weight:700;font-size:19px;letter-spacing:-.2px}
.pill{display:inline-flex;align-items:center;gap:7px;padding:4px 11px;border-radius:999px;background:var(--sidebar-2);color:var(--sidebar-fg);font-size:12.5px;font-weight:600}
.dot{width:7px;height:7px;border-radius:50%;background:var(--sidebar-muted)}
.on .dot{background:var(--on-dark);box-shadow:0 0 0 3px rgba(127,208,164,.18)}
.exam{margin-top:14px}.exam small{display:block;color:var(--sidebar-muted);font-size:12px}.exam b{font-weight:600;font-size:16px;color:#fff}
main{max-width:560px;margin:0 auto;padding:16px 16px calc(28px + env(safe-area-inset-bottom))}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px}
.actions{padding:14px;display:grid;gap:10px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;min-height:52px;border-radius:10px;border:1px solid transparent;font:600 16px Plex,system-ui,sans-serif;cursor:pointer;transition:background .15s,transform .1s}
.btn:active{transform:scale(.985)}
.primary{background:var(--accent);color:var(--accent-fg);min-height:60px;font-size:17px}.primary:hover{background:var(--accent-hover)}
.outline{background:var(--surface);color:var(--fg);border-color:var(--border-strong)}
.btn.sm{min-height:36px;font-size:13.5px;padding:0 12px;border-radius:8px;white-space:nowrap;gap:7px}.btn.sm svg{width:16px;height:16px}
.ghost{background:transparent;color:var(--muted)}
input[type=file]{display:none}
.guide{margin-top:12px;padding:14px 16px}
.guide h2{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--muted)}
.g{display:flex;gap:12px;align-items:flex-start;padding:7px 0;font-size:14px}
.g span.i{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:8px;background:var(--accent-soft);color:var(--accent)}
.g span.i svg{width:17px;height:17px}.g p{margin:5px 0 0}
.stats{display:grid;grid-template-columns:repeat(3,1fr);margin-top:12px}
.stat{padding:12px 14px}.stat+.stat{border-inline-start:1px solid var(--border)}
.stat b{display:block;font-size:24px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums}.stat small{color:var(--muted);font-size:12px}
.stat.ok b{color:var(--accent)}.stat.bad b{color:var(--danger)}
.list{margin-top:12px;overflow:hidden}.list:empty{display:none}
.row{display:flex;gap:12px;align-items:center;padding:10px 12px;border-top:1px solid var(--border);animation:in .28s ease-out both}
.row:first-child{border-top:0}
.thumb{position:relative;width:46px;height:62px;border-radius:6px;overflow:hidden;background:var(--surface-2);border:1px solid var(--border);flex:none}
.thumb img{width:100%;height:100%;object-fit:cover}
.body{min-width:0;flex:1}.t{font-weight:600;font-size:14px}.s{font-size:12.5px;color:var(--muted);margin-top:1px}
.bar{height:4px;border-radius:4px;background:var(--surface-2);margin-top:7px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--accent);transition:width .2s}
.st{display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;flex:none}
.st svg{width:16px;height:16px;stroke-width:2.4}
.ok .st{background:var(--accent-soft);color:var(--accent)}.dup .st{background:var(--surface-2);color:var(--muted)}
.bad .st{background:var(--danger-soft);color:var(--danger)}.bad .s{color:var(--danger)}
.btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.spin{width:18px;height:18px;border-radius:50%;border:2px solid var(--border);border-top-color:var(--accent);animation:sp .8s linear infinite}
.foot{display:flex;align-items:center;justify-content:center;gap:8px;color:var(--muted);font-size:12px;margin-top:22px;text-align:center}.foot svg{width:15px;height:15px}
@keyframes in{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}@keyframes sp{to{transform:rotate(360deg)}}
</style></head><body>
<header>
 <div class="top"><div class="brand">UniOMR</div><div class="pill" id="conn"><span class="dot"></span><span id="connT">جارٍ الاتصال</span></div></div>
 <div class="exam"><small>الامتحان</small><b>{{EXAM}}</b></div>
</header>
<main>
 <section class="card actions">
  <label class="btn primary"><input id="cam" type="file" accept="image/*" capture="environment">
   <svg viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/></svg>تصوير ورقة</label>
  <label class="btn outline"><input id="lib" type="file" accept="image/*" multiple>
   <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>اختيار من معرض الصور</label>
 </section>
 <section class="card guide">
  <h2>لقراءة دقيقة</h2>
  <div class="g"><span class="i"><svg viewBox="0 0 24 24"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/></svg></span><p>الورقة كاملة داخل الصورة، والزوايا الأربع ظاهرة.</p></div>
  <div class="g"><span class="i"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></span><p>على سطح مستوٍ وبضوء جيد، بدون ظل على الورقة.</p></div>
  <div class="g"><span class="i"><svg viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/></svg></span><p>صوّر من فوق مباشرة وثبّت الموبايل حتى تتضح الصورة.</p></div>
 </section>
 <section class="card stats">
  <div class="stat ok"><b id="nOk">0</b><small>وصلت</small></div>
  <div class="stat bad"><b id="nBad">0</b><small>تحتاج إعادة</small></div>
  <div class="stat"><b id="nUp">0</b><small>قيد الإرسال</small></div>
 </section>
 <section class="card list" id="list"></section>
 <div class="foot"><svg viewBox="0 0 24 24"><path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/></svg>اتصال مباشر مع الحاسبة على نفس الشبكة، بدون إنترنت</div>
</main>
<script>
const base=location.pathname.replace(/\/$/,"");
const $=id=>document.getElementById(id);
const ICON={ok:'<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',bad:'<svg viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
 dup:'<svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V4a1 1 0 0 1 1-1h11"/></svg>',
 cam:'<svg viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/></svg>',
 send:'<svg viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',retry:'<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>'};
const WHY={no_sheet:"ما ظهرت الورقة كاملة. خلّ الزوايا الأربع داخل الصورة.",misaligned:"الورقة مائلة أو منحنية. سطّحها وصوّر من فوق مباشرة.",
 blurry:"الصورة غير واضحة. ثبّت الموبايل حتى يكتمل التركيز.",dark:"الصورة معتمة. صوّر في مكان أضوأ.",net:"ما وصلت. تأكد من الاتصال وحاول مرة ثانية.",bad_image:"ملف غير صالح."};
let seq=0,queue=Promise.resolve(),up=0;
function counts(){$("nOk").textContent=document.querySelectorAll(".row.ok,.row.dup").length;$("nBad").textContent=document.querySelectorAll(".row.bad").length;$("nUp").textContent=up;}
function shrink(file){return new Promise((res,rej)=>{const url=URL.createObjectURL(file);const im=new Image();
 im.onload=()=>{const s=Math.min(1,2800/Math.max(im.width,im.height));const c=document.createElement("canvas");c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);
 c.getContext("2d").drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(url);c.toBlob(b=>b?res(b):rej(),"image/jpeg",0.92)};im.onerror=rej;im.src=url;});}
function post(blob,name,force,onp){return new Promise((res,rej)=>{const x=new XMLHttpRequest();x.open("POST",base+"/up?name="+encodeURIComponent(name)+(force?"&force=1":""));
 x.upload.onprogress=e=>{if(e.lengthComputable)onp(e.loaded/e.total)};x.onload=()=>{try{res(JSON.parse(x.responseText))}catch(e){rej(e)}};x.onerror=rej;x.send(blob);});}
function el(h){const t=document.createElement("template");t.innerHTML=h.trim();return t.content.firstChild;}
function add(file,force,replace){const n=replace?replace.dataset.n:++seq;
 const row=el(`<div class="row up" data-n="${n}"><div class="thumb"><img alt=""></div><div class="body"><div class="t">ورقة ${n}</div><div class="s">جارٍ الإرسال والتحقق</div><div class="bar"><i></i></div></div><div class="st"><div class="spin"></div></div></div>`);
 row.querySelector("img").src=URL.createObjectURL(file);
 if(replace)replace.replaceWith(row);else $("list").prepend(row);up++;counts();
 queue=queue.then(async()=>{let j;try{const blob=await shrink(file);j=await post(blob,file.name||"photo.jpg",force,p=>{row.querySelector(".bar i").style.width=Math.round(p*90)+"%"});}catch(e){j={ok:false,issue:"net"}}
  up--;row.classList.remove("up");const bar=row.querySelector(".bar");bar&&bar.remove();const s=row.querySelector(".s"),st=row.querySelector(".st");
  if(j.ok){row.classList.add(j.duplicate?"dup":"ok");s.textContent=j.duplicate?"نفس الصورة وصلت قبل":(force?"أُرسلت كما هي":"وصلت وجاهزة للقراءة");st.innerHTML=j.duplicate?ICON.dup:ICON.ok;if(navigator.vibrate)navigator.vibrate(25);}
  else{row.classList.add("bad");s.textContent=WHY[j.issue]||WHY.net;st.innerHTML=ICON.bad;
   const b=el(`<div class="btns"><button class="btn sm primary" type="button">${ICON.cam}أعد التصوير</button>${j.issue==="net"?`<button class="btn sm outline" type="button">${ICON.retry}أعد الإرسال</button>`:`<button class="btn sm ghost" type="button">${ICON.send}أرسلها كما هي</button>`}</div>`);
   row.querySelector(".body").append(b);const [again,keep]=b.querySelectorAll("button");
   again.onclick=()=>{pending=row;$("cam").click();};keep.onclick=()=>add(file,j.issue!=="net",row);if(navigator.vibrate)navigator.vibrate([40,60,40]);}
  counts();});}
let pending=null;
$("cam").addEventListener("change",e=>{const f=e.target.files[0];if(f){add(f,false,pending);}pending=null;e.target.value="";});
$("lib").addEventListener("change",e=>{for(const f of e.target.files)add(f,false,null);e.target.value="";});
function ping(){fetch(base+"/ping",{cache:"no-store"}).then(r=>r.json()).then(()=>{$("conn").classList.add("on");$("connT").textContent="متصل بالحاسبة"}).catch(()=>{$("conn").classList.remove("on");$("connT").textContent="غير متصل"});}
ping();setInterval(ping,6000);
</script></body></html>"""
