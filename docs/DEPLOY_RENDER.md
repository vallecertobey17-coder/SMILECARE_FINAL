# Deploy SMILECare as a public PWA (Render + free MySQL)

The result is one HTTPS link (for example `https://smilecare.onrender.com`) that serves the
installable PWA **and** its API. Phones and computers can install it from that link.

Everything here is free. Total time is about 15 minutes.

## 1. Create the database (Aiven, free MySQL)

1. Sign up at <https://console.aiven.io> (no credit card needed for the free plan).
2. **Create service → MySQL → Free plan**, pick the region closest to the Philippines that is offered, and create it.
3. Wait until the service shows **Running**, then on its **Overview** page copy:
   - **Service URI**: looks like `mysql://avnadmin:…@mysql-xxxx.aivencloud.com:12345/defaultdb?ssl-mode=REQUIRED`
   - **CA certificate**: click *Show* / *Download* and copy the whole text, including
     `-----BEGIN CERTIFICATE-----` and `-----END CERTIFICATE-----`.

Any MySQL 8 provider works the same way; you only need its connection URL.

## 2. Create the web app (Render)

1. Sign up at <https://render.com> with your GitHub account and allow access to the `SMILECARE_FINAL` repository.
2. **New → Blueprint**, pick `SMILECARE_FINAL`. Render reads `render.yaml` and proposes one web service, **smilecare**.
3. It asks for the values marked secret:
   - `DATABASE_URL`: paste the Aiven **Service URI**
   - `DB_SSL_CA`: paste the Aiven **CA certificate**
   - `ANTHROPIC_API_KEY`: optional; leave empty to use the built-in assistant answers
4. Click **Apply**. The first build takes about 5 minutes.

On first start the server creates all tables, loads the Taytay demo data, and stores the
Web Push keys in the database, so nothing else needs to be run.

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
- **Database triggers**: hosted MySQL plans usually do not allow the optional ledger triggers
  (`002_immutable_ledger_triggers.sql`). The server logs a warning and continues; the inventory
  ledger is still append-only in the application code.
- **Change the demo passwords** before using real patient data. This deployment loads demo
  accounts on an empty database; set `AUTO_SEED=false` to skip that.
