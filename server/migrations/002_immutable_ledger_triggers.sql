-- Migration 002: Enforce append-only immutability on inventory_ledger at the MySQL engine level
DROP TRIGGER IF EXISTS trg_inventory_ledger_no_update;
CREATE TRIGGER trg_inventory_ledger_no_update
BEFORE UPDATE ON inventory_ledger
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'IMMUTABLE_LEDGER_VIOLATION: UPDATE on inventory_ledger is strictly prohibited';

DROP TRIGGER IF EXISTS trg_inventory_ledger_no_delete;
CREATE TRIGGER trg_inventory_ledger_no_delete
BEFORE DELETE ON inventory_ledger
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'IMMUTABLE_LEDGER_VIOLATION: DELETE on inventory_ledger is strictly prohibited';
