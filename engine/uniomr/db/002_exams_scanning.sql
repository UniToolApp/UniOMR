-- v2: grading options and scan bookkeeping.
ALTER TABLE exams ADD COLUMN pass_percentage REAL NOT NULL DEFAULT 50;
ALTER TABLE exams ADD COLUMN allow_negative_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scanned_papers ADD COLUMN flags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE scanned_papers ADD COLUMN reviewed_at TEXT;
ALTER TABLE scanned_papers ADD COLUMN original_name TEXT;
CREATE INDEX ix_papers_student ON scanned_papers(exam_id, student_id);
CREATE INDEX ix_papers_serial ON scanned_papers(exam_id, sheet_serial);
CREATE INDEX ix_students_name ON students(full_name)
