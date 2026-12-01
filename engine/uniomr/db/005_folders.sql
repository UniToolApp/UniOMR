-- v5: folders to organise examinations (e.g. "Midterm exams").
CREATE TABLE exam_folders (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    parent_id  INTEGER REFERENCES exam_folders(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
ALTER TABLE exams ADD COLUMN folder_id INTEGER REFERENCES exam_folders(id) ON DELETE SET NULL
;
-- Answer-key groups: by the sheet's version bubbles, by the student's stage,
-- or by shift (morning / evening, chosen when scans are imported).
ALTER TABLE exams ADD COLUMN key_by TEXT NOT NULL DEFAULT 'version'
