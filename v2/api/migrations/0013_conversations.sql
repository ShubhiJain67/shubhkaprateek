-- Conversations: every lead's chat recorded as steps of intent ("asked rates", "sent rates ₹15k", "agreed"), not raw messages.
-- Status is worked out from the steps: reply needed (they wrote last) / follow-up due (we wrote last, no answer for 3 or 7 days) / waiting.
CREATE TABLE lead_steps (
  id           INTEGER PRIMARY KEY,
  lead_id      INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  at           TEXT NOT NULL,                      -- when it was said (ISO)
  side         TEXT NOT NULL CHECK (side IN ('them','us','note')),
  intent       TEXT NOT NULL CHECK (intent IN ('enquiry','brief','rates_asked','rates_sent','counter','agreed','details','product_shipped','content_sent',
                 'feedback','payment','follow_up','declined','other')),
  summary      TEXT NOT NULL,                      -- what was said, in plain words
  fee          INTEGER,                            -- ₹ mentioned in this step
  deliverables TEXT,                               -- JSON [{kind, qty}]
  deadline     TEXT,                               -- date mentioned (YYYY-MM-DD)
  product      INTEGER,                            -- 1 = a product is part of it (barter / sending a product)
  channel      TEXT NOT NULL DEFAULT 'instagram' CHECK (channel IN ('instagram','whatsapp','email','call','other')),
  preview      INTEGER NOT NULL DEFAULT 0,         -- 1 = only seen in the inbox preview (chat unread); replaced once the chat is read
  hidden       INTEGER NOT NULL DEFAULT 0,         -- 1 = superseded by the full read of the chat (never deleted)
  created_by   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX lead_steps_lead ON lead_steps(lead_id, at);
-- converted (approved → brand / deal), declined, not_relevant; NULL = still a lead
ALTER TABLE leads ADD COLUMN outcome TEXT;
ALTER TABLE leads ADD COLUMN outcome_at TEXT;
UPDATE leads SET outcome = 'not_relevant' WHERE status = 'dismissed';
UPDATE leads SET outcome = 'converted' WHERE approved_at IS NOT NULL AND outcome IS NULL;
-- what the inbox job did on each run, shown on the dashboard
CREATE TABLE job_runs (
  id          INTEGER PRIMARY KEY,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  summary     TEXT,                                -- one line: "3 updates · 1 new lead"
  details     TEXT,                                -- JSON [{lead_id, name, action, steps}]
  notes       TEXT,                                -- what it couldn't read
  created_by  TEXT,
  created_at  TEXT NOT NULL
);
