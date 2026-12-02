# SMILECare FEFO Inventory & Immutable Ledger Specification

Compliant with **WHO Good Storage & Distribution Practices** and **Philippine FDA Administrative Order No. 2013-0027**.

---

## 1. Relational Schema

1. **`medicines`**: Master formulary including `generic_name`, `brand_name`, `dosage_form`, `strength`, `abc_class` (`A`/`B`/`C`), `ven_class` (`V`/`E`/`N`), `unit`, `reorder_level`, and `row_version`.
2. **`medicine_batches`**: Lot-level stock (`batch_number`, `expiry_date`, `quantity_available`, `initial_quantity`, `unit_id`, `storage_location`, `status ENUM('ACTIVE','NEAR_EXPIRY','EXPIRED','DEPLETED')`, `row_version`).
3. **`inventory_ledger`**: Append-only stock movement table (`ledger_id CHAR(36)`, `medicine_id`, `batch_id`, `action_type`, `quantity_delta`, `balance_before`, `balance_after`, `reference_type`, `reference_id`, `reason_notes`, `performed_by_user_id`, `performed_by_role`, `source_mode`, `client_device_id`, `idempotency_key UNIQUE`, `created_at`).
4. **`dispensing_transactions`**: Beneficiary release header/lines linked to `resident_id`, `medicine_id`, `batch_id`, `override_cooldown`, `override_reason`, and `idempotency_key`.

### Engine-Level Immutability Enforcement
Migration `002_immutable_ledger_triggers.sql` installs two MySQL triggers on `inventory_ledger`:
- `trg_inventory_ledger_no_update` (`BEFORE UPDATE`)
- `trg_inventory_ledger_no_delete` (`BEFORE DELETE`)

Any attempt to `UPDATE` or `DELETE` a row in `inventory_ledger` raises `SQLSTATE '45000'` (`IMMUTABLE_LEDGER_VIOLATION`). Corrections must be recorded as explicit compensating `ADJUSTMENT_IN` / `ADJUSTMENT_OUT` / `RETURN_IN` entries.

---

## 2. Atomic Multi-Batch FEFO Algorithm (`InventoryService.dispenseFefo`)

When dispensing quantity $Q$ of `medicine_id` at `unit_id`:
1. Start an InnoDB transaction (`BEGIN`).
2. Lock the resident row (`SELECT ... FOR UPDATE`) and verify `verification_status = 'APPROVED'`.
3. **Duplicate-Claim Cooldown Check:** Query `dispensing_transactions` for the same `(resident_id, medicine_id)` within `DISPENSE_COOLDOWN_DAYS` (default `25` days). If found and `overrideCooldown != true`, abort with `409 COOLDOWN_ACTIVE`. If `overrideCooldown == true`, require a non-empty `overrideReason` and record it in both `dispensing_transactions` and `inventory_ledger`.
4. **FEFO Candidate Locking:**
   ```sql
   SELECT id, batch_number, expiry_date, quantity_available, status
   FROM medicine_batches
   WHERE medicine_id = ? AND unit_id = ?
     AND expiry_date > CURDATE()
     AND quantity_available > 0
   ORDER BY expiry_date ASC, id ASC
   FOR UPDATE;
   ```
5. **Quarantine & Negative-Stock Prevention:** Expired lots (`expiry_date <= CURDATE()`) are completely excluded. If $\sum \text{quantity\_available} < Q$ (in online mode), rollback and return `400 INSUFFICIENT_STOCK` (noting any quarantined expired stock).
6. Iterate through locked batches in `expiry_date ASC` order, deducting $\min(\text{avail}, \text{remaining})$ per batch, updating `status` (`DEPLETED` if `0`, `NEAR_EXPIRY` if $\le 90$ days), inserting into `dispensing_transactions` and `inventory_ledger` (`DISPENSE_OUT`), and committing (`COMMIT`).

---

## 3. Alert Thresholds & Real-Time Notifications
- **Stock Movement (`STOCK_MOVEMENT`):** Every `STOCK_IN`, `DISPENSE_OUT`, or `ADJUSTMENT_*` dispatches an immediate Web Push + In-App notification to `PHARMACIST` and `ADMIN`.
- **Low Stock (`LOW_STOCK`):** Triggered automatically when total unexpired stock across units falls $\le \text{reorder\_level}$.
- **Near-Expiry Watchlist (`NEAR_EXPIRY`):** Flagged across `90 / 60 / 30`-day horizons in **Inventory** and **Analytics → ABC-VEN & FEFO Analytics**.
