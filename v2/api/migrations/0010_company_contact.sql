-- Company contact (not a person) + payment terms, on brands and agencies
ALTER TABLE brands   ADD COLUMN phone TEXT;          -- company mobile
ALTER TABLE brands   ADD COLUMN email TEXT;          -- company email
ALTER TABLE brands   ADD COLUMN payment_days INTEGER; -- invoices to them are due this many days after the billed-on date
ALTER TABLE agencies ADD COLUMN phone TEXT;
ALTER TABLE agencies ADD COLUMN email TEXT;
ALTER TABLE agencies ADD COLUMN payment_days INTEGER;
