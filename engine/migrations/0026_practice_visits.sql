-- Which visit a batch of questions was written in, so a practice writes only so many in one without asking
-- (engine/docs/practice.md, "How questions are written"). Empty for one the person asked for after a try that failed.
ALTER TABLE practice_batches ADD COLUMN visit TEXT;
