-- v3: question-paper versions (forms A-D), per-question corrections and bonus marks.
ALTER TABLE exams ADD COLUMN versions INTEGER NOT NULL DEFAULT 1;
ALTER TABLE exams ADD COLUMN bonus_marks REAL NOT NULL DEFAULT 0;
ALTER TABLE scanned_papers ADD COLUMN exam_version TEXT;
ALTER TABLE scanned_papers ADD COLUMN version_read TEXT;
ALTER TABLE results ADD COLUMN exam_version TEXT;
CREATE TABLE answer_keys_v3 (
    exam_id         INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    version         TEXT NOT NULL DEFAULT 'A',
    question_no     INTEGER NOT NULL,
    correct_options TEXT NOT NULL,            -- e.g. 'B' or 'AC' (any accepted)
    marks           REAL,                     -- NULL = exam default
    -- normal | everyone (faulty question: full marks for every student) |
    -- dropped (cancelled: removed from the score and the maximum)
    policy          TEXT NOT NULL DEFAULT 'normal' CHECK (policy IN ('normal','everyone','dropped')),
    PRIMARY KEY (exam_id, version, question_no)
);
INSERT INTO answer_keys_v3(exam_id, version, question_no, correct_options, marks)
    SELECT exam_id, 'A', question_no, correct_options, marks FROM answer_keys;
DROP TABLE answer_keys;
ALTER TABLE answer_keys_v3 RENAME TO answer_keys
