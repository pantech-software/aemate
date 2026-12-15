# Employee Guide — Persona and User Stories

Role: **Employee** · Sign-in tab: **Employee** · Story prefix: **EMP**

Back to the [index](README.md) · Rules referenced as **BR-x.y** are in [04-business-rules.md](04-business-rules.md).

---

## 1. Role definition

An Employee account belongs to one staff member and is tied to their **Employee ID** (for example `AE0101`). It can only see and change that person's own data: their attendance, leave, EOD reports, salary slips and offer letters. It can read company holidays and announcements meant for them. It cannot see any other employee's data and has no admin screens.

| Attribute | Value |
|---|---|
| Created by | Admin, on **Employees → Add employee** |
| Login ID | Employee ID (not case-sensitive when typed) |
| First password | The Employee ID itself |
| Can be disabled by | Admin or Super admin (signs out every device at once) |
| Devices | Browser, installed web app (PWA), Android/iOS app |

---

## 2. Persona

> **Priya Sharma — Student Counsellor, Kolkata office**
>
> | | |
> |---|---|
> | Age / tech comfort | 26 · uses her Android phone for everything, rarely opens a laptop at work |
> | Working day | Arrives around 10:00, meets students, calls agents, sends applications, leaves around 18:30 |
> | Goals | Punch in within seconds of reaching the office; never lose a day's pay to a punch that "didn't go through"; know how much paid leave she has before asking for a day off; get her salary slip without emailing HR |
> | Frustrations | Weak GPS inside the building; the app taking a minute to respond first thing in the morning; not knowing whether her leave was approved |
> | Context | Shares office Wi-Fi with 20 colleagues; sometimes on mobile data; sometimes forgets to punch out |
>
> **What success looks like for Priya:** she opens the app at the door, taps **Punch in**, sees "Punched in at 9:58. Recorded.", and does not think about attendance again until she leaves.

Secondary persona: **Rahul, Operations Executive** — works partly from a laptop at his desk, so he punches from the browser on Windows, where location comes from Wi-Fi rather than GPS (BR-2.6).

---

## 3. Journey overview

```mermaid
flowchart LR
  A[Sign in with Employee ID] --> B[Today: Punch in]
  B --> C[Work]
  C --> D[EOD reports: write & submit]
  D --> E[Today: Punch out]
  E --> F{Need time off?}
  F -->|yes| G[My leave: request]
  G --> H[Bell: decision visible in My leave]
  E --> I[Month end]
  I --> J[Bell: Salary slip ready]
  J --> K[Salary slips: download PDF]
```

---

## 4. User stories by screen

### 4.1 Sign in

**EMP-01 · Sign in with my Employee ID**
*As an employee, I want to sign in with my Employee ID and password, so that I can reach my own attendance and documents.*

Acceptance criteria
- The sign-in screen opens on the **Employee** tab with fields *Employee ID* and *Password* and the hint "First time signing in? Your password is your Employee ID."
- The ID can be typed in any case and with stray spaces; it is cleaned and upper-cased before sending.
- An ID that does not look like letters + digits is stopped in the app: "Enter your Employee ID, for example AE0101. Admins: use the Admin tab."
- Wrong ID or password, or a disabled account: "Incorrect employee ID or password." (no hint which one was wrong).
- On success the app always opens on **Today**, even if a previous user left another page in the address bar.
- The password field has a show/hide eye button.

Rules & edge cases
- After 10 failed attempts on one account within 15 minutes, further attempts are blocked for the rest of that window (BR-10.6).
- If the server is waking up, a banner with a countdown shows and the button reads "Starting the server…". Priya can keep typing meanwhile.
- "Forgot your password? Ask your admin to reset it." There is no self-service reset (BR-10.8).

**EMP-02 · Stay signed in**
*As an employee, I want the app to keep me signed in on my phone, so that punching takes one tap.*

Acceptance criteria
- The session refreshes itself in the background for up to 7 days of inactivity (BR-10.4).
- If an admin disables the account or resets the password, the next action signs the employee out with "Your session is no longer valid. Please sign in again."
- Signing in on another tab or window updates every open tab.

**EMP-03 · Sign out**
*As an employee, I want to sign out of a shared device, so that nobody else can punch or read my data.*

Acceptance criteria
- **Sign out** at the bottom of the menu asks "Sign out?" with "You will need to sign in again to use AE Global Attendance on this device."
- Signing out also stops phone notifications on that device (BR-11.3).

---

### 4.2 Today (home screen)

