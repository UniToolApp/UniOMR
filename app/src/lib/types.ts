// Mirrors engine/uniomr/design/model.py and compiler.py. Units: millimetres,
// origin at the page's top-left corner.

export type Language = "bilingual" | "ar" | "en";
export type BlockType = "info_field" | "answers" | "id_grid" | "qr" | "text" | "version_grid" | "stamp";
export type InfoKey =
  | "student_name" | "student_id" | "exam_code" | "department" | "stage"
  | "section" | "date" | "subject" | "signature" | "custom";

interface BlockBase { id: string; type: BlockType; x: number; y: number; locked?: boolean }
export interface InfoFieldBlock extends BlockBase { type: "info_field"; key: InfoKey; label: string; w: number; h: number }
export interface AnswersBlock extends BlockBase {
  type: "answers"; question_start: number; question_count: number; options: number;
  label_set: "latin" | "arabic" | "numeric" | "truefalse_ar" | "truefalse_en"; columns: number; bubble_d: number; bubble_gap: number; title: string;
  row_pitch: number; column_gap: number; number_w: number; label_style: "inside" | "header";
  direction: "auto" | "ltr" | "rtl";
}
export interface IdGridBlock extends BlockBase {
  type: "id_grid"; kind: "student_id" | "exam_code"; digits: number; bubble_d: number;
  col_pitch: number; row_pitch: number; write_boxes: boolean;
}
export interface QrBlock extends BlockBase { type: "qr"; size: number; show_serial: boolean }
export interface TextBlock extends BlockBase { type: "text"; w: number; h: number; text: string; font_size: number; show_marking_example: boolean }
export interface VersionGridBlock extends BlockBase { type: "version_grid"; versions: number; bubble_d: number; bubble_gap: number }
export interface StampBlock extends BlockBase { type: "stamp"; kind: "committee" | "department" | "custom"; label: string; w: number; h: number }
export type Block = InfoFieldBlock | AnswersBlock | IdGridBlock | QrBlock | TextBlock | VersionGridBlock | StampBlock;

export interface Design {
  version: number;
  language: Language;
  page: { size: "A4"; orientation: "portrait" | "landscape"; margin: number };
  header: {
    enabled: boolean; height: number; show_logo: boolean; logo_side: "start" | "end" | "both";
    show_university: boolean; show_university_alt: boolean; show_college: boolean;
    show_department: boolean; show_faculty: boolean; show_exam_header: boolean;
    exam_title: string; academic_year: string; exam_date: string; direction: "rtl" | "ltr";
    text_align: "center" | "start" | "end";
  };
  style: { frames: boolean; frame_width: "thin" | "normal" | "thick"; rounded: boolean; font_size: "small" | "normal" | "large"; bubble_size: "auto" | "small" | "medium" | "large";
    theme?: SheetTheme; color?: SheetColor };
  preset: "top" | "bottom" | "left" | "right";
  footer: { enabled: boolean; text: string; show_contact: boolean; show_layout_id: boolean };
  fiducials: { size: number; inset: number };
  blocks: Block[];
}

export interface Issue { level: "error" | "warning"; code: string; message: string; block: string | null; other?: string }

export interface LayoutRect { id: string; type: BlockType; x: number; y: number; w: number; h: number }
export interface Layout {
  layout_id: string;
  page: { width: number; height: number; size: string; orientation: string };
  question_count: number;
  max_options: number;
  blocks: LayoutRect[];
  fiducials: { size: number; markers: { id: string; cx: number; cy: number; kind: string }[] };
}

export interface Profile {
  university_name: string; university_name_alt: string; college_name: string;
  department_name: string; faculty_info: string; exam_header: string; contact_info: string;
  has_logo: boolean; logo_data_url?: string; updated_at?: string;
}

export interface TemplateSummary {
  id: number; name: string; description: string; created_at: string; updated_at: string;
  layout_id: string; question_count: number; max_options: number; orientation: string;
  error_count: number; printed: boolean; imported?: boolean;
}
export interface Template extends TemplateSummary { design: Design | ImportedDesign }

