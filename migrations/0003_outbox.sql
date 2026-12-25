-- Emails wait here for a few seconds until the Gmail script picks them up.
CREATE TABLE outbox (
  idHash TEXT PRIMARY KEY,
  mail TEXT NOT NULL,
  expiresAt INTEGER NOT NULL
);
