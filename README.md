# AE Global Attendance

Attendance, leave, EOD reporting and payroll for AE Global. One web app (React PWA) is used in the browser, installed to the home screen, and wrapped by the Android/iOS app, so all three always have the same features.

| Part | Folder | Hosting |
| --- | --- | --- |
| API (Express + MongoDB) | `backend/` | Render (or `docker compose`) |
| Web app / PWA | `web/` | Vercel |
| Mobile app (Expo WebView shell) | `mobile/` | EAS Build |

## Local development

1. Copy `.env.example` to `backend/.env` and fill in real values (JWT secrets: 32+ random characters each, different).
2. Start MongoDB, then `npm install` in the repo root.
3. `npm run dev:backend` and `npm run dev:web` (web: http://localhost:5173).
4. Tests: `npm test --workspace backend` and `npm test --workspace web`.

## Deploying

**API (Render or any Node 22 host)** — build `npm install && npm run build` in `backend/`, start `npm start`. Required settings:

- `NODE_ENV=production`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`
- `WEB_ORIGIN` — the web app address(es), comma-separated (e.g. `https://attendance.example.com`)
- `ADMIN_LOGIN_ID`, and `ADMIN_PASSWORD` for the **first** start only (the server refuses to create an admin without it). After the first sign-in, change the password in the app and remove `ADMIN_PASSWORD`.
- `TRUST_PROXY_HOPS=1` behind Render/a load balancer; `0` when the API is exposed directly (the compose file sets 0).
- Optional: `APP_TIMEZONE` (default `Asia/Kolkata`), `OFFICE_DEFAULT_*`, `PAID_LEAVE_START_MONTH` (YYYY-MM, default `2026-12`).

`GET /health` returns 200 only once start-up has finished and the database is connected (503 with `"status":"starting"` before that). Every response carries an `x-request-id`, which also appears in the server logs.

**Sleeping server (Render free plan)** — a free Render instance sleeps after 15 minutes without traffic, and the next request waits 30–60 s while it starts (scheduled announcement notifications also wait until something wakes it). The fix for production is a paid instance (Render *Starter*), which never sleeps. On the free plan, the web app keeps the wait short and visible: it wakes the server the moment it opens or comes back to the foreground (so start-up overlaps with typing a password or finding a GPS position), sends sign-ins, punches and other changes once the server answers, and shows a countdown with a progress bar meanwhile: a "Server is starting, please wait" pop-up on signed-in screens (an app reopened after a quiet period; it can be sent to the background), and a banner on the sign-in screen so people can type their password meanwhile. If a page's data request fails while the server starts, it is repeated once the server is up, so the page fills in without a reload (changes such as punches are never repeated). The countdown uses how long the last start-up took on that device.

**Docker** — `docker compose up -d --build` runs MongoDB (not exposed to the host, with a health check) and the API on port 5000.

**Web (Vercel)** — project root `web/`, build `npm run build`, output `dist`, env `VITE_API_URL=https://<api-host>/api`. `web/vercel.json` adds security headers; **if the API address changes, update `connect-src` in that file's Content-Security-Policy.**

**Mobile (EAS)** — set `EXPO_PUBLIC_WEB_URL` in `mobile/eas.json`, then `eas build -p android --profile production`. Bump `version` / `android.versionCode` in `mobile/app.json` for every store release.

**Backups** — use MongoDB Atlas scheduled backups (or `mongodump` on a schedule for self-hosted MongoDB) and test a restore before go-live.

## How attendance and payroll work

- **Punching** is checked on the server against the office location: within the office radius, and with a GPS accuracy at or below the office limit (phones and laptops have separate limits, set on the Office location page). Writes are conditional, so a double tap cannot create two punches. After a punch the button ignores taps for a moment, a punch-out within an hour of the punch-in asks "Punch out now?", and the server refuses a punch-out within 2 minutes of the punch-in (a hurried second tap), so one tap too many never punches straight out again. If the answer to a punch is lost (connection dropped), the app asks the server whether it was saved instead of guessing.
- **Status** comes from the punch-in time (IST): after 10:10 late, after 10:30 half day, after 12:00 absent. The punch is still recorded; the app says so when punching in, and such days read "Absent · punched in late". Three late marks in a month cost half a day, four cost a full day.
- **Corrections** (super admin) are audited with before/after values. A status chosen by the super admin overrides the automatic one; "Automatic" keeps the time-based rule. Corrections and approved-leave changes send any generated/approved/published payroll for that month back to "Needs approval".
- **Paid leave**: every employee earns 1 paid leave day per month they are employed, and unused days carry forward. When applying, the employee (or an admin recording leave) chooses whether to **use paid leave**; the form shows how many paid days are left for that month. Leave that uses paid leave takes it from the balance, earliest day first, and days beyond the balance are LOP; leave without it is LOP and keeps the balance. Pending requests that use paid leave hold their days, and the server rechecks the balance on save. Leave recorded before this choice existed (and days a super admin marks On leave) uses the balance automatically. Admins and super admins see every employee's balance on the Leave page; employees see theirs on My leave. The rule applies from `PAID_LEAVE_START_MONTH` (default `2026-12`); earlier months keep the old rule (all non-unpaid leave paid). Changing approved leave sends payroll for that month **and every later month** back to "Needs approval", because the balance carries forward.
- **Payroll** = monthly gross ÷ calendar days × (calendar days − LOP days) − deductions. Days before the joining date or after the leaving date (set when an employee is disabled) are LOP. Payroll can only be generated once a month has finished.
- **Employee IDs** that still have history (attendance, leave, EOD, payroll) cannot be given to a new person; disable employees who leave instead of deleting them.
- Dates follow `APP_TIMEZONE` everywhere (attendance days, EOD dates, payroll months, CSV exports).

## Accounts and sessions

- A new employee's password is their Employee ID; they can change it from Change password (minimum 8 characters, not the login ID).
- Changing or resetting a password, or disabling an account, signs it out on every device immediately.
- Passwords are hashed with argon2id at OWASP's recommended setting (19 MiB, 2 passes). Hashes made with older settings still work and are upgraded on the person's next sign-in.
- Rate limits count failed sign-ins per account and per network, and API traffic per user, so an office sharing one Wi-Fi IP is not locked out.

## Limits to be aware of

- GPS readings come from the employee's device; location-only attendance cannot fully stop a determined person from faking their location. What the app does about it:
  - **Android app**: the app reads the position itself, and Android says when it comes from a fake GPS app; those punches are refused. This needs a new app build (`eas build`); older builds and the browser keep working without this check.
  - **Marked for review** ("Check location" on the Attendance page, never shown to the employee): exactly the same GPS point as an earlier day (real GPS always varies slightly), an impossible jump from the previous location, and, when the office internet address is set on the Office location page, a punch sent from another connection (e.g. mobile data). Marked punches are still recorded. Laptops have no GPS chip, so their location comes from Wi-Fi.
- Face/liveness verification is not active (the `biometric/` service is not deployed and its API routes have been removed).

## Phone notifications (announcements)

When an announcement goes live (published now, or at its scheduled time) every targeted employee gets a phone notification; tapping it opens the announcement. Each announcement is sent once. Employees turn notifications on from the bell or the Announcements page; signing out stops them on that device.

- **Installed web app / browser** (Android, desktop, and iPhone when the app is added to the Home Screen, iOS 16.4+): set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on the API. Generate the pair once with `npx web-push generate-vapid-keys` and keep it: a new pair makes every phone turn notifications on again.
- **Mobile app (Expo)**: run `eas init` in `mobile/` once (adds the project id), add Android push credentials with `eas credentials` (Firebase FCM v1 key), and build again with `eas build`. iOS push keys are created by EAS during the build.

## Offer letters

Admins upload an employee's offer letter from **Offer letters** (PDF only, up to 5 MB; the server checks the file really is a PDF). The employee is notified straight away: a phone notification (same setup as announcements above) and an item in the in-app bell. They view or download it from **Offer letter**. An employee only ever sees their own letters.

- The admin list shows, per letter, whether the employee has seen it and when they first downloaded it, and whether the phone notification reached a device.
- Uploads, views, downloads and deletions are in the audit log (with the file's SHA-256, so a deleted letter can still be identified).
- Files are stored in MongoDB, not on the API server's disk (Render's disk is wiped on every deploy). Nothing extra to configure; include them in your database backups as usual.
- Letters move with the employee when their Employee ID is changed, and an ID whose (removed) employee still has offer letters cannot be given to a new person.
