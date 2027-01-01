-- 1 on the batch begun because the person kept going once the visit was full: the rest of that visit has no limit.
ALTER TABLE practice_batches ADD COLUMN continued INTEGER NOT NULL DEFAULT 0;
