# SMILECare REST API Reference (`/api/v1`)

All protected endpoints authenticate via `HttpOnly; SameSite=Strict` cookie (`smilecare_access`) or `Authorization: Bearer <accessToken>`.

---

## 1. System Health & Telemetry
| Method | Endpoint | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Public | Returns `{ status, APP_VERSION, API_VERSION, DB_SCHEMA_VERSION, SW_CACHE_VERSION, dbConnected }` (`200` / `503`). |
| `GET` | `/api/v1/metrics` | `ADMIN` | Prometheus exposition text metrics (`200`). |
| `GET` | `/api/v1/admin/analytics/traffic?range=1h\|24h\|7d` | `ADMIN` | Returns `{ summary, runtimeHealth, timeSeries, topEndpoints, byRole }` (`200`). |

---

## 2. Unified Authentication (`/api/v1/auth`)
| Method | Endpoint | Allowed Roles | Request / Response Summary |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login` | Public | `{ identifier, password }` → Sets `HttpOnly` cookies & returns `{ user: { id, fullName, email, role, barangay, qrCodeId, signedQrPayload }, accessToken }` (`200`, `401`, `403`). |
| `POST` | `/api/v1/auth/register-resident` | Public | Registers strictly `RESIDENT` (`201`, `403` if non-resident role passed, `409` duplicate email). |
| `POST` | `/api/v1/auth/refresh` | Cookie | Rotates 7-day refresh token in MySQL `refresh_tokens` and issues fresh 15m JWT (`200`, `401`). |
| `POST` | `/api/v1/auth/logout` | Any | Revokes refresh token and clears cookies (`200`). |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns active user session + signed QR payload (`200`, `401`). |
| `POST` | `/api/v1/auth/forgot-password` | Public | `{ email }` → Issues 15-min 6-digit reset OTP (`200`). |
| `POST` | `/api/v1/auth/reset-password` | Public | `{ email, code, newPassword }` → Updates bcrypt hash & revokes old sessions (`200`, `400`). |

---

## 3. Residents & QR Health ID (`/api/v1/residents`)
| Method | Endpoint | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/residents` | `ADMIN`, `DOCTOR`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | Paginated masterlist (`search`, `barangay`, `status`, `walkin`, `limit`, `offset`). |
| `GET` | `/api/v1/residents/lookup/qr?code=...` | Staff Roles | Verifies HMAC-signed `SC1:...` or plain `SC-TAY-...` QR code and returns profile + recent claims. |
| `POST` | `/api/v1/residents` | `ADMIN`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | Registers walk-in/beneficiary (`201`). |
| `GET` | `/api/v1/residents/:id` | `RESIDENT` (Own Only — IDOR Guard) or Staff | Returns resident profile + dispensings + clinical history (`200`, `403 IDOR_FORBIDDEN`). |
| `PATCH` | `/api/v1/residents/:id` | `RESIDENT` (Own Only) or `ADMIN` | Updates profile with OCC `rowVersion` check (`200`, `409`). |
| `PATCH` | `/api/v1/residents/:id/verify` | `ADMIN` | `{ status: 'APPROVED' \| 'REJECTED', remarks }` + dispatches Resident notification (`200`). |
| `DELETE` | `/api/v1/residents/:id` | `ADMIN` | Deletes resident if no immutable ledger records are attached (`200`, `409`). |

---

