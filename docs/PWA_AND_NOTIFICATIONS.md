# SMILECare PWA, Workbox Caching & Real Web Push / SMS Guide

---

## 1. Web App Manifest (`manifest.webmanifest`)
Configured in [`vite.config.ts`](../vite.config.ts) via `vite-plugin-pwa` (`injectManifest` strategy):
- **`name`**: `"SMILECare — Taytay Rolling Botika"`
- **`short_name`**: `"SMILECare"`
- **`display`**: `"standalone"`
- **`orientation`**: `"any"`
- **`theme_color`**: `"#0F4C81"` (Primary Municipal Blue)
- **`background_color`**: `"#F8FAFC"` (Clinical Surface White)
- **Icons**: `192×192`, `512×512`, and `512×512` `maskable` variants derived from the official SMILECare medical capsule brand mark (zero dental imagery).
- **App Shortcuts**:
  1. **My QR ID** (`/#my-profile`)
  2. **Rolling Botika Schedule** (`/#my-schedule`)
  3. **E-Pila Queue** (`/#my-booking`)

---

## 2. Workbox Service Worker Caching Rules (`src/sw.ts`)
| Resource Class | Strategy | Cache Name | Expiration / Timeout |
| :--- | :--- | :--- | :--- |
| App Shell (`index.html`, JS, CSS, bundled WebP/PNG/SVG) | `precacheAndRoute` | Workbox Precache | Versioned per build |
| Public Schedules, Weather, Announcements, Medicine Availability | `StaleWhileRevalidate` | `smilecare-public-swr-v2` | Max 60 entries, 7 days |
| Operational API GETs (Inventory, Residents, Queue, Dispensing, Clinical) | `NetworkFirst` | `smilecare-operational-api-v2` | **3s timeout**, fallback to cache + Dexie IndexedDB; wiped on logout |
| Static Healthcare Images, Icons & Fonts | `CacheFirst` | `smilecare-static-media-v2` | Max 100 entries, 30 days |

---

## 3. Real Web Push Notifications (`web-push` + VAPID)

### 3.1 Generating VAPID Keys
```bash
cd server
npm run generate:vapid
```
Place the output in `.env`:
```env
VAPID_SUBJECT=mailto:mho-it@taytayrizal.gov.ph
VAPID_PUBLIC_KEY=BLa-...
VAPID_PRIVATE_KEY=...
```

### 3.2 Subscription & Delivery Flow
1. Frontend calls `GET /api/v1/notifications/vapid-public-key`, converts the Base64URL key to `Uint8Array`, and calls `serviceWorkerRegistration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`.
2. Subscription (`endpoint`, `p256dh`, `auth`) is stored in MySQL `push_subscriptions` via `POST /api/v1/notifications/subscribe`.
3. Automated backend triggers (`NotificationService.dispatch`) persist in `notifications` AND push real RFC 8292 encrypted payloads to active browser subscriptions (automatically cleaning up expired `404`/`410` endpoints):
   - **Residents:** E-Pila ticket called (`Now Serving`), turn approaching ($\le 2$ ahead), appointment status updates, Rolling Botika scheduled in their barangay, new MHO announcements.
   - **Pharmacists / Admins:** Every stock deduction/addition (`STOCK_MOVEMENT`), low-stock threshold breach (`LOW_STOCK`), 90/60/30-day FEFO near-expiry alerts (`NEAR_EXPIRY`), and offline sync conflicts (`SYNC_CONFLICT`).
4. Clicking an OS notification triggers `notificationclick` in `src/sw.ts`, focusing an open SMILECare window or opening the exact deep-link route (`/#dispensing`, `/#inventory`, `/#my-booking`, `/#sync-conflicts`).

---

## 4. Modular Philippine SMS Gateway Adapter (`SmsService`)
Configured via `.env` (`server/src/services/smsService.ts`):
- `SMS_PROVIDER=semaphore` (`SMS_API_KEY`, `SMS_SENDER_NAME=TAYTAYMHO`): Sends live SMS alerts via Semaphore Philippines API (`https://api.semaphore.co/api/v4/messages`).
- `SMS_PROVIDER=webhook` (`SMS_WEBHOOK_URL`): Posts normalized `+639XXXXXXXXX` E.164 payloads to a custom municipal telecom gateway.
- `SMS_PROVIDER=console` (default): Records audited dispatches in memory without external carrier charges during development/testing.
