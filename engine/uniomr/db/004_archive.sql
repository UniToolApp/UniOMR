-- v4: archive exams by academic year and term.
ALTER TABLE exams ADD COLUMN academic_year TEXT NOT NULL DEFAULT '';
ALTER TABLE exams ADD COLUMN term TEXT NOT NULL DEFAULT '';
CREATE INDEX ix_exams_year ON exams(academic_year, term)
