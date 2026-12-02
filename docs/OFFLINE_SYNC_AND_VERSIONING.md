# SMILECare Offline-First Sync, Concurrency & Versioning Runbook

Rolling Botika mobile vans operate across barangay covered courts and floodway communities where cellular connectivity can drop intermittently. SMILECare guarantees zero data loss, zero double-deductions, and zero silent overwrites.

---

## 1. IndexedDB Architecture (`SMILECareDB_v1` via Dexie.js)

Defined in [`src/lib/offlineDb.ts`](../src/lib/offlineDb.ts):
- **`cached_entities`**: Keyed by `cacheKey` (`collection`, `sensitive`, `data`, `updatedAt`). Sensitive PII entries (`sensitive: true`) are automatically wiped upon sign-out via `clearSensitiveOfflineCache()` (RA 10173).
- **`outbox_queue`**: Ordered mutation log:
  ```json
  {
    "idempotency_key": "550e8400-e29b-41d4-a716-446655440000",
    "entity_type": "DISPENSING",
    "entity_id": "disp-1796159000",
    "base_version": 1,
    "operation_type": "DELTA_DISPENSE",
    "payload": { "residentId": 1, "lines": [{ "medicineId": 1, "quantity": 10 }], "unitId": "unit-sj" },
    "payload_sha256": "e3b0c44298fc1c149afbf4c8996fb924...",
    "client_timestamp": "2026-12-01T13:00:00.000Z",
    "device_id": "9f1c2d3a-...",
    "user_id": 7,
    "status": "PENDING"
  }
  ```

---

## 2. Server Sync Engine (`POST /api/v1/sync/batch`)
1. **Live Account & Role Verification:** Queries `users.is_active` and `users.role` in MySQL at sync time before processing any queued item.
2. **Idempotency Deduplication:** Checks `processed_sync_keys` for `idempotency_key`. Duplicate deliveries return cached results with `deduplicated: true`.
3. **SHA-256 Integrity Check:** Recomputes `SHA-256(canonicalJson(payload))` and rejects tampered payloads with `400 PAYLOAD_HASH_MISMATCH`.
4. **Delta-Based Inventory Sync:** `DELTA_DISPENSE` and `DELTA_STOCK_IN` apply signed quantity deltas (`-N`, `+N`) inside `SELECT ... FOR UPDATE` transactions—never overwriting absolute stock totals.
5. **Optimistic Concurrency Control (OCC):** Mutable records carry `row_version`. Updates run `WHERE id = ? AND row_version = ?`. If `affectedRows === 0`, the server creates an `OPEN` record in `sync_conflicts` (`409 Conflict`) for review in **Admin → Sync Conflicts**.

---

## 3. Step-by-Step Edge-Case Runbooks

### Case A: Two Rolling Botika Tablets Dispense the Last 10 Units Offline
1. Batch `LOS-2026-A1` on `unit-sj` has `10` tablets remaining. Both Tablet 1 and Tablet 2 cache `10` available before losing cellular signal.
2. Offline, Tablet 1 dispenses `7` tablets (`DELTA_DISPENSE: -7`), and Tablet 2 dispenses `6` tablets (`DELTA_DISPENSE: -6`).
3. Tablet 1 reconnects first: `POST /api/v1/sync/batch` locks the batch (`10 → 3`) and writes `DISPENSE_OUT (-7)` to `inventory_ledger`.
4. Tablet 2 reconnects second: `InventoryService.dispenseFefo(..., allowPartialReconciliation: true)` deducts the remaining `3` shelf units (`3 → 0`, `DEPLETED`), never allowing negative stock, and flags the `3`-unit shortfall as an `OPEN` conflict (`STOCK_RECONCILIATION_REQUIRED`) in `sync_conflicts` while notifying `PHARMACIST` and `ADMIN` via Web Push.
5. **Resolution:** Pharmacist/Admin opens **Sync Conflicts**, inspects both receipts, reconciles against the physical backup blister pack in the van, and resolves the conflict with an audit note.

### Case B: Network Drops Mid-Sync
1. Client marks items `SYNCING` and sends `POST /api/v1/sync/batch`. Suppose the server commits 3 items, records their `idempotency_key`s in `processed_sync_keys`, and the mobile connection drops before the HTTP response arrives.
2. Client catches the network error and resets those items back to `PENDING`.
3. On next reconnect, the client resends the batch. The server matches all 3 `idempotency_key`s in `processed_sync_keys` and returns `deduplicated: true`—zero double stock deductions.

### Case C: Staff Account Revoked While Offline
1. A field staff tablet queues offline mutations while disconnected.
2. Meanwhile, the MHO Administrator revokes the staff member (`is_active = 0`) in **Staff & Roles**.
3. When the tablet reconnects and calls `POST /api/v1/sync/batch`, `SyncService` checks `users.is_active` live in MySQL, rejects the batch with `403 ACCOUNT_REVOKED_OFFLINE`, and logs `ACCOUNT_REVOKED_SYNC_BLOCKED` in `security_audit_logs`.

### Case D: New PWA Version Deploys While Device Has Unsynced Queue
1. Browser detects a new `sw.js` (`installed` + waiting) and renders `<SwUpdateBanner />`.
2. `<SwUpdateBanner />` reads `pending` count from `SMILECareDB_v1.outbox_queue`.
3. While `pending > 0`, the **Update & Reload** button is **strictly blocked** and replaced with *"SMILECare Update Waiting (Reload Blocked): X offline records must finish syncing before applying the new version"*.
4. Once `syncOutboxNow()` drains `pending` to `0`, the user can safely trigger `SKIP_WAITING` and reload.
