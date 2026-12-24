-- Password resets, invites sent by email, and daily counters that keep email use inside the free plan.
CREATE TABLE password_resets (
  tokenHash TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX password_resets_user ON password_resets(userId);

ALTER TABLE invites ADD COLUMN email TEXT;

CREATE TABLE emails_sent (
  day TEXT NOT NULL,
  who TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, who)
);
