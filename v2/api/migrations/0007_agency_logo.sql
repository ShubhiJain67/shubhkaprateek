-- Agencies get a logo, like brands
ALTER TABLE agencies ADD COLUMN logo_key TEXT REFERENCES media(key) ON DELETE SET NULL;
