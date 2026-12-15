# Super Admin Guide — Persona and User Stories

Role: **Super admin** · Sign-in tab: **Admin** · Story prefix: **SA**

Back to the [index](README.md) · Rules referenced as **BR-x.y** are in [04-business-rules.md](04-business-rules.md) · Shared admin screens are specified in the [Admin guide](02-admin-guide.md).

---

## 1. Role definition

The Super admin is the highest-trust account. It can do **everything the Admin can** (every screen and action in the [Admin guide](02-admin-guide.md)) and, in addition, it is the only role allowed to **change the attendance record itself**: punch-in and punch-out times, the date a record belongs to, and the day's status. Because those changes feed payroll, every correction is permanently audited with before/after values and automatically sends affected payroll back for review.

| Attribute | Value |
|---|---|
| How the account exists | **No screen and no start-up step creates it.** A Super admin is a user record with role `SUPER_ADMIN` that has to be inserted (or an existing user's role changed) directly in the database, with an argon2id password hash. The server's "exactly one Admin" check counts only `ADMIN` accounts, so a Super admin can exist alongside the Admin |
| Number of accounts | Not limited by the system |
| Sign in | **Admin** tab of the sign-in screen, same as the Admin. Failed and successful sign-ins are audited |
| Top bar label | "Super admin" |
| Menu | Same as Admin (no Super-admin-only menu items today) |
| Unique capability | **Correct** button on the Attendance page, backed by the server endpoint `PATCH /api/super-admin/attendance/:employeeId/:date`, which refuses every other role ("Super-admin access required") |
| Punching | Not possible (no Employee ID) |
| Password | Changed on **Change password**. No screen can reset it |

### Permission delta versus Admin

| Capability | Admin | Super admin |
|---|:-:|:-:|
| All Admin screens and actions | ✅ | ✅ |
| See **Correct** on Attendance rows | — | ✅ |
| Change punch-in / punch-out time | — | ✅ |
| Add a punch to a day with none (e.g. forgot to punch in) | — | ✅ |
| Remove a punch | — | ✅ |
| Move a record to another date | — | ✅ |
| Override the day's status (Present, Late, Half day, Early leave, Absent, Incomplete) | — | ✅ |
| Return a day to the automatic, time-based status | — | ✅ |

---

## 2. Persona

> **Arjun Mehta — Director, Finance & Operations**
>
> | | |
> |---|---|
> | Age / tech comfort | 45 · laptop at the office, phone when travelling |
> | Responsibilities | Signs off salaries; final word on attendance disputes; owns compliance and records |
> | Goals | Fix genuine mistakes (a forgotten punch-out, a punch refused because of bad GPS, an employee on client visit) without opening the database; be sure every change is traceable; never pay on figures that changed after approval |
> | Frustrations | Being asked to "just change it" over chat with no record; not knowing whether a published slip still matches attendance |
> | How he works with the Admin | The Admin (Neha) collects correction requests and evidence; Arjun applies the corrections; Neha then regenerates and republishes the affected slips |
>
> **What success looks like for Arjun:** each correction takes under a minute, the message tells him exactly which payroll month was reopened, and the audit log can show who changed what, from what, to what, if anyone asks later.

---

## 3. Correction workflow

```mermaid
sequenceDiagram
  participant E as Employee
  participant A as Admin
  participant S as Super admin
  participant App as System
  E->>A: "I forgot to punch out on 12 Dec, left at 18:40"
  A->>A: Checks Attendance: 12 Dec shows "No punch-out"
  A->>S: Correction request with evidence
  S->>App: Attendance → employee → 12 Dec → Correct (punch out 18:40)
  App->>App: Saves record, marks it manually adjusted, writes before/after audit
  App->>App: Payroll for 2026-12 (if generated/approved/published) → Needs approval + review flag
  App-->>S: "Attendance corrected for Priya. Payroll for 2026-12 was reopened for review."
  A->>App: Payroll → regenerate / edit, approve, publish
  App-->>E: "Salary slip updated" notification
```

---

## 4. User stories — attendance correction

All corrections are made on **Attendance** in the table view (one employee, a single day, or **By day** for everyone). The **Correct** button is on every row, including days with no punch at all (absent days are listed as rows). It opens a panel titled "<Employee name> · <date>" with the eyebrow **SUPER ADMIN CORRECTION** and the note:

> "Times are in IST. Leave the status on Automatic unless you need to override it; for leave, record it under Leave instead. This writes directly to attendance and keeps a permanent before/after audit record. Approved or published payroll for the month is reopened for review."

Fields: **Attendance date** (cannot be in the future), **Status** ("Automatic (from punch-in time)" or Present, Late, Half day, Early leave, Absent, Incomplete), **Punch in** and **Punch out** (date-time pickers in IST, defaulting to 10:00 and 18:30 when first set). **Save correction** applies it.

**SA-01 · Complete a forgotten punch-out**
*As the Super admin, I want to add the missing punch-out time to a day, so that the day stops showing "No punch-out" and the hours are right.*

Acceptance criteria
- On a row with status INCOMPLETE, **Correct** opens with the existing punch-in filled and punch-out empty.
- Entering 18:40 and saving shows "Attendance corrected for Priya Sharma." and the row now shows the punch-out, the hours, and the time-based status.
- Working minutes are recalculated as punch-out − punch-in.

Rules & edge cases
- Punch-out must be after punch-in: "Punch-out must be after punch-in".
- A corrected shift cannot exceed 24 hours: "A corrected shift cannot exceed 24 hours". A punch-out on the next calendar day is allowed within that limit (useful for late-night work, which employees cannot record themselves).

**SA-02 · Fix a wrong punch-in time**
*As the Super admin, I want to change a punch-in time, so that an employee who arrived on time but could not punch (e.g. GPS failure) is not marked late.*

Acceptance criteria
- Changing the punch-in from 10:25 to 10:02 with Status on **Automatic** turns the day from Late to Present in every view (attendance, dashboard, history, payroll), because the status is derived from the punch-in time (BR-3).
- The punch-in time must fall on the attendance date: "The punch-in time must be on 2026-12-12."
- The original location details of the punch are kept; the punch is marked as manually adjusted by the Super admin.

**SA-03 · Record attendance for a day with no punch**
*As the Super admin, I want to add punches to a day marked Absent, so that an employee who was on an approved client visit is paid.*

Acceptance criteria
- On an Absent row (no record), **Correct** opens with empty punches. Entering punch-in and punch-out creates the record.
- With Status on Automatic, a record with both punches is stored as Present and then evaluated by punch-in time; with only a punch-in it is Incomplete.
- A punch-out without a punch-in is refused: "Punch-out requires a punch-in time".

**SA-04 · Override the day's status**
*As the Super admin, I want to set a status explicitly, so that an agreed exception (e.g. a late arrival excused by management) is honoured regardless of the punch time.*

Acceptance criteria
- Choosing a status other than Automatic stores it as an **override**: it wins over the time rule in every calculation (BR-3.6).
- Overriding to **Late** still counts a late mark towards the monthly penalty (BR-3.2); overriding to **Present** removes it.
- Overriding to **Absent** makes the day 1 LOP even if punches exist; **Half day** makes it 0.5 LOP.
- **On leave** is not offered in the screen; the note directs leave to the Leave page so the paid-leave balance and approval trail stay correct.

**SA-05 · Return a day to automatic**
*As the Super admin, I want to remove an earlier override, so that the normal time rules apply again.*

Acceptance criteria
- Saving with Status = **Automatic (from punch-in time)** clears the override; the day is evaluated from its punch-in time again.

**SA-06 · Remove punches**
*As the Super admin, I want to clear a punch that should not exist (e.g. recorded by someone else on the employee's phone), so that the day reflects reality.*

Acceptance criteria
- Clearing the punch-out leaves the day Incomplete (if it is in the past); clearing both punches leaves an Absent day.
- The record itself is not deleted; it stays marked as manually adjusted, with the before/after values in the audit log.

**SA-07 · Move a record to the correct date**
*As the Super admin, I want to move a record to another day, so that a punch saved against the wrong date is fixed.*

Acceptance criteria
- Changing **Attendance date** moves the punch clock times to the new date (punch-in keeps its time of day; a same-day punch-out moves with it).
- The new date cannot be in the future: "Attendance cannot be moved to a future date".
- If the target date already has a record: "An attendance record already exists on the target date". Correct or clear that one first.
- Payroll for **both** the original and the target month is reopened if it had been generated.

**SA-08 · Understand the payroll impact before and after saving**
*As the Super admin, I want to know which payroll months my correction reopened, so that I can tell the Admin what to republish.*

Acceptance criteria
- If the correction touches a month whose payroll is Needs approval, Approved or Published, that payroll returns to **Needs approval** with the review flag "Attendance was corrected by a super admin after payroll generation", and approval/publication details are cleared.
- If the day was, or becomes, an *On leave* day, every **later** month's payroll is reopened too, because the paid-leave balance carries forward (BR-4.8).
- The success message names the months whose **Approved or Published** payroll was reopened: "Attendance corrected for Priya Sharma. Payroll for 2026-11 was reopened for review." Months that were still *Needs approval* are flagged for review too but not named in the message.
- A reopened **Published** slip disappears from the employee's Salary slips until it is published again.
- The Dashboard's **Needs attention** shows "N payslips need review" for the Admin.

**SA-09 · Keep corrections invisible to employees but fully traceable**
*As the Super admin, I want employees to see corrected figures without internal notes, while every change stays auditable.*

Acceptance criteria
- Employees see the corrected times and status in Today, My attendance and their slip, but never the "manually adjusted", "adjusted by", "adjusted at", verification mode or location flags.
- The audit log entry `ATTENDANCE_MANUALLY_CORRECTED` stores: actor, role, IP, device, target `<EmployeeID>:<date>`, **before** (punch-in, punch-out, minutes, status, adjusted flag), **after**, and every payroll month affected with its previous and new status.
- Corrections are possible for disabled employees (former staff), for example to settle a final month.

---

## 5. User stories — oversight and governance

**SA-10 · Resolve flagged locations**
*As the Super admin, I want to review punches marked "Check location" and act on them, so that proxy attendance does not go unchallenged.*

Acceptance criteria
- On Attendance, filter the month and look for the red **Check location** tag; the tooltip lists the reasons (BR-2.9).
- If the punch is judged invalid, correct the day (SA-04 override to Absent, or SA-06 remove punches). If valid, no action is needed; the flag stays as history.

**SA-11 · Sign off payroll after corrections**
*As the Super admin, I want to approve and publish payroll myself when needed, so that salaries are released on figures I have checked.*

Acceptance criteria
- All Payroll actions in [ADM-25 to ADM-30](02-admin-guide.md#48-payroll) are available.
- After a correction, the affected slip shows "· Needs review". Regenerating it for that employee recalculates attendance and LOP from the corrected record; approving without regenerating asks "This payroll needs review…" → **Approve anyway**.
- The system does not enforce that the approver differs from the person who generated the slip (see S-3).

**SA-12 · Investigate a dispute**
*As the Super admin, I want to reconstruct what happened on a disputed day, so that I can answer the employee with facts.*

Acceptance criteria
- Attendance (single employee, single day) shows punch times, office label, distance from the office and any location flags.
- The Yearly report shows the month-by-month pattern.
- The full trail (punches, refused fake-GPS attempts, corrections, leave decisions, payroll changes, slip downloads) is in the audit log on the server; there is no audit screen yet (see S-2), so this needs a database query today.

---

## 6. Everything else the Super admin can do

The Super admin uses the shared screens exactly as described in the Admin guide:

| Area | Stories |
|---|---|
| Sign in, change password | [ADM-01](02-admin-guide.md#41-sign-in), [ADM-39](02-admin-guide.md#413-change-password) |
| Dashboard | [ADM-02 – ADM-06](02-admin-guide.md#42-dashboard--today-at-a-glance) |
| Attendance view, flags, CSV export | [ADM-07 – ADM-09](02-admin-guide.md#43-attendance) (+ **Correct**, section 4 above) |
| Employees | [ADM-10 – ADM-16](02-admin-guide.md#44-employees) |
| Offer letters | [ADM-17 – ADM-18](02-admin-guide.md#45-offer-letters) |
| Leave and paid-leave balances | [ADM-19 – ADM-22](02-admin-guide.md#46-leave) |
| EOD reports | [ADM-23 – ADM-24](02-admin-guide.md#47-eod-reports) |
| Payroll | [ADM-25 – ADM-30](02-admin-guide.md#48-payroll) |
| Holidays | [ADM-31 – ADM-32](02-admin-guide.md#49-holidays) |
| Announcements | [ADM-33 – ADM-35](02-admin-guide.md#410-announcements) |
| Yearly report | [ADM-36](02-admin-guide.md#411-yearly-report) |
| Office location | [ADM-37 – ADM-38](02-admin-guide.md#412-office-location) |

---

## 7. Correction decision guide

| Situation | Right tool | Why |
|---|---|---|
| Forgot to punch out | Super admin: **Correct** → add punch-out | Only way to complete the record |
| Could not punch in (GPS/phone failure) but was in the office | Super admin: **Correct** → add punch-in (and punch-out) | Time rule then applies normally |
| Late arrival excused by management | Super admin: **Correct** → status override Present | Keeps the real punch time on record |
| Employee was on leave but the day shows Absent | Admin: **Leave → Record leave** (Approved) | Uses the paid-leave balance and keeps an approval record |
| Payroll LOP should differ for a one-off reason, attendance is correct | Admin: **Payroll → Edit** LOP with a reason | Attendance stays factual; the reason is audited |
| Office closed unexpectedly for everyone | Admin: **Holidays → Add holiday** | Applies to everyone at once (then regenerate affected payroll, see A-5 in the Admin guide) |
| Punch looks fraudulent | Super admin: **Correct** → override Absent or remove punches | Keeps the original in the audit log |

---

## 8. Observations & gaps (analyst notes)

| # | Observation | Impact | Suggestion |
|---|---|---|---|
| S-1 | There is no supported way to create a Super admin (no screen, no server setting) | Depends on a developer with database access; easy to get wrong | Add a server setting or an owner-only screen to grant the role |
| S-2 | The detailed audit log has no screen | Corrections cannot be reviewed by the business without a developer | Add an Audit log page (filter by actor, action, employee, date) |
| S-3 | No separation of duties: the same account can correct attendance, generate, approve and publish payroll | Weak control for a finance process | Optionally require approval by a different account than the one that generated or corrected |
| S-4 | Employees cannot submit correction requests; requests arrive over chat | No trail of who asked for what | Add employee "Request correction" feeding a Super admin queue |
| S-5 | The correction panel does not show the location flags or distance of the punch being edited | The decision is made without the evidence on screen | Show punch details and flags inside the panel |
| S-6 | A correction reopens a Published slip silently for the employee (it disappears until republished) | Employees may think their slip was deleted | Notify the employee, or keep showing the old slip marked "being updated" |
| S-7 | "On leave" status override exists in the API but is hidden in the screen | Consistent with good practice (leave via the Leave page); documented here so it is not re-added without the balance implications | Keep hidden |
