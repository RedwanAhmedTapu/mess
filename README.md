# Mess Management System

Next.js 15 (App Router, TypeScript strict) · MongoDB Atlas · Firebase Auth · Resend · ExcelJS · Tailwind · Vercel.

Meals ON/OFF with standing defaults & cutoff, per-member points, guest meals, next-month auto-planning, Daily Meal Board (who is ON/OFF + guests per session), monthly meal sheet + Excel, member profiles & Plus/Minus monthly statements, Meal Pool + shared mess fund, expenses, simple buyer-submitted bazar entries (with optional itemized breakdown & buyer credit), audit log, notifications (in-app + email), storage monitor & old-month Data Cleanup, English/Bangla.

---

## 1. Credentials you need (all free tier)

| # | Service | What you create | Env variables |
|---|---|---|---|
| 1 | **MongoDB Atlas** (M0 free) | Cluster + database user + network access | `MONGODB_URI`, `MONGODB_DB_NAME` |
| 2 | **Firebase** (Spark/free) | Project + Web app + Service account | `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` |
| 3 | **Google OAuth client** (for One Tap) | Web client ID (already created by Firebase Google sign-in) | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` |
| 4 | **Resend** (free) | API key (+ verified domain) | `RESEND_API_KEY`, `EMAIL_FROM` |
| 5 | Your own values | Root admin + cron secret | `ROOT_ADMIN_UID`, `CRON_SECRET` |

### 1.1 MongoDB Atlas
1. Create a free **M0** cluster at https://cloud.mongodb.com.
2. *Database Access* → add a user with **readWrite on one database only** (not "Atlas admin"). Use a long random password.
3. *Network Access* → for local development add **your current IP**.
   For Vercel Hobby, functions have **no fixed outbound IP**, so Atlas must allow `0.0.0.0/0`. Risk assessment: the cluster is protected only by the DB user's password + TLS. Mitigate by using a strong unique password, a least-privilege user, never reusing it, and rotating it if leaked. If you later move to Vercel Pro/Secure Compute or Atlas Private Link, restrict the IP list.
4. *Connect → Drivers* → copy the `mongodb+srv://…` string into `MONGODB_URI`. URL-encode special characters in the password.
5. `MONGODB_DB_NAME=mess_management` (any name). M0 is a replica set, so the multi-document transactions this app uses work.

### 1.2 Firebase
1. https://console.firebase.google.com → **Add project**.
2. *Authentication → Sign-in method* → enable **Google** and **Email/Password**.
3. *Authentication → Settings → Authorized domains* → add `localhost` (present by default) and your Vercel domain (e.g. `your-app.vercel.app`) and any custom domain.
4. *Project settings → General → Your apps → Web app (`</>`)* → copy `apiKey`, `authDomain`, `projectId`, `appId` into the four `NEXT_PUBLIC_FIREBASE_*` variables.
5. *Project settings → Service accounts → Generate new private key* → from the JSON:
   - `project_id` → `FIREBASE_PROJECT_ID`
   - `client_email` → `FIREBASE_CLIENT_EMAIL`
   - `private_key` → `FIREBASE_PRIVATE_KEY` (keep the quotes and the `\n` sequences exactly)
   **Never commit this file or expose it to the browser.**

### 1.3 Google One Tap client ID
*Authentication → Sign-in method → Google → Web SDK configuration → Web client ID* → `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
Then in https://console.cloud.google.com → *APIs & Services → Credentials* → open that **Web client** → add **Authorized JavaScript origins**: `http://localhost:3000` and your production URL. If One Tap is blocked/unavailable, the **Continue with Google** button is the fallback.

### 1.4 Resend
1. https://resend.com → create an API key → `RESEND_API_KEY`.
2. Without a verified domain, Resend only delivers to **your own account email**. To email all members, verify a domain (*Domains → Add domain*, add the DNS records) and set `EMAIL_FROM="Mess Manager <noreply@yourdomain.com>"`.
3. If email isn't configured or fails, the in-app notification is still saved and the email is retried (Reports → "Retry failed emails", plus a daily cron).

