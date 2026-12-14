-- v7: score curve (adjustment) per exam, and the score before the curve.
ALTER TABLE exams ADD COLUMN curve_json TEXT
;
ALTER TABLE results ADD COLUMN raw_percentage REAL
;
UPDATE results SET raw_percentage = percentage WHERE raw_percentage IS NULL
;
