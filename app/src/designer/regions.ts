// Mirror of engine/uniomr/design/imported.py region_bubbles(): bubble centres
// for a region, used for the live preview while drawing/dragging.
import type { Region } from "@/lib/types";

export const SNAP_MIN_QUALITY = 0.6;

/** The engine's match to the printed bubbles, when present and good. */
export function activeSnap(r: Region) {
  return r.snap && r.snap.quality >= SNAP_MIN_QUALITY ? r.snap : null;
}

export function regionBubbles(r: Region): [number, number, number][] {
  const snap = activeSnap(r);
  if (snap) {
    const rad = r.radius || snap.radius;
    return snap.centers.map(([cx, cy]) => [cx, cy, rad] as [number, number, number]);
  }
  const out: [number, number, number][] = [];
  if (r.type === "answers") {
    const [rows, cols] = r.orientation === "rows" ? [r.count, r.options] : [r.options, r.count];
    const cw = r.w / cols, ch = r.h / rows;
    const rad = r.radius || 0.36 * Math.min(cw, ch);
    for (let i = 0; i < r.count; i++)
      for (let j = 0; j < r.options; j++) {
        const jj = r.option_order === "rtl" ? r.options - 1 - j : j;
        const [cx, cy] = r.orientation === "rows" ? [r.x + (jj + 0.5) * cw, r.y + (i + 0.5) * ch] : [r.x + (i + 0.5) * cw, r.y + (jj + 0.5) * ch];
        out.push([cx, cy, rad]);
      }
  } else {
    const cw = r.w / r.digits, ch = r.h / 10;
    const rad = r.radius || 0.36 * Math.min(cw, ch);
    for (let c = 0; c < r.digits; c++) {
      const cc = r.digit_order === "rtl" ? r.digits - 1 - c : c;
      for (let v = 0; v < 10; v++) {
        const row = r.value_order === "0-9" ? v : (v + 9) % 10;
        out.push([r.x + (cc + 0.5) * cw, r.y + (row + 0.5) * ch, rad]);
      }
    }
  }
  return out;
}

let n = 0;
export function newRegion(type: Region["type"], x: number, y: number, w: number, h: number, nextQuestion: number): Region {
  const id = `${type}_${Date.now().toString(36)}${n++}`;
  if (type === "answers")
    return { id, type, x, y, w, h, radius: 0, first_question: nextQuestion, count: 10, options: 4, orientation: "rows", option_order: "ltr", label_set: "latin" };
  return { id, type, x, y, w, h, radius: 0, kind: "student_id", digits: 8, value_order: "0-9", digit_order: "ltr" };
}
