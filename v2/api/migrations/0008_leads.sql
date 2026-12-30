-- Leads: people / brands / agencies who messaged us (Instagram DMs), found by the daily inbox job.
-- A lead needs a reply when their last message is newer than our last reply and newer than "followed up".
CREATE TABLE leads (
  id              INTEGER PRIMARY KEY,
  platform        TEXT NOT NULL DEFAULT 'instagram',
  thread_key      TEXT NOT NULL UNIQUE,         -- Instagram thread id (or @handle when unknown)
  handle          TEXT,                         -- @their_account
  name            TEXT NOT NULL,
  folder          TEXT,                         -- primary / general / requests / hidden
  kind            TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('paid','barter','collab','ugc','pr','shoutout','campaign','rate_ask','other')),
  priority        INTEGER NOT NULL DEFAULT 2,   -- 1 low … 5 reply now
  summary         TEXT,                         -- what they want, in one or two lines
  last_their_at   TEXT,                         -- their latest message (ISO)
  last_their_text TEXT,
  last_our_at     TEXT,                         -- our latest reply (ISO)
  followed_up_at  TEXT,                         -- when you marked it followed up
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','followed_up','dismissed')),
  brand_id        INTEGER REFERENCES brands(id) ON DELETE SET NULL,
  agency_id       INTEGER REFERENCES agencies(id) ON DELETE SET NULL,
  deal_id         INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX leads_status ON leads(status, priority);
