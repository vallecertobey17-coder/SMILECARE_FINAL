# SMILECare System Architecture

**Official System Identity:** *SMILECare: An Integrated Mobile Health Information System with Inventory and Analytics for the Rolling Botika Services of Taytay, Rizal*  
**Operating Agency:** Municipal Health Office (MHO) of Taytay, Rizal (*"Serbisyong May Ngiti!"*, serving ~397,111 residents)

> **Domain Scope Notice:** SMILECare is strictly a municipal primary healthcare, immunization, E-Pila queuing, and mobile pharmacy (Rolling Botika) platform. It does **not** include dental clinic services.

---

## 1. High-Level Architecture

```mermaid
flowchart TB
  subgraph Edge["Client Devices (Desktop 1440px • Field Van Tablet 768px • Resident Phone 390px)"]
    ReactUI["React 19 + TypeScript + Vite UI\n(Civic Healthcare Tokens + Responsive Cards/Split-Pane)"]
    SW["Workbox Service Worker (src/sw.ts)\nPrecache + SWR + NetworkFirst (3s) + Web Push"]
    Dexie["Dexie.js IndexedDB (SMILECareDB_v1)\ncached_entities + SHA-256 Signed outbox_queue"]
    ReactUI <--> Dexie
    ReactUI <--> SW
  end

  subgraph Gateway["Node.js + Express.js TypeScript REST Gateway (/api/v1)"]
    SecMW["Security & Telemetry Layer\nHelmet • CORS • Gzip • Rate Limiters • TelemetryMW"]
    AuthMW["Unified Auth & RBAC Layer\nJWT HttpOnly Cookies • 5-Role Guard • IDOR Guard"]
    Cache["CacheService\nRedis (ioredis) with Bounded In-Memory LRU Fallback"]
    DomainSvc["Domain Services\nInventoryService (FEFO) • SyncService (OCC/Delta)\nNotificationService (VAPID) • SmsService"]
    SecMW --> AuthMW --> DomainSvc
    DomainSvc <--> Cache
  end

  subgraph DataLayer["MySQL 8.0 Relational Store (smilecare_db)"]
    CoreTables["users • refresh_tokens • residents • schedules • epila_tickets"]
    InvTables["medicines • medicine_batches (FOR UPDATE)\ninventory_ledger (BEFORE UPDATE/DELETE Triggers)\ndispensing_transactions"]
    OpsTables["sync_conflicts • processed_sync_keys • push_subscriptions\nnotifications • api_traffic_metrics • security_audit_logs"]
  end

  subgraph External["External Integrations"]
    Meteo["Open-Meteo API\nTaytay (14.5575°N, 121.1324°E)"]
    OSM["OpenStreetMap + Leaflet\nTaytay 5-Barangay Map"]
    Claude["Anthropic Claude API\n(Non-Diagnostic Smile Assistant Proxy)"]
    VAPID["RFC 8292 Web Push Services\n+ Modular PH SMS Gateway"]
  end

  Edge -- "HTTPS + SameSite=Strict Cookies" --> Gateway
  Gateway -- "mysql2/promise Pool (limit=20)" --> DataLayer
  Gateway --> Meteo
  Gateway --> Claude
  Gateway --> VAPID
  ReactUI --> OSM
```

---

## 2. Core Data Flows

### 2.1 Unified Authentication Flow
1. User submits credentials (`identifier` + `password`) to `POST /api/v1/auth/login` from the single `/login` screen (zero client role-switcher tabs).
2. Express verifies `password_hash` (`bcrypt` cost 12), checks `is_active = 1`, reads authoritative `role` (`RESIDENT`, `ADMIN`, `DOCTOR`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF`), and issues:
   - `smilecare_access`: 15-minute signed JWT (`HttpOnly`, `SameSite=Strict`).
   - `smilecare_refresh`: 7-day opaque token stored as SHA-256 in `refresh_tokens` and rotated on every `/api/v1/auth/refresh`.
3. Client routes automatically to `#my-home` (`RESIDENT`) or `#dashboard` (MHO roles).

### 2.2 Transactional FEFO Dispensing Flow
```mermaid
sequenceDiagram
  participant Staff as Pharmacist / Botika Van Tablet
  participant API as Express InventoryService
  participant DB as MySQL 8.0 (InnoDB)
  participant Push as NotificationService (VAPID)

  Staff->>API: POST /api/v1/dispensing (residentId, medicineId, qty)
  API->>DB: BEGIN TRANSACTION
  API->>DB: Verify resident APPROVED & check 25-day duplicate-claim cooldown
  API->>DB: SELECT * FROM medicine_batches WHERE expiry_date > CURDATE() AND quantity_available > 0 ORDER BY expiry_date ASC FOR UPDATE
  DB-->>API: Locked FEFO candidate batches
  API->>DB: UPDATE medicine_batches SET quantity_available = after, row_version = row_version + 1
  API->>DB: INSERT INTO dispensing_transactions (...)
  API->>DB: INSERT INTO inventory_ledger (DISPENSE_OUT, -qty, before, after)
  API->>DB: COMMIT
  API->>Push: Dispatch STOCK_MOVEMENT (+ LOW_STOCK / NEAR_EXPIRY if crossed)
  API-->>Staff: 201 Created { txRef, receipts: [batch#, before->after] }
```

---

## 3. Regulatory Compliance Mapping
- **RA 10173 (Data Privacy Act of 2012):** Bcrypt cost-12 credentials, strict server-side IDOR prevention on `/api/v1/residents/:id`, public queue name-initial masking on `#display`, `security_audit_logs`, and automatic deletion of sensitive IndexedDB caches (`clearSensitiveOfflineCache()`) upon sign-out.
- **RA 11223 (Universal Health Care Act):** Integrated longitudinal primary-care consultations, vital signs, vaccinations, and dispensed medicine records accessible to verified Taytayeños.
- **WHO / FDA AO No. 2013-0027:** Batch-level storage tracking, strict `expiry_date ASC` FEFO allocation, expired-lot quarantine, ABC-VEN classification, and append-only `inventory_ledger`.
