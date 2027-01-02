-- HELD — requires Brenden Shawn Necy's explicit sign-off before running against production.
-- Run ONLY after the custody-removal Worker (PR #56) is live in production; nothing reads these tables after that.
-- Archives custody tables and simulated deposit rows, then removes them from the live tables.
-- Deploy tooling must not apply this file automatically.
--
-- Expected production values from the audit (stop if the pre-run counts differ):
--   user_balances: 2 rows, total 50 Pi (500000000 micros; 10000000 micros = 1 Pi)
--   withdrawals:   0 rows
--   payments:      2 sandbox_dep_ rows
--
-- Pre-run (run these SELECTs before applying this migration):
--   SELECT COUNT(*) AS user_balances_count,
--          COALESCE(SUM(available_micros), 0) AS user_balances_total_micros,
--          COALESCE(SUM(available_micros), 0) / 10000000.0 AS user_balances_total_pi
--     FROM user_balances;
--   SELECT COUNT(*) AS withdrawals_count FROM withdrawals;
--   SELECT COUNT(*) AS payments_count,
--          COALESCE(SUM(CASE WHEN pi_payment_id LIKE 'sandbox_dep_%' THEN 1 ELSE 0 END), 0) AS sandbox_dep_count
--     FROM payments;
--
-- Post-run (run these SELECTs after applying this migration):
--   SELECT (SELECT COUNT(*) FROM archive_user_balances) AS archive_user_balances_count,   -- expect 2
--          (SELECT COALESCE(SUM(available_micros), 0) FROM archive_user_balances) / 10000000.0 AS archive_user_balances_total_pi, -- expect 50
--          (SELECT COUNT(*) FROM archive_withdrawals) AS archive_withdrawals_count,       -- expect 0
--          (SELECT COUNT(*) FROM archive_payments) AS archive_payments_count;             -- expect 2
--   SELECT COUNT(*) AS source_tables_remaining
--     FROM sqlite_master
--    WHERE type = 'table' AND name IN ('user_balances', 'withdrawals');                  -- expect 0
--   SELECT COUNT(*) AS payments_remaining,
--          COALESCE(SUM(CASE WHEN pi_payment_id LIKE 'sandbox_dep_%' THEN 1 ELSE 0 END), 0) AS sandbox_dep_remaining -- expect 0
--     FROM payments;   -- expect payments_remaining = pre-run payments_count - pre-run sandbox_dep_count (0 at audit time)

CREATE TABLE IF NOT EXISTS archive_user_balances AS
  SELECT * FROM user_balances WHERE 0;

INSERT INTO archive_user_balances
  SELECT * FROM user_balances;

CREATE TABLE IF NOT EXISTS archive_withdrawals AS
  SELECT * FROM withdrawals WHERE 0;

INSERT INTO archive_withdrawals
  SELECT * FROM withdrawals;

CREATE TABLE IF NOT EXISTS archive_payments AS
  SELECT * FROM payments WHERE 0;

INSERT INTO archive_payments
  SELECT * FROM payments
  WHERE pi_payment_id LIKE 'sandbox_dep_%';

DELETE FROM payments
  WHERE pi_payment_id LIKE 'sandbox_dep_%';

DROP TABLE user_balances;
DROP TABLE withdrawals;