export interface DashboardStats {
  templates: number; layouts: number; sheets_printed: number; exams: number; students: number;
  scanned_papers: number; average_percentage: number | null; profile_complete: boolean;
  recent_templates: { id: number; name: string; updated_at: string }[];
  recent_exams: { id: number; name: string; exam_date: string | null; status: string; created_at: string }[];
  recent_scans: { id: number; exam_id: number; exam_name: string; status: string; original_name: string | null; at: string; full_name: string | null; student_number: string | null }[];
  review_queue: { id: number; name: string; review: number; failed: number }[];
}

export interface ExportResult {
  path: string; layout_path: string; layout_id: string; pages: number; serial_start: number;
  serial_end: number; bytes: number; file_name: string; pdf_base64?: string;
}

export interface SelfTestResult {
  layout_id: string; passed: boolean;
  scenarios: { scenario: string; ok: boolean; questions?: number; silent_errors?: number; needs_review?: number;
    student_id_ok?: boolean | null; qr_ok?: boolean | null; error?: string }[];
}

export interface SystemInfo { engine_version: string; schema_version: number; data_dir: string; database: string; offline: boolean; question_count_presets: number[] }
export interface BackupFile { path: string; name: string; bytes: number; created: string }
export interface LogEntry { id: number; ts: string; level: string; source: string; message: string }

// ------------------------------------------------------------ phases 4-8
export interface Student { id: number; student_number: string; full_name: string; department: string; stage: string; section: string }
export interface StudentFacets { departments: string[]; stages: string[]; sections: string[]; total: number }
export interface ImportSummary {
  rows: number; new: number; updated: number; skipped: number; invalid: number; committed?: boolean;
  problems: { row: number; student_number: string; errors: Record<string, string> }[];
  columns: Record<string, string>; sample: Record<string, string>[];
}
export interface GradeBand { min: number; grade: string }
export interface Exam {
  graded_at?: string | null; grade_review?: number;
  id: number; name: string; description: string; exam_code: string; exam_date: string | null;
  template_id: number | null; template_name: string | null; layout_id: string | null; question_count: number;
  marks_per_question: number; negative_marking: number; unanswered_policy: "zero" | "negative";
  multi_mark_policy: "wrong" | "zero"; grading_scale: GradeBand[]; pass_percentage: number;
  allow_negative_total: number; status: string; created_at: string; updated_at: string;
  keyed_questions: number; enrolled: number; papers: number; review: number; failed: number; graded: number;
  average_percentage: number | null;
  versions: number; bonus_marks: number; version_letters: string[]; sheet_versions: string[]; academic_year: string; term: string; folder_id: number | null; key_by: "version" | "stage" | "shift"; keyed_by_version: Record<string, number>; corrections: number;
}
export type KeyPolicy = "normal" | "everyone" | "dropped";
export interface KeyQuestion { question: number; options: number; labels: string[]; correct: string; marks: number | null; policy: KeyPolicy }
export interface KeyData { exam_id: number; version: string; versions: string[]; questions: KeyQuestion[] }
export interface PaperRow {
  id: number; file_name: string; page_index: number; status: "pending" | "processed" | "needs_review" | "failed" | "approved";
  sheet_serial: number | null; student_number_read: string | null; student_id: number | null; alignment_error_mm: number | null;
  error_message: string | null; flags: string[]; full_name: string | null; student_number: string | null;
  score: number | null; percentage: number | null; grade: string | null; unresolved: number;
  exam_version?: string | null; version_read?: string | null; version_letters?: string[]; key_by?: "version" | "stage" | "shift";
  suggestion_name?: string | null; suggestion_number?: string | null; duplicate_of?: number | null;
}
export interface RecognizedAnswer {
  paper_id: number; question_no: number; detected: string; ratios: number[]; confidence: number;
  flag: "ok" | "blank" | "multiple" | "ambiguous"; final_answer: string | null; corrected: number; key: string;
}
export interface PaperDetail {
  paper: PaperRow & { exam_id: number; diagnostics: Record<string, unknown> | null; reviewed_at: string | null };
  answers: RecognizedAnswer[];
  result: ResultRow | null;
  image?: string | null; aligned?: boolean; page_mm?: [number, number];
  bubbles?: Record<string, [number, number, number][]>;
  id_bubbles?: { kind: string; columns: [number, number, number][][] }[];
}
export interface ResultRow {
  paper_id: number; exam_id: number; student_id: number | null; correct: number; incorrect: number; unanswered: number;
  score: number; max_score: number; percentage: number; grade: string; rank: number; student_number: string | null;
  student_number_read: string | null; full_name: string | null; department: string | null; stage: string | null;
  section: string | null; sheet_serial: number | null; status: string; raw_percentage?: number | null;
}
export interface ResultSummary {
  graded: number; papers: { total: number; review: number; failed: number; pending: number }; enrolled: number; absent: number;
  max_score: number | null; mean: number | null; median: number | null; stdev: number | null; highest: number | null;
  lowest: number | null; pass_rate: number | null; pass_percentage: number;
  grade_distribution: { grade: string; count: number }[]; histogram: { from: number; to: number; count: number }[];
  box?: { min: number; q1: number; median: number; q3: number; max: number } | null;
  curve?: Curve | null; raw_mean?: number | null; reliability?: Reliability | null;
}
export type Curve =
  | { kind: "add"; value: number } | { kind: "top"; target: number } | { kind: "sqrt" } | { kind: "pass_floor"; within: number };