What the screen shows: a greeting with first name, today's date, Employee ID and designation; the **punch card** (status, punch-in, punch-out, working time, the big Punch button, GPS status line); the **Office location** card; and **Last 7 days**.

**EMP-04 · Punch in when I arrive**
*As an employee, I want to punch in with one tap when I reach the office, so that my arrival time is recorded accurately.*

Acceptance criteria
- Before the first punch the status reads **Not punched in** — "Punch in when you reach the office."
- While the screen is visible, the phone keeps a GPS fix warm; the line under the button shows "Location ready · ±12 m", "Approximate location only · ±X m", "Finding your location…", or "Location is blocked — allow location access in your settings".
- Tapping **Punch in** shows "Getting location…" (only if no fix is ready), then "Saving…", then: "Punched in at 9:58. Recorded."
- If the punch-in is late, half day or after noon, the same message adds the consequence (BR-3.4), e.g. "Punched in at 10:20. Recorded. It counts as late (after 10:10)." A punch after 12:00 shows as a warning.
- After success the status changes to **Working** — "Since 9:58 · 0 min so far", and the working-time counter updates every 30 seconds.

Rules & edge cases
- Outside the geofence: "You are about 240 m from Head Office. You need to be within 100 m to punch in." The Office location card fills in with distance and accuracy (BR-2.7).
- Weak GPS: "Your GPS signal is too weak (±180 m, needs ±100 m or better). Turn on precise location, move near a window, and try again." On a laptop the advice is "Turn on Windows location and try again, or punch from your phone." (BR-2.5, BR-2.6).
- If a kept position from a few seconds earlier is rejected (e.g. taken before walking in), the app silently takes a fresh reading and tries once more.
- Android app with a fake-GPS app active: refused with "This phone reports that its location comes from a fake GPS app. Turn off mock locations (Settings > Developer options) and try again." (BR-2.8).
- Double tap / second device: "Your punch in is already recorded at 9:58." — shown as success, not as an error (BR-2.10).
- Connection drops after sending: "Checking whether your punch in was recorded…", followed by either the recorded time, "was not recorded (the connection dropped). Please tap Punch in again.", or "We could not confirm … because the server cannot be reached" (BR-2.15).
- Office not configured: "The office location has not been set up yet. Please contact admin."
- Account disabled between sign-in and punch: "Your employee account is not active. Please contact admin."
- The employee is never told that a punch was flagged "Check location" (BR-2.9).

**EMP-05 · Punch out when I leave**
*As an employee, I want to punch out when I leave, so that my working hours are complete and the day is not marked "No punch-out".*

Acceptance criteria
- While working, the button reads **Punch out**.
- If less than 1 hour has passed since punch-in, a dialog asks "Punch out now? You punched in at 9:58, 35 min ago. Punching out ends your working day." with **Keep working** / **Punch out** (BR-2.13).
- On success: "Punched out at 18:32. Recorded." Status becomes **Day complete** — "Worked 8 h 34 min". The button disappears for the rest of the day.

Rules & edge cases
- Within 2 minutes of punch-in the server refuses: "You punched in only 1 minute ago, so this punch out was not recorded (it looked like a second tap). If you are leaving, try again in a couple of minutes." (BR-2.12).
- Without a punch-in today: "You have not punched in today, so you cannot punch out."
- After midnight IST the previous day's punch-in no longer counts as "today"; a punch-out is not possible and the previous day becomes "No punch-out" (BR-2.11). The app never offers **Punch out** against yesterday's record if it was left open overnight.
- Forgetting to punch out: the day shows as **No punch-out** in history; only a Super admin can correct the time.

**EMP-06 · Check whether I am inside the office area**
*As an employee, I want to check my distance from the office before punching, so that I know whether to move closer.*

Acceptance criteria
- **Check my location** on the Office location card returns: Status (Inside office / Outside office), Distance (m), Allowed (m), GPS accuracy (±m).
- Inside: "You are inside the office area. You can punch now." Outside: "You are outside the office area." Weak GPS: "Your GPS signal is weak. Move near a window and check again."
- The check is recorded as a location reading but does not create attendance.

**EMP-07 · See my last 7 days at a glance**
*As an employee, I want to see my recent days on the home screen, so that I can spot a missed punch quickly.*

Acceptance criteria
- Lists the last 7 days excluding Sundays, each with punch-in – punch-out times, working time and a status tag (Present, Late, Half day, Absent, No punch-out, On leave, Leave (LOP), Holiday, Absent · punched in late, or Working for today).
- Statuses use the same rules as payroll (BR-3), not the status saved at the moment of punching.
- "Full history →" opens **My attendance**.