## 4. FEFO Inventory & Immutable Ledger (`/api/v1/inventory`)
| Method | Endpoint | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/inventory/availability` | Public / All | Cached unexpired medicine availability per unit (`200`). |
| `GET` | `/api/v1/inventory/medicines` | Staff Roles | Full formulary + ABC-VEN + per-batch FEFO status (`200`). |
| `POST` | `/api/v1/inventory/medicines` | `ADMIN`, `PHARMACIST` | Creates formulary item (+ optional initial batch) (`201`). |
| `PATCH` | `/api/v1/inventory/medicines/:id` | `ADMIN`, `PHARMACIST` | Updates medicine metadata with OCC (`200`, `409`). |
| `POST` | `/api/v1/inventory/stock-in` | `ADMIN`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | `{ medicineId, batchNumber, expiryDate, quantity, unitId }` → Updates batch, appends `STOCK_IN` to `inventory_ledger`, dispatches Web Push (`201`). |
| `POST` | `/api/v1/inventory/batches/:batchId/adjust` | `ADMIN`, `DOCTOR`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | `{ actionType, quantity, reasonNotes }` → Appends adjustment/disposal to `inventory_ledger` (`200`). |
| `POST` | `/api/v1/inventory/transfer` | `ADMIN`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | Transfers FEFO stock between `central` and Rolling Botika units (`200`). |
| `GET` | `/api/v1/inventory/ledger` | Staff Roles | Paginated, filterable immutable `inventory_ledger` (`200`). |
| `GET/POST/PATCH` | `/api/v1/inventory/suppliers` & `/orders` | `ADMIN`, `DOCTOR` (Req), `PHARMACIST` | Supplier & PO delivery pipeline (`200`/`201`). |

---

## 5. Atomic FEFO Dispensing (`/api/v1/dispensing`)
| Method | Endpoint | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/dispensing` | `RESIDENT` (Own Only) or Staff | Paginated dispensing transaction history (`200`). |
| `POST` | `/api/v1/dispensing` | `ADMIN`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF` | `{ residentId, lines: [{ medicineId, quantity }], unitId, barangayLocation, overrideCooldown?, overrideReason? }` → Locks FEFO batches, checks 25d cooldown, appends `DISPENSE_OUT` to `inventory_ledger`, dispatches Web Push (`201`, `400 INSUFFICIENT_STOCK`, `409 COOLDOWN_ACTIVE`). |

---

## 6. Clinical, Schedules, E-Pila, Push, Chatbot, Offline Sync & Admin
| Method | Endpoint | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET/POST/PATCH/DELETE` | `/api/v1/consultations` | `RESIDENT` (R Own), `ADMIN`/`DOCTOR`/`ROLLING_BOTIKA_STAFF` (CRUD) | Primary-care consultations (`PHARMACIST` receives `403`). |
| `GET/POST/PATCH/DELETE` | `/api/v1/vaccinations` | `RESIDENT` (R Own), `ROLLING_BOTIKA_STAFF` (R), `ADMIN`/`DOCTOR` (CRUD) | Immunization records (`PHARMACIST` receives `403`). |
| `GET` | `/api/v1/schedules/public` & `/weather` | Public / All | Rolling Botika stops, units, and Taytay Open-Meteo weather (`14.5575°N, 121.1324°E`). |
| `GET/POST/PATCH` | `/api/v1/schedules/appointments` | `RESIDENT` (Own), Staff | Pre-booking & medicine pickup requests. |
| `GET/POST/PATCH` | `/api/v1/schedules/queue`, `/queue/join`, `/queue/:unitId/call-next` | `RESIDENT` (Join/Cancel Own), `ADMIN`/`PHARMACIST`/`ROLLING_BOTIKA_STAFF` | Live E-Pila queue management + Web Push & SMS turn notifications. |
| `GET/POST/PATCH/DELETE` | `/api/v1/announcements` | Public (R), `ADMIN` (CRUD) | Announcements, hero slideshow pinning, and push broadcasts. |
| `GET/POST/DELETE/PATCH` | `/api/v1/notifications/*` | Authenticated | VAPID public key, push subscribe/unsubscribe, notification drawer & mark-read. |
| `POST` | `/api/v1/chatbot/message` | Authenticated | Non-diagnostic Smile Health Assistant proxy (Anthropic Claude + grounded MHO fallback). |
| `POST` | `/api/v1/sync/batch` | Authenticated | Processes SHA-256 signed offline outbox mutations (`200` / `207` on OCC `409` conflict). |
| `GET/POST` | `/api/v1/sync/conflicts` & `/:id/resolve` | `ADMIN` | Lists and resolves offline sync conflicts (`KEEP_SERVER`, `APPLY_INCOMING`, `MANUAL_MERGE`). |
| `GET` | `/api/v1/analytics/overview` | `ADMIN`, `DOCTOR`, `PHARMACIST` | Role-scoped Barangay Health & ABC-VEN/FEFO analytics (`403` for other roles). |
| `GET/POST/PATCH` | `/api/v1/admin/staff`, `/audit-logs`, `/backup`, `/support` | `ADMIN` | Staff provisioning, security audit logs, JSON snapshot export, and IT support resolution. |
