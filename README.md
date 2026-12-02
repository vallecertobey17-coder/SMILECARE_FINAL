# SMILECare — Taytay Rolling Botika

**SMILECare: An Integrated Mobile Health Information System with Inventory and Analytics for the Rolling Botika Services of Taytay, Rizal**  
Operated by the **Municipal Health Office (MHO) of Taytay, Rizal** under *"Serbisyong May Ngiti!"* (serving ~397,111 residents).

> **Clinical & Regulatory Scope:** SMILECare supports municipal primary-care consultations, blood pressure & rapid blood sugar screenings, community vaccinations, E-Pila priority queuing, and WHO/FDA **First-Expiry, First-Out (FEFO)** medicine inventory & dispensing. It is **not** a dental platform and does **not** diagnose medical conditions or replace licensed physician consultations.

---

## Key Architecture Pillars
1. **Civic-Healthcare Multi-Device UI (`Desktop 1440px` • `Tablet 768px` • `Mobile 390px`):** Interactive Resident `HeroCarousel`, MHO Operational Briefing Banner, collapsible desktop sidebar, split-pane Rolling Botika van layout, mobile stacked Data Cards (`≥44×44px` tap targets), and outdoor high-contrast Sunlight QR Health ID Pass.
2. **Unified Auth & Strict 5-Role RBAC:** Single `/login` screen (zero role-switcher tabs/chips) backed by `bcrypt` (cost 12), 15m `HttpOnly; SameSite=Strict` JWT + 7d rotated refresh tokens in MySQL, server-side IDOR protection, and `security_audit_logs`.
3. **Installable PWA & Real Web Push (`web-push` + VAPID):** Custom Workbox `injectManifest` Service Worker (`src/sw.ts`), real OS push notifications, deep-link `notificationclick` routing, and modular Philippine SMS gateway adapter.
4. **Immutable FEFO Inventory Ledger:** Multi-batch `SELECT ... FOR UPDATE` FEFO dispensing, expired-lot quarantine, 25-day duplicate-claim cooldown + authorized override, ABC-VEN analytics, and engine-level `BEFORE UPDATE` / `BEFORE DELETE` triggers on `inventory_ledger`.
5. **Offline-First Sync & OCC Conflict UI:** Dexie.js (`SMILECareDB_v1`) read cache + SHA-256 signed `outbox_queue`, delta-based inventory sync (`POST /api/v1/sync/batch`), `row_version` optimistic concurrency (`409` **Admin → Sync Conflicts** diff UI), RA 10173 logout PII wipe, and SW update-blocking guard while outbox items are pending.
6. **Scalability & Live Backend Traffic Analytics:** Tuned `mysql2` pool, composite indexes, Redis/LRU `CacheService`, 1-minute `api_traffic_metrics` buckets, Prometheus `/api/v1/metrics`, Admin **System & Traffic Health** dashboard, and `k6` load test suite.

---

## Quick Start

```bash
# 1. Configure environment
cp .env.example .env

# 2. Install & build Backend + run MySQL 8.0 migrations & seed
cd server
npm install
npm run migrate
npm run seed
npm run build
npm test          # Runs 6 end-to-end integration test suites

# 3. Install & build Frontend PWA (root directory)
cd ..
npm install
npx tsc --noEmit
npm run build

# 4. Start Full-Stack Gateway (serves API + PWA on http://localhost:4000)
cd server && npm start
```

### Public deployment (installable PWA)

One-click Render Blueprint (`render.yaml`) + free cloud MySQL: see **[docs/DEPLOY_RENDER.md](docs/DEPLOY_RENDER.md)**.

---

## Documentation Suite (`/docs`)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture, data flows, and external APIs
- [docs/RBAC_MATRIX.md](docs/RBAC_MATRIX.md) — 5-role permission matrix, JWT lifecycle, IDOR & RA 10173 controls
- [docs/INVENTORY_AND_DISPENSING.md](docs/INVENTORY_AND_DISPENSING.md) — Multi-batch FEFO algorithm & immutable `inventory_ledger`
- [docs/OFFLINE_SYNC_AND_VERSIONING.md](docs/OFFLINE_SYNC_AND_VERSIONING.md) — Dexie IndexedDB, delta sync, OCC, and edge-case runbooks
- [docs/PWA_AND_NOTIFICATIONS.md](docs/PWA_AND_NOTIFICATIONS.md) — Manifest, Workbox rules, VAPID Web Push, and SMS setup
- [docs/SCALING_AND_TRAFFIC_ANALYTICS.md](docs/SCALING_AND_TRAFFIC_ANALYTICS.md) — Indexing, caching, telemetry, and `k6` load tests
- [docs/API_REFERENCE.md](docs/API_REFERENCE.md) — Complete `/api/v1` REST reference
- [docs/ISO_25010_COMPLIANCE.md](docs/ISO_25010_COMPLIANCE.md) — ISO/IEC 25010:2023 traceability matrix & QAT cases
