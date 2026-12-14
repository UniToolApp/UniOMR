import { isTauri } from "./engine";

/** Ask for permission to show system notifications (once, quietly). */
export function primeNotifications() {
  try { if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission(); } catch { /* not offered */ }
}

/** Tell the user a long job finished while they were looking elsewhere: a
 *  system notification, the taskbar icon asking for attention, a short chime
 *  and a ✓ in the window title until they come back. */
export function notifyDone(title: string, body: string) {
  const away = document.hidden || !document.hasFocus();
  if (!away) return false;
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, silent: true, tag: "uniomr-job" });
      n.onclick = () => { window.focus(); n.close(); };
    }
  } catch { /* ignore */ }
  if (isTauri()) {
    void import("@tauri-apps/api/window").then(({ getCurrentWindow, UserAttentionType }) =>
      getCurrentWindow().requestUserAttention(UserAttentionType.Informational)).catch(() => {});
  }
  chime();
  const was = document.title;
  document.title = `✓ ${title}`;
  const back = () => { document.title = was; window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", vis); };
  const vis = () => { if (!document.hidden) back(); };
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", vis);
  return true;
}

function chime() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t0 = ctx.currentTime + i * 0.14;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(t0); o.stop(t0 + 0.4);
    });
    window.setTimeout(() => void ctx.close(), 900);
  } catch { /* no audio */ }
}
