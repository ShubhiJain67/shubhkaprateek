-- Invoices. A draft can be edited freely; "issue" gives it the next number in the financial year's series, freezes it
-- (with a copy of your business details) and makes its private link. An issued invoice is never edited — cancel it and issue a new one.
-- Paid / part paid / overdue are worked out from the deal's fee earnings, never stored.

CREATE TABLE invoices (
  id            INTEGER PRIMARY KEY,
  deal_id       INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  number        TEXT UNIQUE,                 -- SKP/26-27/001 — set when issued
  fy            TEXT,                        -- '26-27'
  seq           INTEGER,                     -- position in that year's series
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','cancelled')),
  bill_to_type  TEXT NOT NULL DEFAULT 'brand' CHECK (bill_to_type IN ('brand','agency','other')),
  brand_id      INTEGER REFERENCES brands(id) ON DELETE SET NULL,
  agency_id     INTEGER REFERENCES agencies(id) ON DELETE SET NULL,
  bill_to_name  TEXT NOT NULL,
  bill_to_attn  TEXT,                        -- the person (POC)
  bill_to_address TEXT, bill_to_gstin TEXT, bill_to_email TEXT,
  issue_date    TEXT NOT NULL,               -- YYYY-MM-DD
  due_date      TEXT,
  tds_pct       REAL,                        -- if the brand deducts TDS (e.g. 10); NULL = none
  notes         TEXT,                        -- shown on the invoice
  issuer        TEXT,                        -- JSON copy of your business details, taken when issued
  token         TEXT UNIQUE,                 -- private link, set when issued
  issued_at     TEXT, cancelled_at TEXT, cancel_reason TEXT,
  replaces_id   INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (fy, seq)
);
CREATE INDEX invoices_deal ON invoices(deal_id);

CREATE TABLE invoice_lines (
  id          INTEGER PRIMARY KEY,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL,
  qty         REAL NOT NULL DEFAULT 1,
  rate        INTEGER NOT NULL DEFAULT 0     -- ₹ per unit
);
CREATE INDEX invoice_lines_invoice ON invoice_lines(invoice_id);

-- POCs: the Instagram account they messaged us from
ALTER TABLE pocs ADD COLUMN instagram TEXT;