### 1.5 Root Admin and cron secret
- `ROOT_ADMIN_UID` = the **Firebase UID** of the permanent Root Admin account (see first-run below).
- `ROOT_ADMIN_EMAIL` (optional) = extra check: the root UID only counts as Root if the email also matches.
- `CRON_SECRET` = any long random string (`openssl rand -hex 32`). Vercel sends it as `Authorization: Bearer …` to the daily cron.

---

## 2. Run locally

```bash
npm install
cp .env.example .env.local        # fill in the values from section 1
```

**Root Admin bootstrap (chicken-and-egg):** the UID exists only after the first sign-in.
1. Put a placeholder in `.env.local`: `ROOT_ADMIN_UID=pending`.
2. `npm run setup:root` (creates indexes + settings document), optionally `npm run seed:bazar` (the catalog is also seeded automatically on first use).
3. `npm run dev` → open http://localhost:3000 → **Continue with Google** using the account that should be Root Admin.
4. Firebase Console → *Authentication → Users* → copy that user's **User UID**.
5. Set `ROOT_ADMIN_UID=<that uid>` (and optionally `ROOT_ADMIN_EMAIL`), restart `npm run dev`. That account now has Root access.
6. In **Settings → Manager**, appoint a Manager. Members register themselves via **Create account** (email + verification link) or Google.

Useful commands:

```bash
npm run typecheck     # tsc strict
npm run lint
npm test              # unit + security tests (vitest)
npm run build && npm start
npm run test:e2e      # Playwright (needs a running server; set E2E_BASE_URL)
```

---

## 3. Deploy to Vercel (Hobby)

1. Push to GitHub (`.env*` files are git-ignored).
2. https://vercel.com → **Add New → Project** → import the repo (framework: Next.js, defaults are fine).
3. *Settings → Environment Variables* → add **every** variable from `.env.example` (Production), including the real `ROOT_ADMIN_UID` and `NEXT_PUBLIC_APP_URL=https://your-app.vercel.app`.
4. Deploy. `vercel.json` registers one daily cron (`/api/cron/notifications`, Hobby allows once per day).
5. Add the Vercel domain to **Firebase authorized domains** and to the **Google OAuth authorized JavaScript origins** (section 1.2/1.3), and allow Atlas network access (section 1.1).
6. Run `npm run setup:root` once locally against the production `MONGODB_URI` (or just open the app; indexes are created automatically on first request).

### Backups
Atlas M0 has no automated backups. Periodically run `mongodump --uri "$MONGODB_URI" --db mess_management` (MongoDB Database Tools), or export collections from Atlas. Finalized months also keep their own frozen summaries in `monthly_reports`.

---

## 4. How the important rules work

