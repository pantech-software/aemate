# Admin Guide — Persona and User Stories

Role: **Admin** · Sign-in tab: **Admin** · Story prefix: **ADM**

Back to the [index](README.md) · Rules referenced as **BR-x.y** are in [04-business-rules.md](04-business-rules.md).

---

## 1. Role definition

The Admin runs the office's day-to-day people operations in the app: watching who is in, deciding leave, managing employee accounts, publishing holidays and announcements, sharing offer letters, setting up the office geofence, and running monthly payroll. The Admin sees every employee's data but **cannot change punch times or attendance status**; that is reserved for the Super admin ([03-super-admin-guide.md](03-super-admin-guide.md)).

| Attribute | Value |
|---|---|
| How the account exists | Created by the server on its first start from the server settings `ADMIN_LOGIN_ID` and `ADMIN_PASSWORD` |
| Number of accounts | **Exactly one.** The server refuses to start if more than one Admin account exists, or if the configured login ID does not match the existing Admin |
| Login ID | Free text (not an Employee ID), not case-sensitive |
| First password | `ADMIN_PASSWORD` from the server settings. After the first sign-in the Admin should change it in the app and remove `ADMIN_PASSWORD` from the server |
| Password reset | No screen resets an Admin's password. It must be changed by the Admin (Change password) or reset in the database |
| Punching | Not possible: an Admin account has no Employee ID |
| Top bar | Name/ID, role label "Admin", theme switch. No notification bell |

---

## 2. Persona

> **Neha Iyer — HR & Operations Manager**
>
> | | |
> |---|---|
> | Age / tech comfort | 34 · works on a laptop at her desk, checks the dashboard on her phone in meetings |
> | Responsibilities | Onboarding and offboarding, attendance discipline, leave approvals, monthly payroll and salary slips, company notices |
> | Goals | Know by 10:30 who is not in yet; decide leave before the dates arrive; close payroll in the first days of the month without spreadsheets; answer "why was my salary cut?" with facts |
> | Frustrations | Employees who forget to punch out; leave approved after payroll was already sent; chasing people for EOD reports; questions about whether someone really was in the office |
> | Weekly rhythm | Daily: Dashboard, Leave requests, EOD reports. Weekly: Attendance review, flagged locations. Monthly: Payroll, paid-leave balances, yearly report for appraisals |
>
> **What success looks like for Neha:** the Dashboard says "All clear", payroll for last month is *Published* for everyone by the 3rd, and nobody has to ask for a salary slip by email.

---

## 3. Monthly operating cycle

```mermaid
flowchart TD
  A[Daily: Dashboard → Needs attention] --> B[Leave: approve / reject]
  A --> C[Attendance: check missed punch-outs & flagged locations]
  A --> D[EOD reports: who has not submitted]
  C -->|record needs fixing| SA[Ask Super admin to correct]
  E[Month end] --> F[Leave: check paid-leave balances / adjust]
  F --> G[Payroll: generate each employee]
  G --> H[View slip → Approve]
  H --> I[Publish → employee notified]
  SA -->|after payroll generated| J[Slip returns to Needs approval]
  J --> H
```

---

## 4. User stories by screen

### 4.1 Sign in

**ADM-01 · Sign in as Admin**
*As the Admin, I want to sign in with my admin ID and password, so that I can manage the office.*

Acceptance criteria
- Choose the **Admin** tab; fields *Admin ID* and *Password*.
- Wrong ID/password: "Incorrect admin ID or password." Every failed and successful admin sign-in is written to the audit log with IP and device.
- On success the app opens the admin **Dashboard**.

Rules & edge cases
- Using the Employee tab with an admin ID is refused: "Enter your Employee ID, for example AE0101. Admins: use the Admin tab."
- Sign-in limits per BR-10.6.

---

### 4.2 Dashboard — "Today at a glance"

Refreshes every minute and on **Refresh**; the subtitle shows "Updated 10:42 · refreshes every minute".

**ADM-02 · See today's attendance in numbers**
*As the Admin, I want headline numbers for today, so that I know the state of the office in a few seconds.*

Acceptance criteria
- **Present**: "18 / 24", with "3 late · 1 half day · 1 after 12:00" underneath.
- **Not punched in**: active employees with no punch today, excluding those on approved leave ("2 more on leave").
- **On leave today**: approved leave covering today ("3 more this week").
- **Leave requests**: pending count ("waiting for a decision" / "all decided"); the tile opens Leave on the Pending tab.

