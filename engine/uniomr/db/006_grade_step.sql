-- v6: grading is a separate step. Sheets are first read (answers, student
-- numbers) and checked, and scores are computed when the user presses "Grade".
ALTER TABLE exams ADD COLUMN graded_at TEXT
;
-- Whether sheets still marked for review were included when grading.
ALTER TABLE exams ADD COLUMN grade_review INTEGER NOT NULL DEFAULT 0
;
-- Exams that already have results were graded under the old behaviour.
UPDATE exams SET graded_at = COALESCE((SELECT MAX(computed_at) FROM results r WHERE r.exam_id = exams.id), graded_at)
 WHERE EXISTS (SELECT 1 FROM results r WHERE r.exam_id = exams.id)
;
