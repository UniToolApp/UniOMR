-- UniOMR schema v1. Full relational model for all phases.
-- Conventions: INTEGER PRIMARY KEY ids, ISO-8601 UTC timestamps (TEXT),
-- JSON payloads stored as TEXT and validated by the engine before writing.

CREATE TABLE university_profile (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),   -- single row
    university_name     TEXT NOT NULL DEFAULT '',
    university_name_alt TEXT NOT NULL DEFAULT '',             -- second language
    college_name        TEXT NOT NULL DEFAULT '',
    department_name     TEXT NOT NULL DEFAULT '',
    faculty_info        TEXT NOT NULL DEFAULT '',
    exam_header         TEXT NOT NULL DEFAULT '',             -- official header line
    contact_info        TEXT NOT NULL DEFAULT '',
    logo_file           TEXT,                                 -- file name inside data/assets
    updated_at          TEXT NOT NULL
);

CREATE TABLE templates (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    design_json TEXT NOT NULL,                 -- editable design document
    archived    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_templates_name ON templates(name) WHERE archived = 0;

-- Immutable compiled layouts. Every printed sheet references exactly one row,
-- identified by layout_id (content hash) which is also encoded in the QR code.
CREATE TABLE sheet_layouts (
    id          INTEGER PRIMARY KEY,
    layout_id   TEXT NOT NULL UNIQUE,          -- 12-hex content hash
    template_id INTEGER REFERENCES templates(id) ON DELETE SET NULL,
    layout_json TEXT NOT NULL,
    design_json TEXT NOT NULL,                 -- design snapshot used to compile it
    profile_json TEXT NOT NULL,                -- branding snapshot printed on it
    created_at  TEXT NOT NULL
);

CREATE TABLE print_runs (
    id            INTEGER PRIMARY KEY,
    layout_ref    INTEGER NOT NULL REFERENCES sheet_layouts(id),
    exam_id       INTEGER REFERENCES exams(id) ON DELETE SET NULL,
    copies        INTEGER NOT NULL,
    serial_start  INTEGER NOT NULL,            -- per-sheet serials are unique per layout
    serial_end    INTEGER NOT NULL,
    file_path     TEXT,
    created_at    TEXT NOT NULL
);

CREATE TABLE students (
    id             INTEGER PRIMARY KEY,
    student_number TEXT NOT NULL UNIQUE,       -- matches the bubbled ID
    full_name      TEXT NOT NULL,
    department     TEXT NOT NULL DEFAULT '',
    stage          TEXT NOT NULL DEFAULT '',
    section        TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

CREATE TABLE exams (
    id                 INTEGER PRIMARY KEY,
    name               TEXT NOT NULL,
    description        TEXT NOT NULL DEFAULT '',
    exam_code          TEXT NOT NULL DEFAULT '',
    exam_date          TEXT,
    template_id        INTEGER REFERENCES templates(id) ON DELETE SET NULL,
    layout_ref         INTEGER REFERENCES sheet_layouts(id),
    question_count     INTEGER NOT NULL CHECK (question_count BETWEEN 1 AND 500),
    marks_per_question REAL NOT NULL DEFAULT 1,
    negative_marking   REAL NOT NULL DEFAULT 0,       -- marks deducted per wrong answer
    unanswered_policy  TEXT NOT NULL DEFAULT 'zero'   -- zero | negative
                       CHECK (unanswered_policy IN ('zero','negative')),
    multi_mark_policy  TEXT NOT NULL DEFAULT 'wrong'  -- wrong | zero
                       CHECK (multi_mark_policy IN ('wrong','zero')),
    grading_scale_json TEXT NOT NULL DEFAULT '[]',
    status             TEXT NOT NULL DEFAULT 'draft',
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);

CREATE TABLE exam_students (
    exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    PRIMARY KEY (exam_id, student_id)
);

CREATE TABLE answer_keys (
    exam_id         INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    question_no     INTEGER NOT NULL,
    correct_options TEXT NOT NULL,            -- e.g. 'B' or 'AC' (any accepted)
    marks           REAL,                     -- NULL = exam default
    PRIMARY KEY (exam_id, question_no)
);

CREATE TABLE scan_batches (
    id         INTEGER PRIMARY KEY,
    exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL
);

CREATE TABLE scanned_papers (
    id               INTEGER PRIMARY KEY,
    batch_id         INTEGER REFERENCES scan_batches(id) ON DELETE CASCADE,
    exam_id          INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    source_file      TEXT NOT NULL,
    page_index       INTEGER NOT NULL DEFAULT 0,
    image_sha256     TEXT NOT NULL,           -- duplicate image detection
    layout_ref       INTEGER REFERENCES sheet_layouts(id),
    sheet_serial     INTEGER,                 -- from QR, duplicate paper detection
    student_number_read TEXT,
    student_id       INTEGER REFERENCES students(id),
    status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','processed','needs_review','failed','approved')),
    alignment_error_mm REAL,
    error_message    TEXT,
    diagnostics_json TEXT,
    processed_at     TEXT,
    created_at       TEXT NOT NULL,
    UNIQUE (exam_id, image_sha256, page_index)
);

CREATE TABLE recognized_answers (
    paper_id          INTEGER NOT NULL REFERENCES scanned_papers(id) ON DELETE CASCADE,
    question_no       INTEGER NOT NULL,
    detected          TEXT NOT NULL DEFAULT '',   -- marked labels, '' = blank
    fill_ratios_json  TEXT NOT NULL,
    confidence        REAL NOT NULL,
    flag              TEXT NOT NULL DEFAULT 'ok'
                      CHECK (flag IN ('ok','blank','multiple','ambiguous')),
    final_answer      TEXT,                       -- after operator review
    corrected         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (paper_id, question_no)
);

CREATE TABLE results (
    paper_id    INTEGER PRIMARY KEY REFERENCES scanned_papers(id) ON DELETE CASCADE,
    exam_id     INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    student_id  INTEGER REFERENCES students(id),
    correct     INTEGER NOT NULL,
    incorrect   INTEGER NOT NULL,
    unanswered  INTEGER NOT NULL,
    score       REAL NOT NULL,
    max_score   REAL NOT NULL,
    percentage  REAL NOT NULL,
    grade       TEXT NOT NULL DEFAULT '',
    computed_at TEXT NOT NULL
);

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE event_log (
    id      INTEGER PRIMARY KEY,
    ts      TEXT NOT NULL,
    level   TEXT NOT NULL,
    source  TEXT NOT NULL,
    message TEXT NOT NULL,
    context_json TEXT
);

CREATE INDEX ix_papers_exam ON scanned_papers(exam_id, status);
CREATE INDEX ix_results_exam ON results(exam_id);
