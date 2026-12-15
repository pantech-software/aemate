# Business Rules Reference

Shared by all role guides. Rules are stated as the system enforces them today. Where a rule is configurable, the setting and its default are given.

Back to the [index](README.md).

---

## BR-1 Time and calendar

| Rule | Detail |
|---|---|
| BR-1.1 Business timezone | Every date (attendance day, EOD date, leave date, payroll month, CSV export) is the date in `APP_TIMEZONE`, default **Asia/Kolkata (IST)** |
| BR-1.2 Weekly off | **Sunday** is the only weekly off. It is never a working day, never absent and never LOP |
| BR-1.3 Today is not over | A working day with no punch **today** is not counted as absent until the day has passed |
| BR-1.4 Holidays | An *active* holiday applies to every employee unless it is limited to specific offices/departments (the API supports this; the admin screen creates company-wide holidays). Holidays are not working days and never LOP |

## BR-2 Punching attendance

| Rule | Detail |
|---|---|
| BR-2.1 Who can punch | Only signed-in, **active** employees. Admin and Super admin accounts cannot punch |
| BR-2.2 Office used | The employee's assigned office if it is active, otherwise the active office. In practice there is one active office: saving an office makes every other office inactive |
| BR-2.3 No office configured | Punches are refused: *"The office location has not been set up yet. Please contact admin."* |
| BR-2.4 Geofence check | Accepted when distance to office ≤ radius + the reading's GPS error. Radius is at least 20 m |
| BR-2.5 Accuracy limit — phones | GPS error must be ≤ the office's **phone limit** (default 100 m). Otherwise: *"Your GPS signal is too weak (±X m, needs ±Y m or better). Turn on precise location, move near a window, and try again."* |
| BR-2.6 Accuracy limit — laptops | Laptops have no GPS chip, so they get a looser **laptop limit** (default 500 m). The extra allowance added to the radius is still capped at the phone limit, so a rough laptop reading cannot stretch the geofence |
| BR-2.7 Outside the area | *"You are about X m from <office>. You need to be within R m to punch in."* |
| BR-2.8 Fake GPS (Android app) | When the Android app reports a mock-location provider, the punch is **refused** and the attempt is logged |
| BR-2.9 Integrity flags (recorded, not refused) | **Reused coordinates** (exactly the same point as a reading over 30 minutes old), **Impossible travel** (over 2 km and over 250 km/h from the previous reading within 3 h), **Off office network** (the office IPs are set and the punch came from another connection). Shown to admins as "Check location"; never shown to the employee |
| BR-2.10 One punch-in per day | A second punch-in (double tap, second device, retry) returns *"You have already punched in today."* with the saved time; the app shows it as done |
| BR-2.11 Punch-out needs punch-in | Same business day only. A punch-out after midnight finds no punch-in for the new date and is refused |
| BR-2.12 Too-soon punch-out | Refused within **2 minutes** of punch-in (treated as an accidental second tap) |
| BR-2.13 Early punch-out confirmation | Within **1 hour** of punch-in the app asks "Punch out now?" before sending |
| BR-2.14 Button settle time | After every punch the button ignores taps for 2.5 seconds |
| BR-2.15 Lost answer | If the connection drops after sending, the app asks the server whether the punch was saved instead of guessing or re-sending |
| BR-2.16 Working time | Punch-out minus punch-in, in minutes |

## BR-3 Daily status

Status is derived from the **punch-in time (IST)** every time a report, dashboard or payroll is calculated, unless a Super admin has overridden it (BR-3.6).

| Punch-in time | Status | Counts as | LOP |
|---|---|---|---|
| Up to 10:10 | Present | 1 present day | 0 |
| After 10:10 up to 10:30 | Late | 1 present day + 1 late mark | 0 (see BR-3.2) |
| After 10:30 up to 12:00 | Half day | 0.5 present day | 0.5 |
| After 12:00 | Absent · punched in late | Absent | 1 |
| No punch on a past working day | Absent | Absent | 1 |
| Punch-in but no punch-out on a past day | Incomplete ("No punch-out") | Not counted as present or absent in attendance totals | 0 (payroll treats it as present unless the admin adds it to LOP) |

| Rule | Detail |
|---|---|
| BR-3.1 Precedence for a day | Not employed (before joining / after leaving) → Holiday → Weekly off → Leave → status from punch |
| BR-3.2 Late-mark penalty (per month) | **3** late marks → **0.5** day LOP. **4 or more** → **1** day LOP. The penalty does not grow beyond 1 day |
| BR-3.3 Not-employed days | Days before the joining date or after the leaving date (set when an employee is disabled) are LOP for payroll |
| BR-3.4 Status shown at punch | The app tells the employee straight away: "It counts as late (after 10:10)", "…a half day (after 10:30)", or "Punch-ins after 12:00 count as absent for the day" |
| BR-3.5 Late compensation (informational) | Minutes late beyond 10:10 are compared with time worked beyond 8 hours and stored as compensated/uncompensated minutes. This does not currently change LOP |
| BR-3.6 Super admin override | A status chosen by a Super admin replaces the automatic status for that day. "Automatic" keeps the time rule |