**ADM-03 · Know what needs my attention**
*As the Admin, I want a single list of things waiting for me, so that nothing slips.*

Acceptance criteria — the **Needs attention** card lists only what applies:
- "N leave requests waiting" — red when some are for dates already reached ("N requests for dates already reached"), otherwise "Soonest from Tue, 16 Dec". → **Review**
- "N payslips need review — Changed after leave or attendance edits · November 2026". → **Open** (Payroll)
- "N people did not punch out Mon, 14 Dec — names…". → **Check** (Attendance)
- "N EOD reports not in yet today — X of Y submitted". → **Open** (EOD reports)
- When none apply: "All clear — Nothing is waiting for you right now."

**ADM-04 · Triage the most urgent leave requests**
*As the Admin, I want to see the soonest pending requests on the dashboard, so that I decide them before the dates arrive.*

Acceptance criteria
- Up to 5 pending requests, soonest start date first: name, dates, days, type.
- Timing tags: **Dates passed** (never decided and over), **In progress** (already started), **Today**, **Tomorrow**, **In 2 days**; plus **Paid leave** or **LOP**.
- "N more waiting →" and "All requests →" open the Leave page on Pending.

**ADM-05 · See who is away**
*As the Admin, I want to see who is on leave today and this week, so that I can plan cover.*

Acceptance criteria
- **Who's away**: Today (with "Back tomorrow" / "Until Fri, 19 Dec") and Next 7 days; the next holiday ("in 4 days"). "Approved leave →" opens Leave filtered to Approved.

**ADM-06 · See exactly who is in and who is not**
*As the Admin, I want lists of people, so that I can follow up with individuals.*

Acceptance criteria
- Tabs **Not in (N)**, **Present (N)**, and **Leave (N)** when anyone is on leave.
- Present rows show punch-in time, "out 18:30" or "in", and a tag **Late**, **Half day** or **After 12:00**.
- The **EOD reports** card shows Submitted today, Employees missing today, Submitted this month.

---

### 4.3 Attendance

The page title is the period shown (a date, a month, or a range). Times are IST.

**ADM-07 · Review attendance for any period and employee**
*As the Admin, I want to filter attendance by employee, period and status, so that I can investigate any question.*

Acceptance criteria
- Filters: **Employee** (All employees · N active, or search by name/ID), **Period** (Today, This week, This month, Pick a day, Pick a month — up to the current date), **Status** (Present, Late, Half day, Early leave, On leave, Absent, Incomplete, Holiday, Weekly off — each with its count).
- **All employees over several days** opens in **By employee** view: one line per person with present / late / half / absent / leave / no punch-out counts and hours; "Find employee" search; tapping a name drills into that person. A status filter here shows only people with such days, most first.
- **By day** view lists every employee-day, 40 at a time with "Show N more".
- **One employee** shows one row per day with summary tiles (Present, Absent, Late marks with penalty note, Half days, Leave, LOP days for a whole month, Total hours). "← All employees" returns.
- Each row shows punch-in and punch-out time, office label and distance ("Head Office · 34 m"), hours, and status. A punch-in after 12:00 reads "ABSENT · LATE PUNCH".

**ADM-08 · Spot suspicious punches**
*As the Admin, I want punches with suspicious location data highlighted, so that I can follow up on possible proxy attendance.*

Acceptance criteria
- A red **Check location** tag appears under any flagged punch. Hovering lists why: "Exactly the same GPS point as an earlier day…", "Too far from the previous location…", "Not sent from the office internet connection", "The phone reported a fake GPS app".
- Flagged punches are still valid attendance; the flag is for review only (BR-2.9). Employees never see it.

**ADM-09 · Export attendance to CSV**
*As the Admin, I want a CSV of a month's attendance, so that I can share or archive it.*

Acceptance criteria
- **Export <Month> (CSV)** downloads `attendance-<YYYY-MM>-<all|employee id>.csv` for the month at the end of the selected period, for the selected employee or all.
- Columns: Date, Day, Employee ID, Employee Name, Department, Punch-in, Punch-in Location, Punch-out, Punch-out Location, Total Working Hours, Status.
- Cell values that a spreadsheet would run as formulas are escaped. Every export is written to the audit log.

