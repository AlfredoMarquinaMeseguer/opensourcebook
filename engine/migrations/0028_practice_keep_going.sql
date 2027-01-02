-- When the person kept going after learning every concept (engine/docs/practice.md, "The end"). It holds until another
-- concept becomes learned after it. Empty: they have not.
ALTER TABLE practices ADD COLUMN kept_going_at TEXT;
