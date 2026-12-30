-- How the brand gets the content files for their own use: a Google Drive link, or sent on WhatsApp / email / Instagram, or not needed
ALTER TABLE deals ADD COLUMN handover_via TEXT CHECK (handover_via IN ('drive','whatsapp','email','instagram','not_required'));
ALTER TABLE deals ADD COLUMN handover_url TEXT;     -- the Drive folder
ALTER TABLE deals ADD COLUMN handover_at TEXT;      -- when it was shared (YYYY-MM-DD)