Rules & edge cases
- The Admin has no **Correct** button. To fix a time or status, the Super admin must do it (see SA guide). For leave days, record leave instead (ADM-19).

---

### 4.4 Employees

**ADM-10 · Add a new employee**
*As the Admin, I want to create an employee's account on their first day, so that they can punch in straight away.*

Acceptance criteria
- **Add employee** opens a form: Employee ID (e.g. `AE0153`, required), Full name (required, min 2 characters), Designation, Department, Email, Phone, Joining date (defaults to today).
- Hint: "Salary is calculated from the joining date. The password is the Employee ID. The employee can change it later from Change password."
- Success: "Created Priya Sharma. Their password is their Employee ID (AE0153)."

Rules & edge cases
- ID format per BR-10.1; duplicate ID: "That employee ID is already in use."
- An ID that belonged to a removed employee with history: "That employee ID belonged to a removed employee and still has their attendance, payroll or offer letter history. Choose a new ID." (BR-10.9).
- Days before the joining date are LOP in payroll (BR-3.3), so the joining date matters.

**ADM-11 · Find an employee**
*As the Admin, I want to search the employee list, so that I can act on one person quickly.*

Acceptance criteria
- Search by ID, name, department or designation. **Show disabled** includes disabled employees. Header shows "N active".
- Columns: Employee (name, ID · designation), Department, Contact (email, phone), Status (ACTIVE / DISABLED), Actions.

**ADM-12 · Edit an employee's details**
*As the Admin, I want to update an employee's details, so that slips and reports show the right information.*

Acceptance criteria
- **Edit** opens the same fields pre-filled. Success: "Employee updated."
- Name, designation and department changes apply to future payroll; already generated slips keep the snapshot taken at generation.

**ADM-13 · Change an employee's ID**
*As the Admin, I want to change an Employee ID (e.g. a typo or new numbering), so that the person keeps all their history under the new ID.*

Acceptance criteria
- Changing the ID asks "Change ID to AE0160? All of Priya's records move from AE0153 to AE0160, and they will sign in with AE0160 from now on."
- Attendance, leave, location history, notifications, EOD reports, salary settings, payroll and offer letters all move to the new ID.

Rules & edge cases
- The new ID must be unused and have no historical records: "The new employee ID already has historical records; choose an unused ID".

**ADM-14 · Reset a forgotten password**
*As the Admin, I want to reset an employee's password, so that they can sign in again.*

Acceptance criteria
- **Reset password** (active employees only) opens "Reset password for <name>" with an optional *Temporary password*.
- Empty → password becomes the Employee ID: "Password reset for Priya. Their password is now their Employee ID (AE0153). All their devices were signed out."
- With a temporary password (min 8 characters): "…Share the temporary password with them privately. All their devices were signed out."
- Every reset is audited, noting whether a custom password was used.

**ADM-15 · Disable an employee who leaves**
*As the Admin, I want to disable a leaver, so that they can no longer sign in or punch, while their history and final payroll stay intact.*

Acceptance criteria
- **Disable** asks "Disable <name>? They are signed out on every device straight away and can no longer sign in or punch. Their history is kept, and you can re-enable them later."
- Disabling sets the **leaving date** to today; days after it are LOP in that month's payroll (BR-3.3). The employee remains in payroll for the month they left.
- **Enable** reverses it ("They will be able to sign in and punch again.") and clears the leaving date.

**ADM-16 · Delete an employee**
*As the Admin, I want to remove an account created by mistake.*

Acceptance criteria
- **Delete** warns "<ID>'s login is removed permanently. Attendance, EOD and payroll history are kept. If they have left, disabling is usually better."
- The ID cannot be reused while history exists (BR-10.9).

---

### 4.5 Offer letters

**ADM-17 · Share an offer letter with an employee**
*As the Admin, I want to upload a new joiner's offer letter, so that they receive it in the app with a notification.*

Acceptance criteria
- **Upload offer letter**: Employee (active employees, searchable), Title (default "Offer letter", up to 120 characters), PDF file (choose or drag and drop, "up to 5 MB"). **Clear** removes the chosen file.
- Wrong type or too big is caught before upload ("This file is 7.2 MB. The limit is 5 MB: compress the PDF and try again."). The server also checks the content is a real PDF: "Only PDF files can be uploaded…".
- Confirmation: "Share with <name>? '<file>' will be shared with <name> (<ID>), who is notified straight away and can view and download it." → **Upload and notify**.
- Success: "Offer letter shared with <name>. They have been notified."