## BR-4 Leave

| Rule | Detail |
|---|---|
| BR-4.1 Leave types | Casual, Sick, Earned, Other. "Unpaid" exists only to label older records |
| BR-4.2 Day count | Calendar days from start to end, **excluding Sundays**. Holidays inside the range are included in the stored count but do not use paid leave (the holiday takes precedence on that day) |
| BR-4.3 Overlap | A new or changed leave may not overlap a pending or approved leave of the same employee: *"There is already a pending or approved leave covering some of these dates."* |
| BR-4.4 Dates | End date must be on or after start date. Past dates are allowed (leave can be recorded after the fact) |
| BR-4.5 Paid or LOP | Each request says whether to **use paid leave**. Without it the days are LOP and the balance is kept |
| BR-4.6 Who decides | Employees submit as *Pending*. Admins approve or reject; admins can also record leave directly as *Approved* or *Pending* |
| BR-4.7 Cancelling | Employees can cancel only their own *Pending* requests. Admins can delete any leave |
| BR-4.8 Payroll impact | Creating, changing or deleting **approved** leave sends payroll for those months **and every later month** back to *Needs approval* (the balance carries forward) |

## BR-5 Paid leave balance

| Rule | Detail |
|---|---|
| BR-5.1 Policy start | `PAID_LEAVE_START_MONTH`, default **2026-12**. Before it, all leave except "Unpaid" was paid and there was no balance |
| BR-5.2 Earning | **1 day per month** the employee is employed (any part of the month) |
| BR-5.3 Carry forward | Unused days carry to the next month without limit |
| BR-5.4 Use order | Earliest leave day first. Days beyond the balance are LOP |
| BR-5.5 Pending requests hold days | A pending request that uses paid leave reserves its days, so two requests cannot spend the same day |
| BR-5.6 Availability | Shown for the month the leave starts, and never more than any later month can spare |
| BR-5.7 No balance left | Submitting with paid leave is refused: *"You have no paid leave left for <Month Year>. Submit it without paid leave; the days will be LOP."* |
| BR-5.8 Admin adjustments | Admins can add or remove whole or half days (±0.5 to ±60, not 0) with a reason of at least 3 characters, for the policy start month up to the current month. The balance never goes below 0. Adjustments can be undone. Each one sends payroll from that month onwards back for review |
| BR-5.9 Older leave | Leave recorded before the paid/LOP choice existed, and days a Super admin marks *On leave*, use the balance automatically |

## BR-6 EOD reports

| Rule | Detail |
|---|---|
| BR-6.1 One per day | One report per employee per report date |
| BR-6.2 Dates | Report date cannot be in the future. Past dates are allowed |
| BR-6.3 Draft | A draft can be saved with any content (even empty) and continued later |
| BR-6.4 Submit | Content is required to submit |
| BR-6.5 Employee edits | A submitted report can be edited by the employee **only on the business day it was submitted** (until 23:59 IST). It cannot be turned back into a draft, and its date cannot change |
| BR-6.6 Imported reports | Reports imported from WhatsApp can never be edited by employees |
| BR-6.7 Admin edits | Admins can edit any report at any time. Edits to submitted reports record "edited at / by" |
| BR-6.8 Deletion | Only admins can delete, permanently |

## BR-7 Payroll