**EMP-08 · Page stays current without reloading**
*As an employee, I want the Today screen to stay accurate if I leave it open, so that I never act on stale data.*

Acceptance criteria
- Refreshes every 60 seconds while visible, and when the app returns to the foreground.
- At midnight IST it loads the new day's (empty) record automatically.
- A refresh that was already in flight can never overwrite a punch that was just confirmed.

---

### 4.3 My attendance

**EMP-09 · Review my attendance for a period**
*As an employee, I want to see every day of a period with its status, so that I know exactly how my salary will be calculated.*

Acceptance criteria
- **Period** options: Today, This week, This month (default), Pick a day, Pick a month. Months go back to the joining month or first record (up to 36 months).
- **Show** filter: All days, Worked days, Absent days, Late days, Half days, Missing punch-out, Leave, Holidays.
- Every calendar day is listed, including absences, leave, holidays and weekly offs (Sundays), newest first, with punch in, punch out, working time and status tag.
- Summary tiles: Present, Absent, Late marks, Half days, Leave (with "X paid · Y LOP" when any is LOP), LOP days, Total hours, **Paid leave left**.
- For a whole month the figures are the server's payroll figures, including the late-mark penalty ("3 late marks = ½ day LOP" / "= 1 day LOP"). For a partial period they are counted from the days shown and the note "3 in a month = ½ day LOP" appears when there are late marks (BR-3.2).
- **Paid leave left** shows the available balance, with "N in pending request(s)" when some days are held by pending requests, or "Not started yet" before the policy month (BR-5).
- A day punched in after 12:00 shows "Absent · punched in late" with a tooltip explaining why.
- Admin corrections are invisible: the employee sees the corrected times and status, never who changed them.

---

### 4.4 EOD reports

**EMP-10 · Write today's report**
*As an employee, I want to write a short summary of my work before leaving, so that my manager can see what I achieved.*

Acceptance criteria
- The **Today's report** card has *Report date* (defaults to today, cannot be in the future), *Title (optional, up to 160 characters)* and *Work summary* (multi-line).
- **Submit report** is enabled only when the summary has text and a date is chosen. Success: "Report submitted."
- **Save draft** stores it unfinished: "Draft saved. You can finish it later."

**EMP-11 · Continue a draft**
*As an employee, I want to come back to a draft, so that I can add to it during the day.*

Acceptance criteria
- Drafts appear in **My reports** with a *Draft* tag. Tapping one loads it into the editor ("Continue draft").
- If unsaved text is already in the editor, the app asks "Open this draft?" before replacing it.
- **Start a new report** clears the editor.

**EMP-12 · Fix a report I submitted today**
*As an employee, I want to correct a report on the same day, so that a typo does not stay on record.*

Acceptance criteria
- Reports submitted today show "You can edit this until 11:59 pm today". Opening one offers **Edit**; saving shows "Report updated. You can still change it until 11:59 pm today."
- From the next day the report is locked: "This report is locked. Ask an admin if it needs a change."
- If the employee writes a new report for a date already submitted, a warning appears: "You already submitted a report for 15 Dec". If it is still editable today, **Replace with this text** overwrites it after confirmation; otherwise only **View that report** and **Choose another date** are offered (BR-6.1, BR-6.5).

Rules & edge cases
- A submitted report cannot go back to draft or change its date.
- Reports imported from WhatsApp are marked "imported from WhatsApp" and are never editable by the employee (BR-6.6).
- Employees cannot delete reports or drafts.
- Two saves at the same instant (double tap) produce one report; the second gets "A draft for this day was just saved. Open it from My reports to continue."

**EMP-13 · Browse my past reports**
*As an employee, I want to find a past report, so that I can refer back to my work.*

Acceptance criteria
- Filters: Period (All dates, Today, This week, This month, Pick a day, Pick a month) and Status (All, Submitted, Draft). **Clear filters** resets them.
- Each row shows date, title, a snippet, "Submitted <date time>" or "Not submitted yet", and "edited <date time>" if changed later.
- 20 per page with Previous / Next.

---

### 4.5 My leave

**EMP-14 · Request leave**
*As an employee, I want to request leave for specific dates, so that my absence is approved and not counted as unpaid absence.*

