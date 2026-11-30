// Mirrors engine/uniomr/design/model.py and compiler.py. Units: millimetres,
// origin at the page's top-left corner.

export type Language = "bilingual" | "ar" | "en";
export type BlockType = "info_field" | "answers" | "id_grid" | "qr" | "text";
export type InfoKey =
  | "student_name" | "student_id" | "exam_code" | "department" | "stage"
  | "section" | "date" | "subject" | "signature" | "custom";

interface BlockBase { id: string; type: BlockType; x: number; y: number }
export interface InfoFieldBlock extends BlockBase { type: "info_field"; key: InfoKey; label: string; w: number; h: number }
export interface AnswersBlock extends BlockBase {
  type: "answers"; question_start: number; question_count: number; options: number;
  label_set: "latin" | "arabic" | "numeric"; columns: number; bubble_d: number; bubble_gap: number;
  row_pitch: number; column_gap: number; number_w: number; label_style: "inside" | "header";
  direction: "auto" | "ltr" | "rtl";
}
export interface IdGridBlock extends BlockBase {
  type: "id_grid"; kind: "student_id" | "exam_code"; digits: number; bubble_d: number;
  col_pitch: number; row_pitch: number; write_boxes: boolean;
}
export interface QrBlock extends BlockBase { type: "qr"; size: number; show_serial: boolean }
export interface TextBlock extends BlockBase { type: "text"; w: number; h: number; text: string; font_size: number; show_marking_example: boolean }
export type Block = InfoFieldBlock | AnswersBlock | IdGridBlock | QrBlock | TextBlock;

export interface Design {
  version: number;
  language: Language;
  page: { size: "A4"; orientation: "portrait" | "landscape"; margin: number };
  header: {
    enabled: boolean; height: number; show_logo: boolean; logo_side: "start" | "end" | "both";
    show_university: boolean; show_university_alt: boolean; show_college: boolean;
    show_department: boolean; show_faculty: boolean; show_exam_header: boolean;
    exam_title: string; academic_year: string; exam_date: string; direction: "rtl" | "ltr";
  };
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
  error_count: number; printed: boolean;
}
export interface Template extends TemplateSummary { design: Design }

export interface DashboardStats {
  templates: number; layouts: number; sheets_printed: number; exams: number; students: number;
  scanned_papers: number; average_percentage: number | null; profile_complete: boolean;
  recent_templates: { id: number; name: string; updated_at: string }[];
  recent_exams: { id: number; name: string; exam_date: string | null; status: string; created_at: string }[];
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