**ADM-18 · Track whether the employee received it**
*As the Admin, I want to know if the employee has opened and downloaded their letter, so that I can follow up if not.*

Acceptance criteria
- The list (searchable by employee, ID or file name) shows: Employee, Document (title, file name, size), Shared (date time, "by <admin>", phone note), Employee status, Actions.
- Phone note: "Sent to N device(s)", "In-app only (notifications not turned on)", "Phone notification failed; shown in app", or "In-app notification".
- Employee status: **Not opened yet**, **Seen** (time), **Downloaded** (time of first download).
- **View** (where supported), **Download**, **Delete** ("…will no longer see this offer letter. This cannot be undone; a record of the deletion is kept in the audit log.").
- Every admin preview and download is audited.

---

### 4.6 Leave

Two tabs: **Requests** (with a pending count badge) and **Paid leave balance**. The page remembers the last tab used; links from the Dashboard open the right tab and status.

**ADM-19 · Decide leave requests**
*As the Admin, I want to approve or reject requests in order of urgency, so that employees get an answer before their leave starts.*

Acceptance criteria
- Status tabs with counts: **Pending** (default), Approved, Rejected, All. Search by employee name or ID (as you type).
- Pending is sorted soonest start first ("· soonest first"); other tabs newest first. 20 per page with "Show N more".
- Each card: name, ID, status tag, dates, days, type with **Paid leave** / **Unpaid** tag, reason (long reasons clamp to two lines with "Read more").
- Pending cards show **Approve** and **Reject**. Success: "Leave for Priya Sharma approved." / "…rejected."
- Every card has **Delete** (confirmation; for approved leave: "Payroll for that month will need to be reviewed again.").

Rules & edge cases
- Approving, changing or deleting approved leave sends payroll for those months and all later months back for review (BR-4.8).
- The screen has no way to move an approved/rejected request back to pending or change its dates; delete and re-record instead.

**ADM-20 · Record leave on an employee's behalf**
*As the Admin, I want to record leave an employee told me about by phone, so that the day is not counted as absent.*

Acceptance criteria
- **Record leave**: Employee (active), Leave type, Status (**Approved** default, or Pending), From, To, paid-leave panel for that employee and month ("Priya has 2 paid leave days left"), Reason.
- Success: "Leave recorded using paid leave." / "Leave recorded as LOP."
- Same overlap, balance and date rules as employee requests (BR-4, BR-5). If the employee has no balance: "<name> has no paid leave left for <Month>…".

**ADM-21 · Review paid leave balances**
*As the Admin, I want to see every employee's paid-leave balance for a month, so that I can answer questions and check payroll inputs.*

Acceptance criteria
- Header: "1 paid day earned each month · unused days carry forward · extra leave is LOP". Month picker and name/ID search.
- Filter chips (shown when they have members): All, Has LOP, Requested, None left, Adjusted — each with a count.
- Each row: name, ID, "N days available" (opening for the month), tags **N taken**, **N LOP**, **N requested** (pending paid), **±N adjusted**, and **N left** (closing).
- Before the policy start month: "The paid leave limit starts in December 2026. Before that, all leave except 'Unpaid' was paid." (BR-5.1).
- 30 rows at a time with "Show N more".

**ADM-22 · Correct a paid leave balance**
*As the Admin, I want to add or remove paid-leave days with a reason, so that balances built up before the app, or agreed exceptions, are reflected.*

Acceptance criteria
- **Edit** on a balance row (current or past months only) opens a panel showing Left now, Available this month, Taken, Changed by admin.
- **Add days** / **Remove days**, Days (0.5 to 60 in half-day steps), Reason (required, min 3 characters, e.g. "Balance carried from before the app").
- Live preview "2 → 4 days left"; notes when added days will first cover this month's LOP leave, or that the balance cannot go below 0.
- Hint: "The change counts from <Month> and carries forward. Payroll from that month is sent back for review."
- Success: "Priya Sharma: +2 days paid leave in December 2026. 4 days left now. Payroll from December 2026 will need review."
- **Changes by admins** lists every adjustment (amount, reason, month, by whom, when) with **Undo** (confirmation).

Rules & edge cases — BR-5.8.

---

### 4.7 EOD reports

**ADM-23 · Monitor daily reports**
*As the Admin, I want to read every employee's EOD reports with filters, so that I can follow work output.*

