-- Billing details of brands and agencies (printed on invoices to them)
ALTER TABLE brands ADD COLUMN legal_name TEXT;       -- registered company name, if different from the brand name
ALTER TABLE brands ADD COLUMN address TEXT;
ALTER TABLE brands ADD COLUMN gstin TEXT;
ALTER TABLE brands ADD COLUMN billing_email TEXT;
ALTER TABLE agencies ADD COLUMN legal_name TEXT;
ALTER TABLE agencies ADD COLUMN address TEXT;
ALTER TABLE agencies ADD COLUMN gstin TEXT;
ALTER TABLE agencies ADD COLUMN billing_email TEXT;
