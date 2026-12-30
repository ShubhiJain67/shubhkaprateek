-- Leads are only proposals until you approve: what the job / Claude would create (agency, brand, POCs, deal) waits in `proposal`
ALTER TABLE leads ADD COLUMN proposal TEXT;      -- JSON {agency?, brand?, brief?}
ALTER TABLE leads ADD COLUMN approved_at TEXT;   -- when you pressed Approve (then the records were made)
