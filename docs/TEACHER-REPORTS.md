# Teacher reports

A page for the teacher that answers "which course is working, and which is not". It is separate from
الإحصائيات (the dashboard): the dashboard is the quick look, the reports page is the per-course breakdown.

## Endpoint

    GET /api/reports/teacher?period=month|quarter|year|all      (instructor only)

The teacher id comes from the token, never from the query, so one teacher cannot read another's numbers.
An unknown `period` reads as `month`.

## What a row means

| Field | Where it comes from |
| --- | --- |
| `students` | rows in `enrollments` for that course (the same count as the course's student list) |
| `completedStudents` | those enrollments with `status = 'completed'` |
| `activeStudents` | the rest |
| `completionPercent` | completed / students, rounded to a whole percent |
| `avgProgressPercent` | for each student, completed lessons / the course's lessons (capped at 100%), averaged. Lessons of a deleted unit do not count. A course with no lessons reads as 0. |
| `revenuePeriod` | `SUM(purchase.amount)` where `status = 'PAID'` and `paidAt` is inside the chosen period |
| `revenueTotal` | the same, from the beginning |

Money means accepted transfers, the exact rows the platform commission counts (`paidAt`, not the moment
the receipt was sent), so a report and an invoice for the same month always agree. A subscription code
writes a PAID row too, so a free seat still shows what it was worth.

The period boundary is a Cairo month (`Africa/Cairo`), again the same boundary the commission uses.

`overall` is the same numbers over every course. Its progress average is weighted by how many students
each course has, so a course with one student does not weigh the same as one with two hundred.

## Not in it

- No revenue from anything but accepted purchases: no refunds column yet, because a cancelled
  subscription moves its purchases to `FAILED`, which already leaves the totals.
- Nothing about a subscription ending: access has no expiry on the platform today, so there is
  nothing to renew yet.