Acceptance criteria
- Filters: Search (name or ID), Employee, Period (All dates, Today, This week, This month, Pick a day, Pick a month), Status (All, Submitted, Draft). **Clear filters**.
- Each row: date · employee name, status tag, title, snippet, "ID · Submitted <time> · edited <time> · imported from WhatsApp". 20 per page.
- The header shows the count for the current filter ("12 reports · this week").
- Drafts are visible to the Admin too.

**ADM-24 · Edit or delete a report**
*As the Admin, I want to fix or remove a report, so that the record is correct.*

Acceptance criteria
- Opening a report shows full content, "Submitted … · edited … by <login>", and **Edit**, **Delete**, **Close**.
- Admins can edit any report at any time, including locked and imported ones (BR-6.7). Success: "Report updated."
- **Delete** asks "Delete this report? <name>'s report for <date> will be removed permanently."

---

### 4.8 Payroll

**ADM-25 · Generate an employee's payroll for a month**
*As the Admin, I want to build each employee's salary from their attendance, so that pay matches attendance without manual spreadsheets.*

Acceptance criteria
- **Run payroll** card: Payroll month (defaults to last month; no future months), Employee (search; already generated ones are labelled "· generated").
- Progress: "8 of 24 generated" with a bar. **Still to generate · N** shows clickable chips for the first 12 pending employees. When everyone is done: "✓ Payroll is generated for everyone in November 2026."
- Choosing an employee loads their attendance into a builder:
  - **Attendance**: Present (and "Slip shows N" if LOP was changed), Working days, Paid leave, Late marks (with "= ½ day LOP" / "= 1 day LOP"), Half days, LOP days.
  - **Salary**: Monthly gross salary (starts at 0 each time), with a live Basic 80% / HRA 12% / Allowance 8% split.
  - **Extra allowance** (optional): Description and Amount — "Added to gross earnings and shown as its own line on the slip. Paid in full: LOP does not reduce it."
  - **Loss of pay**: LOP days (prefilled from attendance, half-day steps), "₹X per day (gross ÷ 30)", LOP deduction. If changed: "Attendance says 2. Use attendance value", and an optional *Reason for changing LOP* (kept in the audit log).
  - **Deductions**: PF, Professional tax, TDS, Other deductions.
  - **Pay summary** panel: gross, split lines, extra allowance, LOP, each deduction, **Net pay**.
- **Generate payroll** (or **Regenerate payroll**). Success: "Payroll generated for Priya Sharma. View it below, then approve and publish." with a **Next: <name>** button to continue with the next pending employee.

Rules & edge cases
- Month not finished: "Payroll for this month can be generated from <last day>, once the month is complete." (BR-7.1).
- Gross must be > 0; LOP 0…days in month in half-day steps; net cannot be negative ("Deductions are more than the gross salary.") (BR-7.6, BR-7.9).
- **Days without punch-out**: a warning "N days not punched out — … They are paid and counted as present on the slip. If the employee did not work them, add them to LOP; to fix the record itself, correct it in Attendance." with **Add N days to LOP** / **Undo**, and a required checkbox "I have checked these days. Generate the slip anyway." (BR-7.10).
- Days before joining / after leaving: "N day(s) fall before the joining date or after the leaving date and are not paid."
- Regenerating is allowed only while the slip is *Needs approval*: "Payroll is already approved or published".

**ADM-26 · Review the month's payroll**
*As the Admin, I want one table for the month, so that I can check totals and progress.*

Acceptance criteria
- Header: "N slips · gross INR X · net INR Y".
- Columns: Employee (with "· Needs review" in red if flagged), Attendance ("22 / 26 days"), Gross, LOP ("2 d · INR 2,000.00"), Deductions, Net pay, Status (**Needs approval**, **Approved**, **Published**), actions.

**ADM-27 · Check the exact slip before approving**
*As the Admin, I want to see the PDF the employee will receive, so that I catch mistakes before they go out.*

Acceptance criteria
- **View** opens the slip PDF in a large panel with status, gross and net. Unapproved slips show "This is a draft preview. It is watermarked and unsigned until you approve it." (BR-7.15).
- Flagged slips show the review reason, e.g. "Leave was changed after payroll generation. Check the figures before approving."
- From the preview: **Open in new tab**, **Download** (approved/published), **Edit**, and the next lifecycle action.
- Every preview and download is audited.

