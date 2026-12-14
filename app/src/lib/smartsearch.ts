/** Results search with a little syntax:
 *    >80  <50  >=60  <=40    score (percent)
 *    ناجح / pass   راسب / fail
 *    قسم:حاسبات  dept:cs      department contains
 *    درجة:جيد   grade:B       grade contains
 *  Everything else is plain text, searched by name / number as before. */
export type Filter =
  | { kind: "gt" | "ge" | "lt" | "le"; n: number; token: string }
  | { kind: "pass" | "fail"; token: string }
  | { kind: "dept" | "grade"; text: string; token: string };

const PASS = new Set(["ناجح", "ناجحين", "ناجحون", "pass", "passed"]);
const FAIL = new Set(["راسب", "راسبين", "راسبون", "fail", "failed"]);
const AR_DIGITS = /[٠-٩]/g;
const toLatin = (s: string) => s.replace(AR_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660));

export function parseSearch(q: string): { text: string; filters: Filter[] } {
  const filters: Filter[] = [];
  const rest: string[] = [];
  for (const token of q.trim().split(/\s+/).filter(Boolean)) {
    const tk = toLatin(token).toLowerCase();
    const m = /^(>=|<=|>|<|≥|≤)(\d+(?:\.\d+)?)%?$/.exec(tk);
    const kv = /^(قسم|dept|department|درجة|تقدير|grade)[:：](.+)$/.exec(token);
    if (m) {
      const op = m[1] === "≥" ? ">=" : m[1] === "≤" ? "<=" : m[1];
      filters.push({ kind: ({ ">": "gt", ">=": "ge", "<": "lt", "<=": "le" } as const)[op as ">"], n: Number(m[2]), token });
    } else if (PASS.has(tk)) filters.push({ kind: "pass", token });
    else if (FAIL.has(tk)) filters.push({ kind: "fail", token });
    else if (kv) filters.push({ kind: /^(قسم|dept|department)$/.test(kv[1]) ? "dept" : "grade", text: kv[2], token });
    else rest.push(token);
  }
  return { text: rest.join(" "), filters };
}

const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");

export function matches(r: { percentage: number; department: string | null; grade: string }, f: Filter, pass: number) {
  switch (f.kind) {
    case "gt": return r.percentage > f.n;
    case "ge": return r.percentage >= f.n;
    case "lt": return r.percentage < f.n;
    case "le": return r.percentage <= f.n;
    case "pass": return r.percentage >= pass;
    case "fail": return r.percentage < pass;
    case "dept": return norm(r.department ?? "").includes(norm(f.text));
    case "grade": return norm(r.grade ?? "").includes(norm(f.text));
  }
}

/** The search string without one understood token (closing its chip). */
export function dropToken(q: string, token: string) {
  const parts = q.trim().split(/\s+/);
  const i = parts.indexOf(token);
  if (i >= 0) parts.splice(i, 1);
  return parts.join(" ");
}
