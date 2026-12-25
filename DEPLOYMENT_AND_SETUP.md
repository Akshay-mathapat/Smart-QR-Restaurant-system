# Smart QR Multi-Hotel Restaurant Platform — Deployment & Setup Guide

**Stack:** Node.js / Express + Vercel Serverless (`api/*.js`), Supabase (Postgres + Storage + RLS), Meta WhatsApp Business Cloud API (or Twilio), Hosted on Vercel.

---

## 1. Rotate Exposed Secrets (Important)
If your local `.env` previously held live Supabase keys or phone numbers and was shared or archived:
1. In **Supabase → Project Settings → API**, regenerate your `service_role` key if it was ever exposed.
2. **Never commit `.env`** to Git (`.gitignore` and `.vercelignore` exclude `.env` and `.env.*`).

---

## 2. Supabase Database & Migration
1. Open **Supabase → SQL Editor**.
2. Run [`supabase/schema.sql`](supabase/schema.sql) (on a fresh project) **or** [`supabase/migrations/001_multi_hotel.sql`](supabase/migrations/001_multi_hotel.sql) (if your base tables already exist).
   - Creates `public.hotels`, adds `hotel_id` to `menu_items`, `orders`, `waiter_calls`, `ratings`, `message_log`.
   - Backfills any existing rows into `demo-hotel`.
   - Enables **Row-Level Security (RLS)** on `hotels` (no `anon` policy) and all tenant tables (`anon` `SELECT` only on `menu_items`).
   - Creates `increment_rate_limit(p_key, p_window_seconds)` and `menu-photos` Storage bucket.

### Supabase Database Webhook (New Order WhatsApp Alerts)
1. **Database → Webhooks → Create a new hook**:
   - Table: `public.orders` | Event: **Insert**
   - URL: `https://YOUR_DOMAIN.vercel.app/api/webhooks/supabase-order`
   - Headers: `Content-Type: application/json`, `x-webhook-secret: <WEBHOOK_SECRET>`

---

## 3. Environment Variables & Public HTTPS `APP_BASE_URL`
Copy `.env.example` to `.env` locally, and add the same variables in **Vercel → Project Settings → Environment Variables**.

- **Required:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TABLE_SIGNING_SECRET`, `AUTH_TOKEN_SECRET`, `WEBHOOK_SECRET`, `CRON_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` (12+ chars), `APP_BASE_URL`.
- **Public HTTPS `APP_BASE_URL`:** Printed QR codes encode `APP_BASE_URL`. In production (`NODE_ENV=production` / Vercel), `APP_BASE_URL` **must** be a public `https://` domain (not `localhost` or `192.168.x.x`), otherwise phones outside your Wi-Fi cannot scan them.
- **First Start (`Demo Hotel`):** On first boot, the server creates **Demo Hotel** (`slug: demo-hotel`, 8 tables, sample menu). If legacy env vars (`KITCHEN_PIN`, `OWNER_USERNAME`, `OWNER_PASSWORD`) are not set, random credentials are generated and printed **once** to the server console. After first start, the `hotels` table in Supabase is the source of truth.

---

## 4. Onboarding Hotels & Printing QR Codes
1. Open `/admin` and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
2. Click **Add New Hotel**, enter its name, slug, table count (1–200), GST %, UPI ID, Wi-Fi, and Owner WhatsApp. Save the generated **Kitchen PIN** and **Owner Password** (shown once).
3. Click **🖨️ QRs** (or log in at `/owner?h=<slug>`) to print the A4 QR sheet (2×3 cards per page) or download 1024px PNGs.
4. **Rotating QRs:** In `/admin`, click **Regenerate QRs** to bump `qr_version`. Every previously printed QR for that hotel stops working immediately (within the 15 s cache window).

---

## 5. Meta WhatsApp Business Cloud API (Multi-Hotel Templates)
Because templates now include the **hotel name** as `{{1}}`, re-submit these Utility templates in **Meta WhatsApp Manager**:
1. `gk_new_order_alert` (9 vars): `[{{1}}] New Order {{2}} at {{3}}! Items: {{4}}. Subtotal: {{5}}, GST: {{6}}, Total: {{7}}. Note: {{8}}. Time: {{9}}.`
2. `gk_waiter_call_alert` (4 vars): `[{{1}}] Waiter requested at {{2}}. Reason: {{3}}. Time: {{4}}.`
3. `gk_order_paid_alert` (5 vars): `[{{1}}] Payment update for {{2}}. Amount: {{3}} via {{4}}. Time: {{5}}.`
4. `gk_daily_sales_summary` (6 vars): `[{{1}}] Daily Summary ({{2}}): Orders: {{3}}, Revenue: {{4}}, Top 5: {{5}}, Rating: {{6}}.`
5. `gk_guest_order_confirm` (4 vars): `Thank you for ordering at {{1}}! Order {{2}} for {{3}} (Total {{4}}) is sent to our kitchen.`

*(If using Twilio WhatsApp, text mode requires no template approval.)*

---

## 6. Vercel Deployment & Cron
1. Push to GitHub and import into Vercel.
2. `vercel.json` routes `/`, `/kitchen`, `/owner`, `/admin`, `/showcase` and schedules `/api/cron/daily-summary` at `30 17 * * *` UTC (11:00 PM IST).
3. Run automated smoke tests locally: `node tests/smoke.js`.