**ADM-28 · Approve, publish and unpublish slips**
*As the Admin, I want to control when employees see their slips, so that only checked figures are released.*

Acceptance criteria
- **Approve** (Needs approval → Approved): "Approved. Publish it to make the slip visible to the employee." A flagged slip asks "This payroll needs review: <reason>. Regenerate it, or confirm you have reviewed it." → **Approve anyway** (BR-7.13).
- **Publish** (Approved → Published) confirms "Publish this salary slip? <name> will be able to see and download the November 2026 slip (net pay INR X)." Success: "Published. The employee can now download this slip." The employee gets a phone + bell notification (BR-7.14).
- **Unpublish** (Published → Approved) confirms "…will no longer see the slip. It goes back to 'Approved', so you can check or edit it and publish it again." Success: "Unpublished…"
- **PDF** downloads approved/published slips.

**ADM-29 · Correct a slip**
*As the Admin, I want to edit a slip's figures, so that I can fix an error without regenerating from scratch.*

Acceptance criteria
- **Edit** opens: Monthly gross salary, Extra allowance (+ description), PF, Professional tax, TDS, Other deductions, LOP days ("Attendance says N."), Reason for changing LOP.
- Editing an Approved or Published slip warns "Saving moves this slip back to 'Needs approval'." and on save: "Salary slip updated and moved back to 'Needs approval'. Approve and publish it again." The employee stops seeing it until republished; republishing sends "Salary slip updated".
- Changing LOP recalculates the present days shown on the slip so Present + Paid leave + LOP stays consistent with working days.

**ADM-30 · Delete a slip**
*As the Admin, I want to delete a wrongly generated slip.*

Acceptance criteria
- **Delete** confirms "The November 2026 slip for <name> will be removed." plus "The employee will no longer see it." if it was published. Audited.

---

### 4.9 Holidays

**ADM-31 · Publish company holidays**
*As the Admin, I want to add holidays, so that employees see them and those days are not counted as absent.*

Acceptance criteria
- **Add holiday**: Holiday name (e.g. "Diwali"), Start date, End date (not before start), Note (optional), Visibility: **Published — employees can see it** or **Hidden — only admins can see it**.
- Success: "Holiday added. Employees can see it now." / "Holiday updated."
- The **Holiday list** (searchable) shows each holiday with date badge, status tag (Published / Hidden / Archived), timing tag, **Edit** and **Archive**.

**ADM-32 · Remove a holiday**
*As the Admin, I want to archive a holiday that was cancelled, so that the day counts as a working day again.*

Acceptance criteria
- **Archive** confirms "Employees will no longer see this holiday, and the day will count as a normal working day." Success: "Holiday archived."
- Archiving or hiding a holiday in a month that already has payroll does **not** flag that payroll for review; the Admin must regenerate affected slips manually.

---

### 4.10 Announcements

**ADM-33 · Write and publish a notice**
*As the Admin, I want to send a notice to all employees, so that everyone learns about closures and policies at once.*

Acceptance criteria
- **New announcement**: Title, Message, Show from (optional), Hide after (optional). A hint explains timing: "Goes out as soon as you publish, and stays until you archive it." or "Goes out on <date> at 9:00 am, and is shown until the end of <date>." (BR-8.3).
- Writing mostly in capital letters shows "This is written in capital letters, which is harder to read on a phone. Normal sentence case works best."
- **Save draft** → "Draft saved." **Publish** → "Announcement published. Employees can see it now." or "Announcement scheduled: employees will see it on <date> at 9:00 am."

**ADM-34 · Know how many people a notification reaches**
*As the Admin, I want to see notification reach, so that I know whether to also tell people another way.*

Acceptance criteria
- A line at the top: "Phone notifications reach 18 of 24 active employees (21 devices: 15 web, 6 app)." If web push is not configured on the server, it starts with a warning.
- Each published announcement shows its outcome: "Phone notification will be sent at the scheduled time", "…is being sent…", or "Phone notification sent to 19 of 21 devices · 24 employees targeted · 2 failed". The list refreshes itself while sending is in progress.

**ADM-35 · Manage announcements**
*As the Admin, I want to edit drafts and take down old notices.*

Acceptance criteria
- Filter: All statuses, Drafts, Published, Archived, Expired.
- Drafts: **Edit**, **Publish**. Published: **Archive** ("Employees will no longer see this announcement.").
- Published notices cannot be edited (BR-8.4); archive and write a new one instead.

