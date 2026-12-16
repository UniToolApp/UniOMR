import { storageGet, storageSet } from "./utils";

/** Subtle interface sounds, synthesized with the Web Audio API — no files, so
 *  nothing to download and it works fully offline. Soft sine/triangle tones,
 *  short and quiet, meant to feel like a well-made desktop app, never a toy.
 *
 *  Off by default on a first run until the user turns it on; the choice and a
 *  volume are kept on this computer. A sound only plays after the first
 *  click/keypress (browsers block audio before a gesture). */

export type SoundKind =
  | "tap" | "nav" | "open" | "close" | "toggle"
  | "success" | "error" | "warn" | "celebrate" | "complete";

type Level = "off" | "soft" | "full";

let level: Level = (() => { const v = storageGet("uniomr.sound"); return v === "soft" || v === "full" || v === "off" ? v : "soft"; })();
let volume: number = (() => { const n = Number(storageGet("uniomr.sound.vol")); return n >= 0 && n <= 1 ? n : 0.6; })();
let ctx: AudioContext | null = null;
let armed = false;
let last = 0;

export function getSoundLevel(): Level { return level; }
export function getSoundVolume(): number { return volume; }
export function setSoundLevel(l: Level) { level = l; storageSet("uniomr.sound", l); if (l !== "off") { void ensure(); play("toggle"); } }
export function setSoundVolume(v: number) { volume = Math.max(0, Math.min(1, v)); storageSet("uniomr.sound.vol", String(volume)); }

/** The user's first gesture unlocks audio; call once early. */
export function armSound() {
  if (armed) return;
  armed = true;
  const go = () => { void ensure().then((ac) => { if (ac && ac.state === "suspended") void ac.resume().catch(() => {}); }); window.removeEventListener("pointerdown", go); window.removeEventListener("keydown", go); };
  window.addEventListener("pointerdown", go, { once: true });
  window.addEventListener("keydown", go, { once: true });
}

async function ensure(): Promise<AudioContext | null> {
  if (level === "off") return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") await ctx.resume();
    return ctx;
  } catch { return null; }
}

// A note: frequency (Hz), start offset (s), length (s), peak gain, waveform.
type Note = { f: number; t?: number; d?: number; g?: number; type?: OscillatorType };

// Each sound is a tiny chord/arpeggio. Frequencies are gentle musical
// intervals (a major third / fifth) so nothing sounds harsh.
const VOICES: Record<SoundKind, { master: number; notes: Note[] }> = {
  tap:      { master: 0.35, notes: [{ f: 420, d: 0.045, type: "sine" }] },
  nav:      { master: 0.5, notes: [{ f: 523.25, d: 0.09, type: "sine" }, { f: 784, t: 0.035, d: 0.1, g: 0.7, type: "sine" }] },
  open:     { master: 0.5, notes: [{ f: 440, d: 0.08 }, { f: 660, t: 0.04, d: 0.1, g: 0.7 }] },
  close:    { master: 0.5, notes: [{ f: 494, d: 0.08 }, { f: 330, t: 0.04, d: 0.1, g: 0.7 }] },
  toggle:   { master: 0.45, notes: [{ f: 660, d: 0.05, type: "triangle" }] },
  success:  { master: 0.6, notes: [{ f: 587.33, d: 0.11 }, { f: 880, t: 0.08, d: 0.14, g: 0.8 }] },
  warn:     { master: 0.55, notes: [{ f: 440, d: 0.12, type: "triangle" }, { f: 415, t: 0.1, d: 0.14, type: "triangle" }] },
  error:    { master: 0.6, notes: [{ f: 311, d: 0.14, type: "triangle" }, { f: 233, t: 0.09, d: 0.18, g: 0.9, type: "triangle" }] },
  complete: { master: 0.6, notes: [{ f: 523.25, d: 0.1 }, { f: 659.25, t: 0.08, d: 0.12 }, { f: 784, t: 0.16, d: 0.16, g: 0.9 }] },
  // A short rising flourish for a finished grading run.
  celebrate:{ master: 0.7, notes: [{ f: 523.25, d: 0.12 }, { f: 659.25, t: 0.1, d: 0.12 }, { f: 784, t: 0.2, d: 0.12 }, { f: 1046.5, t: 0.3, d: 0.2, g: 0.9 }] },
};

/** Play a sound. Silent when off, before the audio is unlocked, under lite
 *  settings never — sound is independent of motion. Rate-limited so a burst of
 *  events (e.g. a list re-rendering) can't stack into noise. */
export function play(kind: SoundKind) {
  if (level === "off") return;
  const now = performance.now();
  if (now - last < 30) return;
  last = now;
  void ensure().then((ac) => {
    if (!ac) return;
    const voice = VOICES[kind];
    const base = volume * voice.master * (level === "soft" ? 0.55 : 1) * 0.14; // keep it quiet
    const t0 = ac.currentTime;
    for (const n of voice.notes) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = n.type ?? "sine";
      osc.frequency.value = n.f;
      const start = t0 + (n.t ?? 0);
      const dur = n.d ?? 0.08;
      const peak = base * (n.g ?? 1);
      // A quick fade in and a smooth exponential fade out: no clicks.
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain).connect(ac.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
  });
}
