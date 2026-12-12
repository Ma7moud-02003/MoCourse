# Student badges and lesson notes (wave 4)

## Badges (`/api/badges`)

A badge is earned from the student's own exam grades and progress. The rules are plain functions in
`src/badges/badges.calc.ts`; the tests are in `src/badges/badges.spec.ts`.

| Badge | Tier | Rule |
| --- | --- | --- |
| أول خطوة | عادي | finished one lesson |
| أول امتحان | عادي | submitted one exam |
| مواظب | مميز | finished lessons on 5 different days (Cairo days) |
| متفوّق | مميز | 90% or more in an exam |
| بتتحسّن | مميز | an exam 15 points above the exam before it in the same course |
| خلّصت الكورس | مميز | finished the course and the teacher closed it (one per course) |
| الدرجة النهائية | جامد | 100% in an exam |
| ثلاثية التفوّق | جامد | 3 exams in a row, each 90% or more |
| الأول على الكورس | أسطوري | best average in a closed course, at least 80%, among 3 students or more (one per course; a tie shares it) |

Tier names are the owner's own (عادي / مميز / جامد / أسطوري), not silver/gold, which would read like a plan.

- `GET /api/badges/me`: the student's badges, locked ones included, with progress for the ones that count something.
- `GET /api/badges/student/:studentId`: teacher only, earned badges of a student who is in one of his courses (403 otherwise).
- Badges are worked out when the page is read and written once to `student_badge_entity`; a badge is never taken back.
  There is no push when one is earned: the student sees it, marked new for 3 days, when he opens the page.

## Lesson notes (`/api/lesson-notes`)

Private notes of a student on a lesson, optionally at a second of the video. Only the author reads, edits or deletes them
(someone else's note answers 404). The student has to be able to open the lesson (enrolled), 2000 characters per note,
100 notes per lesson.

- `GET /api/lesson-notes/lesson/:lessonId`: timed notes first in video order, then the rest in writing order
- `POST /api/lesson-notes/lesson/:lessonId` `{ body, second? }`
- `PATCH /api/lesson-notes/:id` `{ body }`, `DELETE /api/lesson-notes/:id`
- `GET /api/lesson-notes/mine?courseId=`: all of them with lesson and course titles

## Deploy

Migration `1764000000029-BadgesAndLessonNotes` creates two tables and changes nothing existing. Run
`npm run migration:run` before the new code starts (production does not sync).
