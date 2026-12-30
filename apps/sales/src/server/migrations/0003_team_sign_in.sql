-- More that the sign-in of a team keeps.

-- A session that began with a recovery code. Its person may set up a new authenticator with their password alone, once and soon after.
ALTER TABLE team_sessions ADD COLUMN by_recovery boolean NOT NULL DEFAULT false;

-- The person a count belongs to, where it is one of the team's: a reset forgets every wait of theirs. A count for a typed name has none.
ALTER TABLE team_tries ADD COLUMN user_id text;
CREATE INDEX team_tries_user ON team_tries (user_id);