export interface CurveStats { mean: number | null; median: number | null; pass_rate: number | null; passed: number; highest: number | null; lowest: number | null; histogram: number[] }
export interface CurvePreview {
  curve: Curve | null; current: Curve | null; pass_percentage: number; newly_passing: number; changed: number;
  before: CurveStats; after: CurveStats;
  students: { paper_id: number; name: string | null; number: string | null; before: number; after: number; grade_before: string; grade_after: string; now_passes: boolean }[];
}
export interface KeySuspect {
  question: number; version: string; key: string; p: number | null; discrimination: number | null;
  letter: string; upper_pct: number; key_upper_pct: number; upper_n: number;
}
export interface QuestionStat {
  question: number; key: string; responses: number; policy?: "normal" | "everyone" | "dropped"; p: number | null; discrimination: number | null;
  difficulty: "very_hard" | "hard" | "moderate" | "easy" | null;
  options: { letter: string; count: number; pct: number; is_key: boolean; upper?: number; lower?: number; distractor?: "dead" | "misleading" | "working" | null }[];
  blank_pct: number; multiple_pct: number; incorrect_pct: number | null; most_common_wrong: { letter: string; pct: number } | null;
  key_suspect?: { letter: string; upper_pct: number; key_upper_pct: number; upper_n: number } | null;
}
export interface StudentResult {
  paper: PaperRow & { full_name: string | null; department: string | null };
  result: ResultRow | null; exam: { id: number; name: string };
  answers: { question: number; answer: string | null; key: string; outcome: string | null; points: number; corrected: boolean }[];
}
export interface OmrParams {
  filled_threshold: number; empty_threshold: number; pixel_dark_level: number; dominance_margin: number;
  review_confidence: number; max_alignment_error_mm: number; unclear_policy: "ask" | "wrong";
}
export interface Calibration {
  marked: { count: number; p1: number; median: number }; empty: { count: number; p99: number; median: number };
  separation: number; current: { empty_threshold: number; filled_threshold: number };
  suggestion: { empty_threshold: number; filled_threshold: number } | null;
  histogram: { bins: number[]; marked: number[]; empty: number[] };
}
export interface FileOut { path: string; file_name: string; bytes: number; data_base64?: string }

export type CellKind = "ok" | "blank" | "multiple" | "unclear" | "edited" | "none";
export interface GridCell { v: string | null; k: CellKind; c?: string; u?: number }
export interface GridRow {
  id: number; status: PaperRow["status"]; flags: string[]; file_name: string; page_index: number;
  student_number_read: string | null; student_id: number | null; full_name: string | null; student_number: string | null;
  score: number | null; percentage: number | null; grade: string | null; error_message: string | null; sheet_serial: number | null;
  id_problem: string | null; cells: GridCell[]; exam_version: string | null;
}
export interface AnswerGridData { exam_id: number; questions: { q: number; options: number; key: string }[]; rows: GridRow[]; versions: string[]; key_by?: "version" | "stage" | "shift"; keys: Record<string, Record<string, string>> }
export interface KeyRead { answers: { question: number; answer: string | null; flag: string; options: number; candidate?: string }[]; version: string | null; unresolved: number; blank: number; multiple: number; file_name: string }

