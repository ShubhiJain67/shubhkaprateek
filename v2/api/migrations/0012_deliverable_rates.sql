-- Each deliverable can carry its own charge (₹ per unit), so invoices list them line by line
ALTER TABLE deal_deliverables ADD COLUMN rate INTEGER;
