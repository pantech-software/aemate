# AE Global Attendance — Role-Based Functional Documentation

| | |
|---|---|
| **Product** | AE Global Attendance (web app, installable PWA, Android/iOS app shell) |
| **Document type** | Functional specification written as personas and user stories |
| **Scope** | Every screen, action, rule and message available to each account role |
| **Source of truth** | Current code on `main` (backend `backend/src`, web `web/src`) as of 15 Dec 2026 |
| **Audience** | Business owners, HR/operations, QA, trainers, new developers |

---

## 1. How this documentation is organised

| File | What it covers |
|---|---|
| [README.md](README.md) (this file) | Product overview, roles, permission matrix, navigation map, glossary |
| [01-employee-guide.md](01-employee-guide.md) | Persona and user stories for the **Employee** role, screen by screen |
| [02-admin-guide.md](02-admin-guide.md) | Persona and user stories for the **Admin** role, screen by screen |
| [03-super-admin-guide.md](03-super-admin-guide.md) | Persona and user stories for the **Super admin** role: everything an Admin does, plus attendance correction and governance |
| [04-business-rules.md](04-business-rules.md) | Shared reference: attendance status, late marks, LOP, paid leave, payroll, notifications, security. The role guides link here instead of repeating the rules |

Each user story follows the same structure:

- **ID** (`EMP-`, `ADM-`, `SA-`) so stories can be referenced in tickets and test plans.
- **Story**: *As a … I want … so that …*
- **Acceptance criteria**: observable behaviour, written so QA can test it.
- **Rules & edge cases**: what the system refuses, and the exact message the user sees where it matters.

Each guide ends with **Observations & gaps**: places where the product behaves in a way the business may not expect, or where a back-end capability has no screen yet.

---

## 2. Product in one paragraph

AE Global Attendance records when employees arrive at and leave the office, using the phone's (or laptop's) location checked against the office's geofence. On top of attendance it runs leave requests with a monthly paid-leave balance, daily end-of-day (EOD) work reports, company holidays and announcements, offer-letter distribution, and monthly payroll that turns attendance into salary slips (PDF). The same web application is used in a browser, installed to the home screen (PWA), and wrapped by the Android/iOS app, so every channel has the same features.

---

## 3. Roles at a glance

