# Deploy SMILECare as a public PWA (Render + TiDB Cloud, both free)

The result is one HTTPS link (for example `https://smilecare.onrender.com`) that serves the
installable PWA **and** its API, with one shared database, so every phone and laptop sees the
same records. That is what the competition demo and the ISO 25010 / QAT data gathering need.

Total time is about 15 minutes.

## 1. Create the database (TiDB Cloud Starter, free, MySQL-compatible)

1. Sign up at <https://tidbcloud.com>. The free Starter plan needs no credit card as long as the
   monthly **spending limit stays at 0**.
2. Create a **Starter** cluster (TiDB may create one for you on first login). Pick the region
   closest to the Philippines, for example **Singapore (ap-southeast-1)**.
3. Open the cluster and click **Connect**. Choose to connect with a general / connection-string
   option, click **Generate password** (save it somewhere safe), and copy the connection string.
   It looks like:

   ```
   mysql://3xYz.root:PASSWORD@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/test
   ```
4. Change the database name at the end from `/test` to `/smilecare`. The server creates it on first start.

You do not need to download a certificate: the server turns on encrypted, verified TLS for TiDB Cloud automatically.

## 2. Create the web app (Render, free plan)

1. Sign up at <https://render.com> with your GitHub account and allow access to the `SMILECARE_FINAL` repository.
2. **New → Blueprint**, pick `SMILECARE_FINAL`. Render reads `render.yaml` and proposes one free web service, **smilecare**.
3. When it asks for the secret values:
   - `DATABASE_URL`: paste the TiDB connection string from step 1 (ending in `/smilecare`)
   - `ANTHROPIC_API_KEY`: optional; leave empty to use the built-in assistant answers
4. Click **Apply**. The first build takes about 5 minutes.

On first start the server creates the database and tables, loads the Taytay demo data, and stores
the Web Push keys in the database, so nothing else needs to be run.

## 3. Open and install

Open the `https://….onrender.com` link Render shows.

- **Android / desktop Chrome or Edge**: tap **Install** on the blue banner (or the install icon in the address bar).
- **iPhone / iPad (Safari)**: **Share → Add to Home Screen**.

Demo sign-ins (password `SmileCare2026`): `aj@smilecare.demo` (resident), `admin@smilecare.demo`,
`doctor@smilecare.demo`, `pharmacist@smilecare.demo`, `botika@smilecare.demo`.

## Updating

Every push to the `redesign/soft-blue-ui` branch redeploys automatically. Installed apps show
**"New SMILECare Version Available"**; tap **Update & Reload**.

## Good to know

- **Free plan sleep**: Render's free web services sleep after 15 minutes without visitors; the
  next visit takes about a minute to wake it. A paid instance stays awake.
- **Database triggers**: TiDB does not support triggers, so the optional engine-level ledger
  triggers (`002_immutable_ledger_triggers.sql`) are skipped with a warning in the logs. The
  inventory ledger is still append-only in the application code (no update/delete routes).
- **Free limits**: TiDB Starter's free monthly allowance is far more than a demo and a QAT
  survey need. If it is ever used up, the database slows down until the next month instead of
  charging you, as long as the spending limit stays at 0.
- **Render card check**: Render may ask for a card to verify your account; the free plan is not charged.
- **Change the demo passwords** before using real patient data. This deployment loads demo
  accounts on an empty database; set `AUTO_SEED=false` to skip that.