Acceptance criteria
- Form fields: Leave type (Casual, Sick, Earned, Other), From, To (cannot be before From), Reason (optional, up to 500 characters).
- A paid-leave panel shows "You have N paid leave days left — For December 2026. Unused days carry forward to next month." with a checkbox **Use paid leave for this request**.
- Below it a live preview: "3 days · 2 paid · 1 LOP", with "Only 2 days can be paid; the rest is LOP." when the balance is short, or "The paid leave is kept for later." when unticked.
- With no balance the panel reads "No paid leave left for December 2026 — This leave will be LOP (unpaid). Unused paid leave builds up by 1 day each month." and the checkbox is disabled.
- Success: "Leave request submitted using paid leave." or "…as LOP. You will see the decision here once your admin reviews it."

Rules & edge cases
- Day count excludes Sundays (BR-4.2).
- Overlap with another pending or approved leave is refused (BR-4.3).
- If the balance ran out meanwhile, the server refuses a paid request (BR-5.7).
- Past dates are accepted, so leave can be requested after an unplanned absence.

**EMP-15 · Track my requests**
*As an employee, I want to see the status of each request, so that I know whether to come in.*

Acceptance criteria
- **My requests** lists Type (with *Paid leave* or *Unpaid* tag), Dates, Days, Status (PENDING amber, APPROVED green, REJECTED red), Reason.
- Newest leave first.
- There is no notification for a decision; the employee checks this list.

**EMP-16 · Cancel a pending request**
*As an employee, I want to withdraw a request I no longer need, so that the days and paid leave are released.*

Acceptance criteria
- **Cancel** appears only on *Pending* requests. Dialog: "Cancel this leave request?" with **Keep it** / **Cancel request**.
- Success: "Leave request cancelled." The paid-leave balance refreshes.
- Approved or rejected requests cannot be cancelled by the employee (only an admin can delete them).

---

### 4.6 Salary slips

**EMP-17 · Download my salary slip**
*As an employee, I want to download my monthly salary slip as a PDF, so that I have proof of income for banks and visas.*

Acceptance criteria
- Lists every **published** slip, newest first: month, "N days present · M LOP days", Net pay (e.g. "INR 32,450.00"), **Download PDF**.
- Slips that have not been opened yet carry a **New** tag; opening the page marks them all seen and clears them from the bell.
- Empty state: "No salary slips yet. They appear here once the office publishes payroll."
- In the mobile app the PDF is saved/shared through the phone's share sheet.

Rules & edge cases
- Slips that are generated or approved but not published are invisible (BR-7.14).
- If a slip is unpublished for correction, it disappears until republished; the republish notification says "Salary slip updated".

---

### 4.7 Offer letter

**EMP-18 · View and download my offer letter**
*As a new joiner, I want to read and keep my offer letter in the app, so that I don't depend on email attachments.*

Acceptance criteria
- Lists letters shared with the employee: title (with **New** until opened), "Shared <date time> · <size>", **View** and **Download PDF**.
- **View** opens the PDF inside the app. It is only offered where the device can display PDFs in a page; elsewhere the employee uses **Download PDF**.
- Viewing counts as "seen"; downloading also records the first download time.
- Opening the page marks letters as seen; the admin can see when the employee first saw and first downloaded each letter.
- Empty state: "No offer letter yet. When the office shares one, you'll get a notification and it will appear here."

---

### 4.8 Holidays

**EMP-19 · Know the next holiday**
*As an employee, I want to see upcoming company holidays, so that I can plan travel and leave.*

Acceptance criteria
- A highlighted card shows **NEXT HOLIDAY** (or **HOLIDAY TODAY**) with a date badge, name, date range, number of days and "in N days" / "tomorrow".
- **Upcoming** lists all future holidays with a tag (Today, Tomorrow, In N days).
- **Past holidays** is collapsed behind "Show N".
- Only holidays published for the employee's office and department are shown (BR-8.1).

---

### 4.9 Announcements and the notification bell

**EMP-20 · Read office announcements**
*As an employee, I want to read notices from the office, so that I don't miss closures or policy changes.*

Acceptance criteria
- Announcements are grouped into **New** (unread) and **Earlier**. Items read during this visit stay under New until the page is reopened, so the list does not jump.
- Opening one shows the full message and marks it read.
- Only published, unexpired announcements for the employee's audience are shown (BR-8.2–8.5).
- Empty state: "No announcements yet — Notices from the office will appear here, and the bell at the top will tell you when a new one arrives."

**EMP-21 · Get notified on my phone**
*As an employee, I want a phone notification when something new arrives, so that I don't have to keep checking the app.*

