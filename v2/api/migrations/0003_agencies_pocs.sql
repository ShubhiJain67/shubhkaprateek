-- Agencies + POCs (people we talk to).
--   A brand has POCs; an agency has POCs. A deal has at most one agency and any number of POCs (its brand's or its agency's).
--   Agency deals: who pays us varies per deal (paid_by); the agency's cut is stored only when they tell us (agency_cut, NULL = not told).

CREATE TABLE agencies (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  website     TEXT,
  instagram   TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE pocs (
  id          INTEGER PRIMARY KEY,
  brand_id    INTEGER REFERENCES brands(id) ON DELETE CASCADE,
  agency_id   INTEGER REFERENCES agencies(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  role        TEXT, phone TEXT, email TEXT, notes TEXT,
  created_at  TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((brand_id IS NULL) <> (agency_id IS NULL))          -- belongs to exactly one brand or one agency
);
CREATE INDEX pocs_brand ON pocs(brand_id);
CREATE INDEX pocs_agency ON pocs(agency_id);

CREATE TABLE deal_pocs (
  deal_id  INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  poc_id   INTEGER NOT NULL REFERENCES pocs(id) ON DELETE CASCADE,
  PRIMARY KEY (deal_id, poc_id)
);
CREATE INDEX deal_pocs_poc ON deal_pocs(poc_id);

ALTER TABLE deals ADD COLUMN agency_id INTEGER REFERENCES agencies(id) ON DELETE SET NULL;
ALTER TABLE deals ADD COLUMN paid_by TEXT NOT NULL DEFAULT 'brand' CHECK (paid_by IN ('brand','agency'));
ALTER TABLE deals ADD COLUMN agency_cut INTEGER;              -- ₹ the agency keeps, if they told us
ALTER TABLE earnings ADD COLUMN agency_id INTEGER REFERENCES agencies(id) ON DELETE SET NULL;   -- set when the agency pays us
CREATE INDEX deals_agency ON deals(agency_id);

-- the old per-deal contacts become their brand's POCs (one per brand + name + phone), linked to the same deals
INSERT INTO pocs (brand_id, name, role, phone, email, created_at, updated_at)
  SELECT d.brand_id, COALESCE(NULLIF(TRIM(c.name), ''), NULLIF(TRIM(c.phone), ''), NULLIF(TRIM(c.email), ''), 'Contact'),
         MAX(NULLIF(TRIM(c.role), '')), NULLIF(TRIM(c.phone), ''), MAX(NULLIF(TRIM(c.email), '')), MIN(d.created_at), MIN(d.created_at)
  FROM deal_contacts c JOIN deals d ON d.id = c.deal_id
  WHERE COALESCE(TRIM(c.name), '') <> '' OR COALESCE(TRIM(c.phone), '') <> '' OR COALESCE(TRIM(c.email), '') <> ''
  GROUP BY d.brand_id, lower(COALESCE(NULLIF(TRIM(c.name), ''), NULLIF(TRIM(c.phone), ''), NULLIF(TRIM(c.email), ''), 'Contact')), COALESCE(NULLIF(TRIM(c.phone), ''), '');
INSERT OR IGNORE INTO deal_pocs (deal_id, poc_id)
  SELECT c.deal_id, p.id FROM deal_contacts c JOIN deals d ON d.id = c.deal_id
  JOIN pocs p ON p.brand_id = d.brand_id
   AND lower(p.name) = lower(COALESCE(NULLIF(TRIM(c.name), ''), NULLIF(TRIM(c.phone), ''), NULLIF(TRIM(c.email), ''), 'Contact'))
   AND COALESCE(p.phone, '') = COALESCE(NULLIF(TRIM(c.phone), ''), '');
DROP TABLE deal_contacts;
