CREATE TABLE person (
  id         TEXT PRIMARY KEY,
  apple_id   TEXT NOT NULL UNIQUE,
  email      TEXT,
  news_on    TEXT,
  created_on TEXT NOT NULL
) STRICT;

CREATE TABLE phone (
  id         TEXT PRIMARY KEY,
  person_id  TEXT NOT NULL REFERENCES person ON DELETE CASCADE,
  link_key   TEXT NOT NULL,
  seal_key   TEXT NOT NULL,
  push_token TEXT,
  seen_on    TEXT NOT NULL
) STRICT;

CREATE TABLE letter (
  id         INTEGER PRIMARY KEY,
  phone_id   TEXT NOT NULL REFERENCES phone ON DELETE CASCADE,
  sealed     BLOB NOT NULL
) STRICT;

CREATE INDEX phone_person_id ON phone (person_id);
CREATE INDEX letter_phone_id ON letter (phone_id);
