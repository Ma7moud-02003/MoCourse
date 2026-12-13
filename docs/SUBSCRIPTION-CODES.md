# Student contact numbers, free enrolment by email, subscription codes

Wave 1 of the new feature list. Three things, one migration (`1764000000026-StudentContactAndSubscriptionCodes`).

## 1. Contact numbers on the student profile

`users."phone"` (the student's own number) and `users."guardianWhatsapp"` (his parent's WhatsApp number).

- **Contact data only.** Students sign in with the phone number; teachers and admins use email. No code is sent to the phone.
- Both are optional and can be cleared by sending an empty string.
- Stored in one shape: international, starting with `+`. `01012345678`, `00201012345678` and `+20 101 234 5678` all
  become `+201012345678`, so a WhatsApp link never has to guess the country.
- Who sees them: the teacher of a course the student is enrolled in (through the course roster the backend already
  limited to that teacher, or an admin). Nobody else. Assistants do not see them.

Endpoints: `PATCH /api/user/contact` (the student saves his own), and the fields arrive inside the roster of
`GET /api/enrollment/students/:courseId`.

## 2. Free enrolment by email

`course_invites` holds one row per (course, email).

- The email already has an account: the student is enrolled immediately, for the whole course, and is notified.
  No `purchase` row is written, because no money moved.
- No account yet: the invite waits (`status = 'pending'`) and an email goes out with
  `FRONTEND_URL/register?email=...&invite=<token>`. The moment that email has a confirmed account (code verified,
  phone-based sign-up when verification is off) `CourseInviteService.claimForUser` enrols it and marks the
  invite accepted. The teacher does not have to do anything again.
- A teacher account cannot be added this way, and a student already in the course is refused.
- If the mail cannot be sent, the teacher gets the link in the response so he can send it himself.

Endpoints: `POST /api/course-invites`, `GET /api/course-invites/course/:courseId` (still pending),
`PATCH /api/course-invites/:id/revoke`.

## 3. Subscription codes

`subscription_codes`: one code, one course, single use, optionally tied to one email, optionally expiring,
revocable. Eight characters from an alphabet with no `0/O` and no `1/I`, because students read them aloud.

- **States**: available, used, revoked, expired. A used code stays "used" even after its date passes, so the teacher
  always sees who used it. The end of the chosen day counts, in Africa/Cairo.
- **Who may make them**: the course's teacher (or an admin). The teacher chooses what each code opens: the
  **whole course**, or **one section** of it (`sectionId` empty or set).
  - A whole-course code needs a course that is sold as a whole course (`sellMode` COURSE or BOTH).
  - A section code needs a course sold by the section or both (not COURSE), and the section must belong to that
    course, not be deleted, and have its own price. The codes page shows only the sections that have a price.
- **Using one**: the student types it on the course page. The code is locked, re-checked, marked used, and one
  `purchase` row is written with `status = PAID`, `source = 'code'`, `subscriptionCodeId` set and `paidAt = now`.
  A whole-course code enrols him for the whole course (`enrollments.wholeCourseAccess`); a section code opens that
  section only (a `section_access` row), the same way buying a single section does. If an older refused request for
  the same thing exists (whole course, or that same section), that row becomes the accepted one, because the unique
  indexes allow only one row per student per course (section empty) or per student per section.
- **Wrong tries**: five wrong codes per student per hour (`subscription_code_attempts`, counted over the last hour,
  so no reset job). Only a code that does not exist counts; a real code that is expired or used does not burn a try.

Endpoints: `POST /api/subscription-codes` (make), `GET /api/subscription-codes/course/:courseId` (list),
`PATCH /api/subscription-codes/:id/revoke`, `POST /api/subscription-codes/redeem` (student).

## How a code counts in the platform commission

A code does not move money and **nothing is taken from a teacher's balance**. The `PAID` purchase row it writes is
exactly what the monthly calculation already counts (`docs/PLATFORM-COMMISSION.md`): the price of **what the code
opens** at the moment of redemption (`discountPrice ?? price` of the whole course, or of that section) becomes part
of that month's earnings, and the 10% is worked out on it in the amount the teacher owes for the month and pays
manually, like every other month.

Two consequences worth knowing:

- The teacher's "total profit" figure includes the code, because the platform counts it as an earning.
- A code purchase has no proof and no `submittedAt`, so it never appears in "today's transfers" or in the join
  requests list (`source = 'code'` is filtered out of those).

Who already owns something is decided per scope: a whole-course code is refused for a student who already has the
whole course; a section code is refused for a student who already owns that section or the whole course, and he
keeps what he has.

Open decisions, not settled in code: whether the price used should be the one at generation time instead of
redemption time, and whether a code may be used on a course that is later hidden.