Acceptance criteria
- A prompt "Get notified on this phone" with **Turn on** appears on the Announcements page and in the bell until notifications are on.
- Other states explain themselves: "Notifications are blocked" (allow them in settings), "Add the app to your Home Screen" (iPhone needs the installed app), "Phone notifications are not switched on yet" (server not configured), "Notifications could not be set up" (**Try again**).
- Notifications arrive for: a new announcement (tap opens it), "Salary slip ready / updated" (tap opens Salary slips), "Offer letter received" (tap opens Offer letter) (BR-11.2).
- In the mobile app, notifications show even while the app is open.

**EMP-22 · See everything new in one place**
*As an employee, I want a bell with an unread count, so that I can catch up quickly.*

Acceptance criteria
- The bell in the top bar shows the unread count (9+ above nine) and refreshes every minute and when a push arrives.
- The panel lists the 6 most recent items (announcements, salary slips, offer letters) with title, short text and time; unread items are highlighted.
- Tapping an item opens the right page; **Mark all as read** clears all three kinds.
- "You're all caught up…" when empty; **View all announcements** link at the bottom.

---

### 4.10 Change password

**EMP-23 · Set my own password**
*As an employee, I want to replace the default password (my Employee ID), so that a colleague who knows my ID cannot punch for me.*

Acceptance criteria
- Fields: Current password, New password, Confirm new password; hint "At least 8 characters, and not the same as your ID."
- Checked in the app first: length, not equal to the ID, both new entries match.
- Server refusals: "Your current password is incorrect.", "Choose a password different from your current one."
- Success: "Password changed. Other devices signed in to your account have been signed out." This device stays signed in (BR-10.5).
- At most 10 attempts per 15 minutes.

---

### 4.11 App-wide

**EMP-24 · Install the app**
*As an employee, I want the app on my home screen, so that punching is as fast as opening any app.*

Acceptance criteria
- A banner "Install AE Global Attendance — Open it from your home screen like an app — faster punching, no browser bars." with **Install** (Android/desktop Chrome) or **How to install** (iPhone: "In Safari, tap the Share button, then 'Add to Home Screen'.").
- × hides it for 24 hours. It never shows inside the installed app or mobile app.

**EMP-25 · Choose light or dark theme**
*As an employee, I want to switch between light and dark, so that the app is comfortable to read.* The theme switch is in the top bar and on the sign-in screen.

**EMP-26 · Use the app after the server has been idle**
*As an employee arriving first in the morning, I want my punch to go through even if the server was asleep, so that I am not marked late because of the system.*

Acceptance criteria
- A "Server is starting, please wait" pop-up with a countdown and progress bar appears; it can be sent to the background.
- The punch is sent as soon as the server answers, and its time is the time the server records it (BR-2.15). Page data that failed while waking is fetched again automatically.

---

## 5. What an Employee cannot do

| Not possible | Who can |
|---|---|
| See another employee's data | Admin / Super admin |
| Correct a punch time or a forgotten punch-out | Super admin only |
| Cancel an approved leave | Admin (delete) |
| Edit an EOD report after the day it was submitted, or delete any report | Admin |
| Reset a forgotten password | Admin |
| See an unpublished salary slip | — (Admin publishes) |
| See whether a punch was flagged "Check location" | Admin / Super admin |

---

## 6. Observations & gaps (analyst notes)

| # | Observation | Impact | Suggestion |
|---|---|---|---|
| E-1 | The first password is the Employee ID and changing it is **not forced** (the "must change password" flag is always cleared) | Anyone who knows a colleague's ID can sign in and punch for them | Force a password change at first sign-in |
| E-2 | No notification when a leave request is approved or rejected | Employees keep checking My leave | Add a bell item / push for leave decisions |
| E-3 | No way for an employee to request an attendance correction (e.g. forgot to punch out) | Requests happen over chat; nothing is tracked | Add a "Request correction" action that Super admins approve |
| E-4 | Punch-out after midnight is impossible (BR-2.11) | Late-night work always ends as "No punch-out" | Allow punch-out against an open record within a grace window |
| E-5 | Stored leave "days" include public holidays inside the range, while the balance correctly skips them | The Days column can look higher than the paid days used | Exclude active holidays from the displayed day count |
| E-6 | Employees cannot delete an unwanted EOD draft | Stray drafts stay listed | Allow deleting own drafts |
| E-7 | Time between "Show from" scheduling and the 09:00 IST push depends on the server being awake (free hosting plan) | A scheduled notice may arrive late | Paid hosting instance, or an external scheduler |
