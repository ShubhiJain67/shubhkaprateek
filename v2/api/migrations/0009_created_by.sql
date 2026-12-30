-- Who made each record: 'you' (the dashboard), 'claude' (Claude working in a chat), 'job' (the daily inbox job), 'website' (forms on the site).
-- NULL = made before this was tracked (30 Dec 2026).
ALTER TABLE brands   ADD COLUMN created_by TEXT;
ALTER TABLE agencies ADD COLUMN created_by TEXT;
ALTER TABLE pocs     ADD COLUMN created_by TEXT;
ALTER TABLE deals    ADD COLUMN created_by TEXT;
ALTER TABLE concepts ADD COLUMN created_by TEXT;
ALTER TABLE products ADD COLUMN created_by TEXT;
ALTER TABLE reels    ADD COLUMN created_by TEXT;
ALTER TABLE leads    ADD COLUMN created_by TEXT;
ALTER TABLE events   ADD COLUMN created_by TEXT;
ALTER TABLE invoices ADD COLUMN created_by TEXT;
ALTER TABLE earnings ADD COLUMN created_by TEXT;

-- what Claude added on 30 Dec before tracking began
UPDATE agencies SET created_by = 'claude' WHERE name IN ('Eleve Media','The Switch','Influencer.in','Creatorcult Media','IPLIX Media','Inflocart','Growth Flyers','Sunfluence');
UPDATE agencies SET created_by = 'you' WHERE created_by IS NULL;
UPDATE pocs SET created_by = 'claude' WHERE agency_id IN (SELECT id FROM agencies WHERE created_by = 'claude') OR (name = 'Aarvi' AND agency_id = (SELECT id FROM agencies WHERE name = 'Proton Communications'));
UPDATE pocs SET created_by = 'you' WHERE created_by IS NULL AND created_at >= '2026-12-30';
UPDATE events SET created_by = 'claude' WHERE entity_type = 'agency' AND (entity_id IN (SELECT id FROM agencies WHERE created_by = 'claude')
  OR text LIKE '📩 Aarvi%' OR text LIKE '💬 (26–30 Dec)%' OR text LIKE '💬 We asked for their agency details%');
UPDATE products SET created_by = 'claude' WHERE name = 'Harry Potter Bertie Botts Every Flavour Beans Box';