// ------------------------------------------------------------ imported (existing) sheets
export interface AnswerRegion {
  id: string; type: "answers"; x: number; y: number; w: number; h: number; radius: number;
  first_question: number; count: number; options: number; orientation: "rows" | "columns";
  option_order: "ltr" | "rtl"; label_set: "latin" | "arabic" | "numeric";
}
export interface IdRegion {
  id: string; type: "id_grid"; x: number; y: number; w: number; h: number; radius: number;
  kind: "student_id" | "exam_code"; digits: number; value_order: "0-9" | "1-0"; digit_order: "ltr" | "rtl";
}
/** Bubble positions matched to the printed sheet by the engine (designer.snap). */
export interface RegionSnap { key: string; centers: [number, number][]; radius: number; quality: number; moved_mm: number; method?: string }
export type Region = (AnswerRegion | IdRegion) & { snap?: RegionSnap | null };
export interface ImportedDesign {
  kind: "imported"; version: number; image: string; image_sha: string; img_w: number; img_h: number;
  page_w: number; page_h: number; regions: Region[];
}

export interface SimilarityPerson { paper_id: number; name: string | null; number: string | null; score: number; percentage: number; serial: number | null }
export interface SimilarityPair {
  version: string; level: "high" | "check"; a: SimilarityPerson; b: SimilarityPerson;
  identical_wrong: number; both_wrong: number; differences: number; expected: number; z: number; harpp_hogan: number;
  questions: number[]; answers_a: string; answers_b: string; key: string; qs: number[];
}
export interface SimilarityResult { exam_id: number; papers: number; pairs_compared: number; flagged: number; high: number; pairs: SimilarityPair[] }
export interface GroupsResult { exam_id: number; by: string; grades: string[]; groups: { group: string; count: number; mean: number; median: number; stdev: number | null; highest: number; lowest: number; pass_rate: number; grades: Record<string, number> }[] }
export interface ExamFolder { id: number; name: string; parent_id: number | null; exams: number; active: number }
export interface RemarkComparison {
  file_name: string;
  detected: { header_row: number; header: string[]; questions: Record<string, number>; id_col: number | null; name_col: number | null; score_col: number | null };
  students_remark: number; students_uniomr: number; matched: number; only_remark: string[]; only_uniomr: string[];
  answers_compared: number; answers_agree: number; answer_agreement: number | null; students_identical: number;
  score_compared: number; score_identical: number; score_agreement: number | null; mean_abs_score_diff: number | null;
  students: { student_number: string; name: string | null; paper_id: number; uniomr_score: number; remark_score: number | null; score_diff: number | null;
    differences: { question: number; uniomr: string; remark: string; reviewed: boolean }[] }[];
}

export interface IdSuggestion { student_id: number; full_name: string; student_number: string; reason: "one_digit" | "unreadable_digits" }
export interface Learned {
  samples: number; needed: number; active: boolean; filled_threshold: number | null; empty_threshold: number | null;
  base: { filled_threshold: number; empty_threshold: number }; dismissed: boolean; to_reread: number;
}
export interface MobileStatus {
  active: boolean; expired?: boolean; exam_id?: number; exam_name?: string; url?: string; urls?: string[]; qr_svg?: string; port?: number;
  received?: { at: number; name: string; paper_ids: number[]; duplicate: boolean; thumb: string | null }[]; count?: number; phone_online?: boolean;
}
export interface Reliability { kr20: number; items: number; students: number; level: "excellent" | "good" | "fair" | "poor" }

export type SheetTheme = "classic" | "modern" | "elegant" | "minimal" | "bold";
export type SheetColor = "ink" | "navy" | "green" | "maroon" | "purple" | "teal" | "gold";
/** Same colours as the engine's SHEET_COLORS (for the swatches). */
export const SHEET_COLORS: Record<SheetColor, string> = {
  ink: "#1f1f24", navy: "#1c3a75", green: "#12613d", maroon: "#801c26", purple: "#542e85", teal: "#08666b", gold: "#8c6614",
};