---

### 4.11 Yearly report

**ADM-36 · See an employee's year**
*As the Admin, I want month-by-month totals for one employee, so that I can prepare appraisals and answer attendance disputes.*

Acceptance criteria
- Employee and Year (current and 4 previous) selectors.
- Totals: Present, Absent, Late marks, Half days, LOP days, Hours worked.
- One row per month from the employee's start (later of joining month and the first attendance in the system) up to the current month: hours worked, a present/LOP bar, present, late, half days, LOP. Months with no data show "No attendance".
- "For daily detail and CSV export, use Attendance."

---

### 4.12 Office location

**ADM-37 · Set the office geofence**
*As the Admin, I want to capture the office location and allowed radius, so that employees can only punch when they are actually at the office.*

Acceptance criteria
- With no office set: "No office location is set, so nobody can punch in yet. Stand inside the office and capture the location."
- **Use my current location** takes a precise reading (waits up to 20 s for ±15 m). Shows Latitude, Longitude and the reading's accuracy; "New location captured. Press 'Save office settings' to apply it."
- Fields: Office name, Floor / label, Allowed radius (20–5000 m; presets 50 m, 100 m, 200 m, 500 m, 1 km), Maximum GPS error — phones (10–1000 m), Maximum location error — laptops (10–5000 m).
- Saving a reading worse than ±50 m asks "Save a weak GPS reading?" → **Save anyway** / **Capture again**.
- Success: "Office location saved. Attendance punches are now checked against these settings." Changes apply to the next punch.

**ADM-38 · Tie punches to the office network**
*As the Admin, I want to register the office internet address, so that punches sent from mobile data are flagged for review.*

Acceptance criteria
- *Office internet address(es)* accepts a comma-separated list. "This device is on 203.0.113.7" with **Add this address** (shows "Added" once present).
- Hint explains adding it from a phone and a laptop (IPv4 vs IPv6), and that a changed ISP address will cause flags until updated (BR-2.9).

Rules & edge cases
- Only one office is active at a time; saving makes any other office inactive (BR-2.2).

---

### 4.13 Change password

**ADM-39 · Change my admin password**
*As the Admin, I want to replace the initial server password, so that only I can access the admin account.*

Acceptance criteria — same as EMP-23: current password, new (8+ characters, not the admin ID, not the same as current), confirm; other devices are signed out.

---

## 5. What the Admin cannot do

| Not possible | Who can / workaround |
|---|---|
| Correct punch times, move a record to another date, override a day's status | Super admin (**Correct** on Attendance) |
| Punch attendance | Employees only |
| Create or reset another admin account | Database / server settings |
| See the audit log on screen | Exists on the server (`/api/admin/audit-logs`), no page yet |
| Target holidays or announcements at one office/department | Supported by the API, not by the screens |

---

## 6. Observations & gaps (analyst notes)

| # | Observation | Impact | Suggestion |
|---|---|---|---|
| A-1 | Only **one** Admin account may exist (server start-up check) | No cover when the Admin is on leave; shared credentials are tempting | Allow several named Admin accounts |
| A-2 | Audit log is collected in detail but has **no screen** | Disputes need a developer to query the database | Add an Audit log page with search |
| A-3 | Holiday and announcement targeting by office/department exists in the API but the forms always send "all" | Multi-office or department notices are not possible from the UI | Expose audience pickers |
| A-4 | Salary structures (per-employee gross saved with an effective date) exist in the API, but payroll asks for the gross each month, starting at 0 | Re-typing gross every month risks errors | Prefill gross from the latest salary structure |
| A-5 | Archiving or hiding a holiday does not flag payroll for review (leave and corrections do) | A slip can stay published with outdated holiday days | Flag affected months when holidays change |
| A-6 | Leave decisions cannot be reversed or edited from the screen (only deleted) | Mistaken approvals need delete-and-recreate | Add edit / revert-to-pending |
| A-7 | No employee notification for leave decisions | Admin gets follow-up questions | Notify on approve/reject |
| A-8 | Payroll can be deleted in any status, including Published | An accidental delete removes the employee's slip | Restrict delete to Needs approval, or require unpublish first |
| A-9 | Disabling sets the leaving date to **today**; there is no field for a different last working day | Back-dated exits need manual LOP edits | Ask for the last working day when disabling |
