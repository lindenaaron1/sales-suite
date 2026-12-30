-- The single people a note is shared with by its writer. Without `may_edit` they read it; with it they change its words.
CREATE TABLE crm_note_shares (
  note_id text COLLATE "C" NOT NULL,
  user_id text COLLATE "C" NOT NULL,
  may_edit boolean NOT NULL DEFAULT false,
  PRIMARY KEY (note_id, user_id)
);
CREATE INDEX crm_note_shares_user ON crm_note_shares (user_id);
