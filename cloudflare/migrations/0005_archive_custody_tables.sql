-- HELD — requires Brenden Shawn Necy's explicit sign-off before running against production.
-- Archives custody tables and simulated deposit rows, then removes them from the live tables.
-- Deploy tooling must not apply this file automatically.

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
