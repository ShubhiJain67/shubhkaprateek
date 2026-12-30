-- ShubhKaPrateek v2 — initial schema. See v2/DESIGN.md.
-- Conventions: money = INTEGER rupees · day = TEXT 'YYYY-MM-DD' · moment = TEXT ISO UTC · flags = INTEGER 0/1
PRAGMA foreign_keys = ON;

-- ───────────── stored files (logos, covers, note photos, PDFs)
CREATE TABLE media (
  id          INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,          -- served at /media/<key>
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  data        TEXT,                          -- base64 (D1 storage); NULL once moved to R2
  created_at  TEXT NOT NULL
);

-- ───────────── catalogue
CREATE TABLE brands (
  id            INTEGER PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  number        TEXT UNIQUE,                 -- fixed 5-digit brand page number (/brand?b=…)
  instagram     TEXT,
  website       TEXT,
  ad_library    TEXT,
  landing_url   TEXT,                        -- where the tracked link sends people
  go_code       TEXT UNIQUE,                 -- shubhkaprateek.com/go/<go_code>
  logo_key      TEXT REFERENCES media(key) ON DELETE SET NULL,
  followers     INTEGER,
  coupon_code   TEXT, coupon_offer TEXT, coupon_until TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE categories (
  id          TEXT PRIMARY KEY,              -- slug
  parent_id   TEXT REFERENCES categories(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  name        TEXT NOT NULL,
  emoji       TEXT,
  is_theme    INTEGER NOT NULL DEFAULT 0,
  keywords    TEXT NOT NULL DEFAULT '[]',   -- JSON array, for auto-categorising
  cover_key   TEXT REFERENCES media(key) ON DELETE SET NULL
);
CREATE INDEX categories_parent ON categories(parent_id, position);

CREATE TABLE products (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  brand_id      INTEGER REFERENCES brands(id) ON DELETE SET NULL,
  hidden        INTEGER NOT NULL DEFAULT 0,  -- hidden by hand (auto-hiding is derived, never stored)
  coupon_code   TEXT, coupon_offer TEXT, coupon_until TEXT,   -- overrides the brand's code
  extra         TEXT NOT NULL DEFAULT '{}',  -- JSON for rarely-used fields
  created_at    TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX products_brand ON products(brand_id);

CREATE TABLE product_links (                 -- "variants": one buy link + photo each, first = main
  id          INTEGER PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  label       TEXT,
  url         TEXT NOT NULL,
  image       TEXT,                          -- URL or /media/<key>
  price       TEXT
);
CREATE INDEX product_links_product ON product_links(product_id, position);

CREATE TABLE product_categories (
  product_id   INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  category_id  TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, category_id)
);
CREATE INDEX product_categories_cat ON product_categories(category_id);

-- ───────────── deals
CREATE TABLE deals (
  id                   INTEGER PRIMARY KEY,
  brand_id             INTEGER NOT NULL REFERENCES brands(id),
  status               TEXT NOT NULL DEFAULT 'new'
                         CHECK (status IN ('new','confirmed','hold','closed','declined')),
  hold_from            TEXT,                -- status it was in before hold
  type                 TEXT NOT NULL DEFAULT 'collab' CHECK (type IN ('collab','ugc','pr','campaign','shoutout')),   -- the kind of work; paid vs barter = whether there's a fee
  source               TEXT,                -- inbound / outbound / agency / pitched / mediakit
  package              TEXT,
  fee                  INTEGER,             -- agreed price (₹); NULL = none
  affiliate_pct        REAL,                -- NULL = not an affiliate deal
  requires_approval    INTEGER NOT NULL DEFAULT 1,
  needs_product        INTEGER NOT NULL DEFAULT 1,
  product_dispatched_at TEXT,
  product_received_at  TEXT,
  return_product       INTEGER NOT NULL DEFAULT 0,
  returned_at          TEXT,
  collab_added_at      TEXT,
  shoot_by             TEXT, post_by TEXT, payment_due TEXT,
  brief_script         TEXT, brief_rules TEXT,   -- the brand's script + non-negotiables
  email                TEXT, instagram TEXT,
  message              TEXT,                -- their enquiry message
  notes                TEXT,
  show_in_kit          INTEGER NOT NULL DEFAULT 1,
  kit_views            TEXT,
  pitched_reel_id      INTEGER,             -- deals we pitched from an already-posted reel
  pitch_stats          TEXT,                -- JSON {views, likes, …, date}
  created_at           TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX deals_brand ON deals(brand_id);
CREATE INDEX deals_status ON deals(status);

CREATE TABLE deal_deliverables (             -- what the deal owes
  id        INTEGER PRIMARY KEY,
  deal_id   INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('reel','post','story','other')),
  qty       INTEGER NOT NULL DEFAULT 1,
  label     TEXT,                            -- e.g. "Raw footage", "3-month usage rights"
  done      INTEGER NOT NULL DEFAULT 0       -- ticked by hand (other); reels / posts / stories count from posted concepts
);
CREATE INDEX deal_deliverables_deal ON deal_deliverables(deal_id);

CREATE TABLE deal_items (                    -- products the brand sends (barter worth, affiliate link)
  id             INTEGER PRIMARY KEY,
  deal_id        INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  product_id     INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name           TEXT, url TEXT, worth INTEGER, affiliate_url TEXT
);
CREATE INDEX deal_items_deal ON deal_items(deal_id);

CREATE TABLE deal_contacts (
  id       INTEGER PRIMARY KEY,
  deal_id  INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  name     TEXT, role TEXT, phone TEXT, email TEXT
);

CREATE TABLE agreements (
  id           INTEGER PRIMARY KEY,
  deal_id      INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  token        TEXT NOT NULL,
  terms        TEXT NOT NULL,
  snapshot     TEXT NOT NULL,                -- JSON of the deal when the link was made
  active       INTEGER NOT NULL DEFAULT 1,
  signed_name  TEXT, signed_at TEXT, signed_ip TEXT, signed_ua TEXT,
  created_at   TEXT NOT NULL
);

-- ───────────── content
CREATE TABLE concepts (
  id               INTEGER PRIMARY KEY,
  deal_id          INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  account          TEXT NOT NULL DEFAULT 'shubhkaprateek',
  kind             TEXT NOT NULL DEFAULT 'reel' CHECK (kind IN ('reel','post','story')),
  title            TEXT NOT NULL,
  idea             TEXT,
  tag              TEXT,                     -- gadget / emotion / us …
  inspiration_url  TEXT,
  script           TEXT,
  notes            TEXT,
  status           TEXT NOT NULL DEFAULT 'idea'
                     CHECK (status IN ('idea','planned','to_shoot','shot','in_review','approved','posted','dropped')),
  shoot_on         TEXT, post_on TEXT,
  position         INTEGER NOT NULL DEFAULT 0,   -- order within its deal (reel 1, reel 2 …)
  created_at       TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX concepts_deal ON concepts(deal_id, position);
CREATE INDEX concepts_status ON concepts(status);
CREATE INDEX concepts_post_on ON concepts(post_on);

CREATE TABLE concept_products (
  concept_id  INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (concept_id, product_id)
);

CREATE TABLE trial_reels (
  id          INTEGER PRIMARY KEY,
  concept_id  INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  url         TEXT, day TEXT, note TEXT
);

-- something live on Instagram
CREATE TABLE reels (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL DEFAULT 'reel' CHECK (kind IN ('reel','post','story')),
  ig_code      TEXT UNIQUE,                  -- NULL for stories without a code
  url          TEXT NOT NULL,
  concept_id   INTEGER UNIQUE REFERENCES concepts(id) ON DELETE SET NULL,
  title        TEXT,
  cover        TEXT,                         -- URL or /media/<key>
  posted_at    TEXT,
  views        INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, saves INTEGER, stats_at TEXT,
  on_site      INTEGER NOT NULL DEFAULT 1,  -- reels only; posts/stories never get a page
  extra        TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX reels_posted ON reels(posted_at);

CREATE TABLE reel_products (
  reel_id     INTEGER NOT NULL REFERENCES reels(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (reel_id, product_id)
);
CREATE INDEX reel_products_product ON reel_products(product_id);

-- ───────────── money
CREATE TABLE earnings (
  id           INTEGER PRIMARY KEY,
  source       TEXT NOT NULL CHECK (source IN ('fee','product','affiliate','amazon','other')),
  deal_id      INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  deal_item_id INTEGER REFERENCES deal_items(id) ON DELETE CASCADE,
  brand_id     INTEGER REFERENCES brands(id) ON DELETE SET NULL,
  product_id   INTEGER REFERENCES products(id) ON DELETE SET NULL,
  amount       INTEGER NOT NULL,             -- ₹
  label        TEXT,
  earned_on    TEXT NOT NULL,                -- the day it counts for
  due_on       TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','cancelled')),
  received_at  TEXT,
  ref          TEXT,                         -- UPI / bank ref
  notes        TEXT,
  batch        TEXT,                         -- Amazon import: 'amazon:2026-11'
  extra        TEXT NOT NULL DEFAULT '{}',   -- Amazon row details (asin, tag, items, clicks…)
  created_at   TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX earnings_deal ON earnings(deal_id);
CREATE INDEX earnings_day ON earnings(earned_on);
CREATE INDEX earnings_batch ON earnings(batch);
CREATE UNIQUE INDEX earnings_one_fee ON earnings(deal_id) WHERE source = 'fee';
CREATE UNIQUE INDEX earnings_one_item ON earnings(deal_item_id) WHERE deal_item_id IS NOT NULL;

-- ───────────── history, for every entity
CREATE TABLE events (
  id           INTEGER PRIMARY KEY,
  entity_type  TEXT NOT NULL,                -- deal / concept / brand / product / earning
  entity_id    INTEGER NOT NULL,
  also_type    TEXT, also_id INTEGER,        -- a concept's event also shows on its deal
  at           TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'system' CHECK (kind IN ('system','status','note')),
  text         TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX events_entity ON events(entity_type, entity_id, at);
CREATE INDEX events_also ON events(also_type, also_id, at);

CREATE TABLE event_files (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  media_key  TEXT NOT NULL REFERENCES media(key) ON DELETE CASCADE,
  PRIMARY KEY (event_id, media_key)
);

-- ───────────── media kit + settings + analytics
CREATE TABLE packages (
  id        INTEGER PRIMARY KEY,
  audience  TEXT NOT NULL DEFAULT 'public' CHECK (audience IN ('public','private','ugc')),
  name      TEXT NOT NULL,
  price     TEXT,
  items     TEXT NOT NULL DEFAULT '[]',     -- JSON array of lines
  deliverables TEXT NOT NULL DEFAULT '[]',  -- JSON [{kind, qty, label}] → copied to a deal that picks it
  position  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);   -- JSON values: mediakit, terms_template, featured, site

CREATE TABLE hits (
  day TEXT NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, item, src)
);
