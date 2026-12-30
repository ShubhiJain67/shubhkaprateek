-- A deal's fee can be paid in parts: one "pending" line for what's still due, plus one "received" line per payment.
DROP INDEX IF EXISTS earnings_one_fee;
CREATE UNIQUE INDEX earnings_one_fee ON earnings(deal_id) WHERE source = 'fee' AND status = 'pending';