| Rule | Detail |
|---|---|
| BR-7.1 When | A month's payroll can be generated from its **last day** onwards. Future months are refused |
| BR-7.2 Who is included | Employees active in the month, or disabled after the month began |
| BR-7.3 Gross | Entered by the admin per employee per month (monthly gross salary). Nothing is carried over automatically |
| BR-7.4 Earnings split on the slip | Basic **80%**, HRA **12%**, Allowance **8%** of gross. Each line is rounded to paise; the last line takes the remainder |
| BR-7.5 Daily rate | Monthly gross ÷ **calendar days** in the month |
| BR-7.6 LOP deduction | Daily rate × LOP days. LOP starts from attendance and can be overridden in half-day steps (0 to days in month), with an optional reason kept in the audit log |
| BR-7.7 Extra allowance | Optional one-off amount with its own label (default "Extra Allowance"). Added to gross, paid in full, not reduced by LOP |
| BR-7.8 Deductions | PF, Professional tax, TDS, Other deductions |
| BR-7.9 Net pay | Gross + extra allowance − LOP deduction − deductions. **Cannot be negative** |
| BR-7.10 Incomplete days | If the month has days without a punch-out, generation requires the admin to confirm. Those days are paid and shown as present unless added to LOP |
| BR-7.11 Status lifecycle | **Needs approval** (generated) → **Approved** → **Published**. Unpublish returns Published → Approved. Editing an Approved or Published slip returns it to Needs approval |
| BR-7.12 Regenerating | Allowed only while the slip is *Needs approval*; it replaces the figures |
| BR-7.13 Review flag | Set when attendance is corrected, approved leave changes, or paid leave is adjusted after generation. Approving a flagged slip asks the admin to confirm they reviewed it |
| BR-7.14 Employee visibility | Employees see only **Published** slips. Publishing notifies them (phone + bell): "Salary slip ready", or "Salary slip updated" when republished |
| BR-7.15 Slip PDF | Company header, employee details, attendance summary (calendar days, present, paid/unpaid leave, LOP, payable days), earnings, deductions, net salary in figures and words, authorised signatory. Unapproved slips carry a **DRAFT** watermark and no signature |
| BR-7.16 Slip reference | `SLIP-YYYYMM-<EmployeeID>` |

## BR-8 Holidays and announcements

| Rule | Detail |
|---|---|
| BR-8.1 Holiday visibility | *Published* (active) holidays are shown to employees and excluded from absence. *Hidden* holidays are admin-only. *Archived* holidays disappear and the days count as normal working days |
| BR-8.2 Announcement states | Draft → Published → Archived. A published announcement with a past "hide after" date shows as **Expired** |
| BR-8.3 Scheduling | "Show from" a future date publishes at **09:00 IST** that day. "Hide after" keeps it up until **23:59 IST** of that day |
| BR-8.4 Editing | Only drafts can change title, message or audience |
| BR-8.5 Audience | All employees (the API supports office/department targeting; the admin screen does not expose it) |
| BR-8.6 Phone notification | Sent **once** when an announcement goes live, to every targeted employee's registered devices |

## BR-9 Offer letters

| Rule | Detail |
|---|---|
| BR-9.1 File | PDF only, up to **5 MB**. The server checks the file content really is a PDF |
| BR-9.2 Recipient | One active employee per upload. The employee is notified at once (phone + bell) |
| BR-9.3 Privacy | An employee only ever sees their own letters |
| BR-9.4 Tracking | Admins see whether the letter was seen and when it was first downloaded, and whether the phone notification reached a device |
| BR-9.5 Retention | Files are stored in the database. Deleting removes the file; the audit log keeps its fingerprint (SHA-256), title and dates |

## BR-10 Accounts, sessions and security

| Rule | Detail |
|---|---|
| BR-10.1 Employee ID format | 2–10 letters followed by 1–10 digits, e.g. `AE0101`. Typed IDs are upper-cased and cleaned of invisible characters |
| BR-10.2 First password | The Employee ID. Changing it is recommended but not forced |
| BR-10.3 Password rules | At least 8 characters, at most 200, not the same as the login ID, different from the current password |
| BR-10.4 Sessions | Access token 15 minutes, refreshed automatically; refresh token 7 days |
| BR-10.5 Sign-out everywhere | Changing or resetting a password, or disabling an account, signs it out on every device immediately |
| BR-10.6 Sign-in limits | Per 15 minutes: 10 failed sign-ins per account, 50 per network (so a shared office Wi-Fi is not locked out by one person) |
| BR-10.7 Password hashing | argon2id; older hashes are upgraded on next sign-in |
| BR-10.8 Forgotten password | No self-service reset. Employees ask the Admin; the Admin uses **Reset password** |
| BR-10.9 Employee ID reuse | An ID that still has history (attendance, leave, EOD, payroll, salary settings, offer letters) cannot be given to a new person |
| BR-10.10 Audit log | Sign-ins (admin), punches, refused fake-GPS punches, leave actions, EOD actions, employee changes, password resets, office changes, holiday/announcement changes, payroll actions, slip downloads, offer-letter actions and attendance corrections are all recorded with actor, time, IP and device |

## BR-11 Notifications

| Rule | Detail |
|---|---|
| BR-11.1 Channels | Web push (browser / installed PWA, including iPhone 16.4+ from the Home Screen) and Expo push (mobile app) |
| BR-11.2 Triggers | Announcement goes live · salary slip published or republished · offer letter shared |
| BR-11.3 Devices | Up to 10 devices per employee (oldest dropped). A device belongs to whoever signed in on it last. Signing out stops notifications on that device |
| BR-11.4 In-app bell | Shows announcements, salary slips and offer letters; refreshes every minute; "Mark all as read" |
