# SMILECare Backend Scalability & Real Traffic Analytics

---

## 1. Database & Query Scalability
- **Connection Pooling (`server/src/db.ts`):** `mysql2/promise` pool tuned with `connectionLimit = 20`, `queueLimit = 100`, `enableKeepAlive = true`, and graceful `SIGTERM`/`SIGINT` pool draining.
- **Composite Indexes (`001_initial_schema.sql`):**
  - `idx_batches_med_expiry (medicine_id, status, expiry_date)` — accelerates FEFO `ORDER BY expiry_date ASC` locking.
  - `idx_ledger_med_created (medicine_id, created_at)` — accelerates stock card & 30-day velocity queries.
  - `idx_residents_barangay (barangay, verification_status)` — accelerates barangay masterlist & demographic analytics.
  - `idx_queue_date_status (queue_date, status, priority_lane)` — accelerates real-time E-Pila ticket sorting.
  - `idx_metrics_bucket (bucket_minute, route_template)` — accelerates time-series traffic queries.
- **Zero N+1 Queries & Pagination:** List endpoints (`residents`, `dispensing`, `inventory/ledger`, `consultations`, `vaccinations`) use `LIMIT ? OFFSET ?` and batch `JOIN` / `GROUP BY` queries rather than per-row loops.

---

## 2. Caching & Transport Optimization
- **HTTP Compression & ETag:** `compression()` (`gzip`/`brotli`) + strong `ETag` + `Cache-Control: public, max-age=30, stale-while-revalidate=60` on public read endpoints.
- **Dual-Backend `CacheService` (`server/src/services/cacheService.ts`):**
  - Automatically connects to **Redis** when `REDIS_URL` is configured.
  - Automatically degrades to a bounded **500-key In-Memory LRU Cache** when Redis is absent or unreachable.
  - Write endpoints (`stock-in`, `dispensing`, `schedules`, `announcements`) immediately call `cacheService.invalidatePrefix(...)` so residents never see stale availability after stock changes.
- **Tiered Rate Limiting (`express-rate-limit`):**
  - `/api/v1/auth/*`: 80 req / 15 min per IP (brute-force protection).
  - `/api/v1/chatbot/*`: 25 req / min per IP (LLM cost & abuse protection).
  - `/api/v1/*`: 600 req / min per IP.

---

## 3. Real Backend Traffic & Runtime Telemetry
1. **Request Instrumentation (`telemetryMiddleware`):** Captures high-resolution `process.hrtime.bigint()` latency (`ms`), normalized `route_template`, HTTP method, `2xx`/`4xx`/`5xx` class, and authenticated `user.role` on every `/api/*` request, plus rolling 10s/60s **RPS**.
2. **Runtime Sampler:** Samples Node.js event-loop lag (`monitorEventLoopDelay` mean & `p99`), V8 heap/RSS memory, OS CPU load, active unrevoked `refresh_tokens`, and MySQL pool `active`/`idle`/`queued` connections.
3. **1-Minute MySQL Buckets (`api_traffic_metrics`):** Flushed every 10 seconds using `ON DUPLICATE KEY UPDATE` with automatic 14-day retention pruning.
4. **Admin Endpoints & Dashboard:**
   - `GET /api/v1/admin/analytics/traffic?range=1h|24h|7d` powers **Admin → Analytics & Reports → System & Traffic Health**.
   - `GET /api/v1/metrics` exposes Prometheus `0.0.4` text format metrics (`smilecare_http_requests_total`, `smilecare_live_rps`, `smilecare_nodejs_eventloop_lag_ms`, `smilecare_mysql_pool_connections`).

---

## 4. Running & Interpreting `k6` Load Tests

```bash
k6 run -e BASE_URL=http://localhost:4000 loadtests/smilecare-load.js
```

### Scenarios Simulated
1. **`taytay_residents` (Ramping up to 80 concurrent VUs):** Continuously browses `/schedules/public`, `/inventory/availability`, `/schedules/queue`, and `/announcements`.
2. **`rolling_botika_tablets` (6 constant VUs):** Authenticates as `ROLLING_BOTIKA_STAFF` and pushes concurrent SHA-256 signed `DELTA_STOCK_IN` sync batches to `/api/v1/sync/batch`.

### Pass Criteria
- `http_req_duration`: `p(95) < 500ms` and `p(99) < 1000ms`
- `http_req_failed`: `< 2%` error rate
- Zero deadlocks or negative batch balances in `medicine_batches` and `inventory_ledger`.
