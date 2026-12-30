-- When the person of a session last typed a code in it: at the sign-in, or for something that asked for one again. What an open
-- session alone must not do is measured against this time, and not against a code that the person typed at another computer.
ALTER TABLE team_sessions ADD COLUMN proven_at timestamptz;
