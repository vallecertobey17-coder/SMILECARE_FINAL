# SMILECare Role-Based Access Control (RBAC) & Authentication Matrix

## 1. Zero Role-Switcher Policy & Unified Login
- All UI tabs, toggles, or demo chips asking a user to choose *"Resident"* vs *"Health Personnel"* have been **permanently removed**.
- `/login` (`#login`) presents a single unified authentication form (`identifier` + `password` + Show/Hide Password + 6-digit OTP Forgot Password).
- **Self-Registration Guardrail:** `POST /api/v1/auth/register-resident` strictly provisions `RESIDENT` accounts (`verification_status = 'PENDING'`). Any payload attempting to pass `role != 'RESIDENT'` is rejected with `HTTP 403 FORBIDDEN_ROLE_REGISTRATION` and logged to `security_audit_logs`.
- MHO staff accounts (`ADMIN`, `DOCTOR`, `PHARMACIST`, `ROLLING_BOTIKA_STAFF`) can **only** be created or modified by an `ADMIN` via `POST /api/v1/admin/staff`.

---

## 2. JWT & Refresh Cookie Lifecycle
| Artifact | Lifetime | Storage | Security Attributes |
| :--- | :--- | :--- | :--- |
| `smilecare_access` | 15 minutes | `HttpOnly` Cookie | `SameSite=Strict`, `Secure` (HTTPS), JWT HS256 |
| `smilecare_refresh` | 7 days | `HttpOnly` Cookie + MySQL `refresh_tokens` (SHA-256 hash) | Rotated on every `POST /api/v1/auth/refresh`; revoked immediately on logout or staff deactivation |

---

## 3. Authoritative 5-Role Permission Matrix

Enforced identically in Express (`requireAuth`, `requireRole`, `requireSelfResidentOrRoles`) and React (`ROLE_ACCESS`, `ROLE_ACTIONS`, `<AccessDenied />`):

| Module / Capability | `RESIDENT` | `ADMIN` | `DOCTOR` | `PHARMACIST` | `ROLLING_BOTIKA_STAFF` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Own Profile, QR ID, Health History, Chatbot | RW (Own) | R (All) | R (All) | R (Profile) | R (Profile) |
| Resident Registration & Masterlist | — | CRUD | R | CR | CR |
| Medicine Inventory (Masterlist & Stock-In) | R (Avail. Only) | CRUD | R + Adj. | CRUD | R + Stock Tx |
| Medicine Dispensing (FEFO) | R (Own Hist.) | CRUD | R | CRUD | CRUD |
| Health Services / Appointments | CR (Own) | CRUD | CRUD | R | R |
| Consultations | R (Own) | CRUD | CRUD | — | CRUD |
| Vaccinations | R (Own) | CRUD | CRUD | — | R |
| Rolling Botika Schedules & E-Pila Queue | R + Join Queue | CRUD | R | CRUD | CRUD |
| Announcements | R | CRUD | R | R | R |
| Inventory & Health Analytics / Reports | — | Full + Traffic | Health Analytics | Inventory Analytics | — |
| Staff & Roles, System Settings, Backups, Sync Conflicts | — | CRUD | — | — | — |

---

## 4. IDOR Protection & RA 10173 Audit Controls
1. **Strict IDOR Guard (`requireSelfResidentOrRoles`):** Whenever `req.user.role === 'RESIDENT'` accesses `/api/v1/residents/:id`, the middleware asserts `req.user.residentId === Number(req.params.id)`. Violations return `HTTP 403 IDOR_FORBIDDEN` and write an `IDOR_BLOCKED` entry to `security_audit_logs`.
2. **Unauthorized Module Guard:** Role violations return `HTTP 403 FORBIDDEN_ROLE`, write `ACCESS_DENIED_403` to `security_audit_logs`, and render the `403 — Access Denied` screen in the UI.
3. **Seeded Verification Credentials** (for local QA & automated testing — no UI role-switcher chips):
   - `admin@smilecare.demo` (`ADMIN`) / `SmileCare2026`
   - `doctor@smilecare.demo` (`DOCTOR`) / `SmileCare2026`
   - `pharmacist@smilecare.demo` (`PHARMACIST`) / `SmileCare2026`
   - `botika@smilecare.demo` (`ROLLING_BOTIKA_STAFF`) / `SmileCare2026`
   - `aj@smilecare.demo` (`RESIDENT`, Verified) / `SmileCare2026`
