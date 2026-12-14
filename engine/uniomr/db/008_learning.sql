-- v8: rescan detection (bubble darkness signature), per-exam learned
-- thresholds and the review decisions they are learned from.
ALTER TABLE scanned_papers ADD COLUMN signature_json TEXT
;
ALTER TABLE exams ADD COLUMN learned_json TEXT
;
CREATE TABLE IF NOT EXISTS omr_feedback (
  id INTEGER PRIMARY KEY,
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  paper_id INTEGER NOT NULL REFERENCES scanned_papers(id) ON DELETE CASCADE,
  question_no INTEGER NOT NULL,
  ratios_json TEXT NOT NULL,
  chosen TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (paper_id, question_no)
)
;