| Role | Who it is for | How the account is created | How they sign in |
|---|---|---|---|
| **Employee** | Every staff member who punches attendance | An Admin adds them on **Employees**. The Employee ID (e.g. `AE0101`) is the login, and the first password is the Employee ID | **Employee** tab of the sign-in screen |
| **Admin** | HR / operations person who runs day-to-day attendance, leave, payroll and communication | Created automatically by the server on first start from server settings. **Exactly one** Admin account is allowed | **Admin** tab of the sign-in screen |
| **Super admin** | Owner / director / finance controller who must be able to correct records | No screen or start-up step creates it; it has to be set up directly in the database (see [03-super-admin-guide.md](03-super-admin-guide.md#1-role-definition)) | **Admin** tab of the sign-in screen |

Super admin is a strict superset of Admin. The only capability that is Super-admin-only today is **correcting an attendance record** (punch times, date, status override), which has knock-on effects on payroll.

---

## 4. Permission matrix

✅ = can do · 👁 = can view only · — = no access

### 4.1 Screens

| Screen (menu label) | Employee | Admin | Super admin |
|---|:-:|:-:|:-:|
| Sign in | ✅ | ✅ | ✅ |
| Today (punch in / out) | ✅ | — | — |
| My attendance | ✅ | — | — |
| EOD reports (own) | ✅ | — | — |
| My leave | ✅ | — | — |
| Salary slips (own) | ✅ | — | — |
| Offer letter (own) | ✅ | — | — |
| Holidays (employee view) | 👁 | — | — |
| Announcements (employee view) | 👁 | — | — |
| Notification bell | ✅ | — | — |
| Dashboard (admin) | — | ✅ | ✅ |
| Attendance (all employees) | — | 👁 | ✅ (with **Correct**) |
| Employees | — | ✅ | ✅ |
| Offer letters (admin) | — | ✅ | ✅ |
| Leave (requests + paid leave balance) | — | ✅ | ✅ |
| EOD reports (all employees) | — | ✅ | ✅ |
| Payroll | — | ✅ | ✅ |
| Holidays (admin) | — | ✅ | ✅ |
| Announcements (admin) | — | ✅ | ✅ |
| Yearly report | — | 👁 | 👁 |
| Office location | — | ✅ | ✅ |
| Change password | ✅ | ✅ | ✅ |

### 4.2 Key actions

| Action | Employee | Admin | Super admin |
|---|:-:|:-:|:-:|
| Punch in / punch out (inside office geofence) | ✅ | — | — |
| Check own location against the office | ✅ | — | — |
| Request leave / cancel own pending request | ✅ | — | — |
| Approve / reject / record / delete leave | — | ✅ | ✅ |
| Add or remove paid-leave days (balance adjustment) | — | ✅ | ✅ |
| Write, save draft, submit EOD report | ✅ | — | — |
| Edit a submitted EOD report | Same day only | Any time | Any time |
| Delete an EOD report | — | ✅ | ✅ |
| Add / edit / disable / re-enable / delete employee | — | ✅ | ✅ |
| Reset an employee's password | — | ✅ | ✅ |
| Change an employee's ID (moves all history) | — | ✅ | ✅ |
| Export monthly attendance CSV | — | ✅ | ✅ |
| **Correct attendance (times, date, status)** | — | — | ✅ |
| Generate / edit / approve / publish / unpublish / delete payroll | — | ✅ | ✅ |
| Download salary slip PDF | Own, published | Any, approved or published | Any, approved or published |
| Preview draft salary slip (watermarked) | — | ✅ | ✅ |
| Upload / delete offer letters | — | ✅ | ✅ |
| View / download offer letter | Own | Any | Any |
| Create / edit / hide / archive holidays | — | ✅ | ✅ |
| Create / schedule / publish / archive announcements | — | ✅ | ✅ |
| Set office location, radius, GPS limits, office IPs | — | ✅ | ✅ |
| Turn on phone notifications for own device | ✅ | — | — |
| Change own password | ✅ | ✅ | ✅ |

Permissions are enforced on the server for every request, not only hidden in the menu. An employee who types an admin address into the browser gets "Page not found", and the API refuses the data.

---

## 5. Navigation map

**Employee menu**: Today · My attendance · EOD reports · My leave · Salary slips · Offer letter · Holidays · Announcements · Change password · Sign out. The top bar also shows the employee's name, a **notification bell**, and a light/dark theme switch.

**Admin and Super admin menu**: Dashboard · Attendance · Employees · Offer letters · Leave · EOD reports · Payroll · Holidays · Announcements · Yearly report · Office location · Change password · Sign out. The top bar shows the name, role label ("Admin" or "Super admin") and the theme switch. Admins have no notification bell.

Common behaviour on every screen:

- **Server starting notice.** On the free hosting plan the server sleeps after about 15 minutes without traffic and takes 30–60 seconds to wake. The app starts waking it as soon as it opens, shows a countdown pop-up (or a banner on the sign-in screen), and sends sign-ins, punches and other changes once the server answers. Read-only pages refill themselves when the server is up; changes such as punches are never sent twice.
- **Install prompt.** Until the app is installed, a banner offers "Install AE Global Attendance" (one tap on Android/desktop Chrome, step-by-step instructions on iPhone). "Not now" hides it for 24 hours.
- **Confirmations** for destructive actions (delete, disable, unpublish, archive) use an in-app dialog; Escape or clicking outside cancels.
- **Messages**: green success toasts close by themselves; red errors and amber warnings stay until closed.
- **Dates and times** are always in India time (IST, `Asia/Kolkata`), whatever the device's timezone.

---

## 6. Glossary

| Term | Meaning |
|---|---|
| **Punch in / punch out** | The employee's recorded arrival / departure for the business day, accepted only inside the office geofence |
| **Geofence** | Circle around the office's saved GPS point, with a radius set by the Admin (minimum 20 m) |
| **GPS accuracy (±m)** | How precise the device says its position is. Readings worse than the office limit are refused |
| **Business day** | Calendar date in IST. A punch at 00:30 IST belongs to that new date |
| **Weekly off** | Sunday. Not a working day, never absent, never LOP |
| **Late mark** | Punch-in after 10:10 IST and up to 10:30 IST |
| **Half day** | Punch-in after 10:30 IST and up to 12:00 IST |
| **Absent · punched in late** | Punch-in after 12:00 IST: the punch is kept but the day counts as absent |
| **Incomplete / No punch-out** | A past day with a punch-in but no punch-out |
| **LOP (loss of pay)** | Days deducted from salary: absences, half of each half day, unpaid leave, late-mark penalties, days before joining / after leaving |
| **Paid leave balance** | 1 day earned per month of employment, carried forward, used by leave marked "use paid leave" |
| **EOD report** | End-of-day work summary, one per employee per date |
| **Payroll record / salary slip** | One per employee per month; moves through *Needs approval → Approved → Published* |
| **Integrity flag / "Check location"** | A punch whose location looks suspicious (same exact point as before, impossible travel, off the office network). Recorded but marked for admin review |
| **Audit log** | Permanent server record of who did what (sign-ins, corrections, payroll changes, downloads, deletions) |