- **Money** is stored as integer poisha; **meal points** as integer hundredths; **bazar quantities** as integer thousandths. No floating-point arithmetic for money.
- **Standing meal status & cutoff:** A member's session status resolves in order: explicit per-date exception (`meal_entries`) → latest standing rule (`member_meal_defaults` with `effectiveFrom <= date`) → mess default (`settings.defaultMeal`). Standing changes carry forward indefinitely until changed again. Cutoff (default: opens previous day 21:00, closes 06:00, `Asia/Dhaka`) is enforced on the server, plus `nextMonthPlanningTime` (default `20:30` on the last day of the month) opens the whole next month for member planning.
- **Per-member points & guest meals:** Session points resolve in order: member daily override → member point profile (e.g. rice-only) → date-specific global → monthly default → mess default. Verified members can add/edit `guest_meals` (0–20 per session) inside the editable window or send `guest_requests` outside it; guest points use global date points (or `settings.guestPoints`) and are charged directly to the host.
- **Meal charge & Monthly Statements:** Charge = Σ(day points × applicable rate), rounded half-up **once per member per month**. Balance = deposits + refunds + adjustments − other dues − meal charges. Finalized months use frozen summaries; open months are live estimates. Members have `/profile` (and staff can inspect `/members/[uid]`) plus Plus/Minus monthly statements (with Excel export `Mess_Statement_<Month>_<Year>.xlsx`).
- **Payments / expenses / fund** are append-only: corrections are reversals/voids, never edits. Every money-creating request carries a `clientRequestId`, so double-clicks never create duplicates.
- **Two separate money pools:**
  - **Meal Pool** (derived view, never duplicated): **IN** = non-reversed member deposits (`member_payments`); **OUT** = approved `bazar_entries`. Carries over cumulatively across months (`remaining = carryOver + depositsThisMonth − approvedBazarThisMonth`). Suggests the final monthly meal rate as `round-half-up(approvedBazar × 100 / totalPointsHundredths)`.
  - **Mess Fund** (non-bazar only): **IN** = opening balance, separate fund contributions, and general income; **OUT** = non-bazar expenses (utilities, rent, repairs, etc.). Member deposits do not flow into the Mess Fund, and bazar approval deducts from the Meal Pool only (never creating a `fund_transactions` entry).
- **Bazar workflow:** Any verified member submits a `bazar_entries` record (date, required total, optional itemized breakdown). Manager/Root approves, rejects, or voids approved entries. When `settings.bazarBuyerCredit` is `true`, approving credits the buyer's personal balance once (`bazar:<id>`) and voiding reverses it (`bazar_void:<id>`). Legacy approved `bazar_lists` can be converted idempotently via `npx tsx scripts/migrate-bazar-entries.ts --apply`.
- **Roles** are derived on the server (`ROOT_ADMIN_UID` env, or the manager stored in settings); nothing the browser sends can change a role.
- **Audit log** is append-only (no update/delete code path, except updating the data.purge job entry status and optional Root-only month purge); secrets are redacted.
- **Data cleanup (Root Admin only):** Finalized months strictly older than the previous month (MIN_KEEP_MONTHS = 2) with no pending bazar lists or meal requests can be purged in **Reports -> Data cleanup** after downloading a mandatory gzip backup (.json.gz). Before deletion, each member balance, the Meal Pool closing balance, and the Mess Fund month net are folded into single archive entries so all balances remain exact, and post-purge verification checks every balance to 0 poisha difference. Purged months remain read-only summaries in monthly_reports and purged_months.
- **Notifications** are stored in the same transaction as the financial change; emails are sent after commit and retried on failure.

## 5. Known limits

- No receipt/logo file upload (no storage service is configured); a reference/URL can be stored instead.
- The rate limiter is per serverless instance (best effort, no Redis by design).
- Low-balance alerts fire after financial changes and in the daily cron, once per level per member per month.
- Multi-document transactions require a replica set (Atlas M0 is one). A standalone local `mongod` will not work for payments, bazar and manager changes.

## 6. Freeing database space

MongoDB Atlas M0 provides 512 MB of storage. When usage grows:

1. Open **Reports -> Data cleanup** (visible only to the **Root Admin**).
2. Review eligible months (finalized, strictly older than the current and previous month, with no draft/published/submitted bazar lists or pending meal requests).
3. Click **Step 1: Download backup** to export a gzip-compressed JSON archive (Mess_Backup_<months>.json.gz). Keep this file safe — the app issues a 30-minute backup token when streaming finishes, but cannot verify where you saved the file.
4. Click **Step 2: Delete selected months**, enter a reason, optionally choose whether to also delete audit logs from those months (default OFF), and type the exact confirmation phrase (DELETE YYYY-MM, ...).
5. The cleanup folds each month into single archive entries for member balances, Meal Pool carry-over, and Mess Fund (note: per-category fund/expense history for purged months is no longer available), deletes detailed records in resumable chunks, and verifies all balances match before marking the month complete.
