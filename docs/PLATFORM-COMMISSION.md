# Platform commission (10% a month, first month free)

What the platform takes from each teacher's monthly earnings, how it is worked out, and what happens when
it is not paid. **Everything here is off unless `COMMISSION_ENABLED=true`.** With the flag off the endpoints
answer `404`, the block never runs, and no invoice is ever written.

The money itself never passes through the platform: a student transfers straight to his teacher, so the
platform cannot deduct its cut. It works out what the teacher owes for the month, shows it to him with a due
date, and takes his transfer the same way students pay: a manual transfer the admin confirms.

## The amount

For one teacher and one month:

    earnings   = sum of the amounts of every transfer the teacher ACCEPTED in that month
    commission = ceil(earnings * 10 / 100)          (whole pounds, rounded up)

- **What counts as earnings**: only purchases with status `PAID` (a transfer the teacher or his assistant
  accepted). A request still waiting for review, a rejected one, and a free-preview lesson count for nothing.
- **Which month a transfer belongs to**: the moment it was **accepted** (`purchase.paidAt`), not the moment
  the student sent the receipt. A receipt sent on the 30th and accepted on the 2nd is next month's earning.
- **Rounding**: up to the whole pound. The platform never collects less than 10%, and the teacher never pays
  more than 1 pound over it (305 → 31, 311 → 32, 1000 → 100).
- **Section sales and whole-course sales** are both counted, because both are rows on `purchase`.
- **Currency**: EGP, the same whole-pound numbers the courses are priced in. No piasters anywhere.

## First month free

A teacher's **first month that has any earnings** is free: the invoice exists, its amount is 0, and it says
"شهر مجاني". Every month after that is charged normally. Months with no earnings get no invoice at all, so a
teacher who joins in December and makes his first sale in March is free in March, not in December.

The first month is the earliest month with earnings across his whole history, so it is stable. A month already
marked free is never recalculated, even if older data is imported later: when the record is ambiguous the
teacher keeps the free month.

## Month boundaries (Africa/Cairo, not UTC)

- A period is `YYYY-MM` in **Africa/Cairo**. A transfer accepted at 00:30 on the 1st belongs to the new month
  even though it is still the previous month in UTC. This is deliberate: the teacher's month is the month he
  lives in.
- The month `now` is in is **still open**: it is shown to the teacher as "الشهر الحالي" with a running total,
  and it is never invoiced. Only months that have ended are.
- **Due date** = the month's end + 7 days, at 00:00 Cairo. For November 2026 that is 2026-12-08 00:00 Cairo:
  the teacher has all of December 7th, and the block starts at midnight.
- **A late acceptance changes the month it belongs to** while that month's invoice is still unpaid: the next
  run recalculates it and the teacher is told the new amount. Once an invoice is marked paid it is frozen, and
  the admin list shows a `drift` row (`recorded` vs `recalculated`) so a difference is visible instead of lost.
- An unpaid invoice for a month that no longer has any earnings (a purchase row was removed) is voided.

## When it runs

There is no cron in the app (it is a serverless Nest app on Vercel), so the calculation runs in two places,
both idempotent:

1. `POST /api/admin/commission/run` — the month-end run an admin triggers. It recalculates every month that
   has ended and notifies the teachers whose amount is new or went up.
2. Every time a teacher opens `GET /api/teacher/commission`, so he always sees the truth without an admin
   having to press anything.

If the platform ever gets a scheduler, the same `sync()` is the only thing it needs to call.

## The block

`POST /api/course`, `POST /api/section` and `POST /api/lesson` call `CommissionService.assertCanAddContent`
first. When the teacher has an invoice past its due date and unpaid, they answer **403** with a message that
says what he owes, for which month, when it was due, and how to pay.

**Blocked**: creating a course, creating a section, creating a lesson.
**Not blocked**: everything else. His existing courses and lessons stay up, he can edit them, publish or hide
them, upload videos and files to existing lessons, add exams and questions, delete things, and every student
already enrolled keeps full access, progress and certificates. Nobody else is affected: a student never sees
this, and an admin is never blocked.

A teacher who has sent the transfer but is waiting for the admin sees the same block with one extra line
saying his notice arrived and confirmation is pending. Invoices that are unpaid but not yet past their due
date never block anything.

## Endpoints

Teacher (`Instructor` role):

- `GET /api/teacher/commission` → `{ enabled, ratePercent, dueDays, currency, pay[], payOwner, current{period,label,earnings,freeMonth,estimatedAmount}, invoices[], totals{outstanding,awaitingReview,paid}, block{blocked,amount,months,dueAt,awaitingAdmin,nextDueAt,message} }`.
  With the flag off it answers `{ enabled: false }`.
- `POST /api/teacher/commission/:id/paid` `{ note? }` → the teacher says he transferred the money, with the
  reference he typed. Only his own invoice; only while something is owed.

Admin (`admin` role):

- `GET /api/admin/commission?period=YYYY-MM` → every teacher's invoice with name and email, totals, and the
  drift flag on settled months.
- `POST /api/admin/commission/run` `{ period? }` → the month-end run (syncs, then returns the same list).
- `PATCH /api/admin/commission/:id` `{ status: 'paid' | 'pending', note? }` → confirm a transfer, or undo a
  wrong confirmation. Both are written to the admin log.

## Turning it on

1. Run the migration: `npm run migration:run` (adds `purchase."paidAt"`, backfilled from `enrolledAt` for rows
   already `PAID`, and the `commission_invoices` table).
2. Set the platform's own payment numbers, or the teacher page shows nothing to pay to:
   `COMMISSION_PAY_INSTAPAY`, `COMMISSION_PAY_VODAFONE`, `COMMISSION_PAY_ORANGE`, `COMMISSION_PAY_BANK`,
   `COMMISSION_PAY_OWNER`.
3. Set `COMMISSION_ENABLED=true`. Set it back to anything else to switch the whole feature off again; the
   invoices already written stay in the database untouched.

The rate (10%) and the grace period (7 days) are constants in `src/commission/commission.config.ts`.

## Deliberately not built

- No automatic deduction: the platform cannot take money from a transfer it never sees.
- No refund or credit path: if a teacher overpays, the admin records what happened in the invoice note.
- No proration or mid-month plan changes: the rate and the first-month-free rule apply to whole months.
- No scheduled job (see above), and no frontend page yet: the API above is what a page would read.
- Earnings come from `purchase` rows that still exist. Deleting a course with purchases is already blocked by
  the database; a purchase row that disappears takes its earning with it, unless the invoice is settled.
