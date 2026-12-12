# الواجب (homework)

The teacher writes a homework on one lesson of his course. The student opens that lesson, sees the
homework, photographs his solution and hands it in. The teacher reads it and writes the correction.

## What the teacher does

- **يكتب الواجب على درس**: a title, the required work (المطلوب), an optional deadline (آخر ميعاد
  للتسليم) and an optional total mark (الدرجة من كام).
- He can change the words, the deadline or the total mark afterwards, and he can delete the homework.
- **يصحّح**: the homework page lists every student of the course with what each one handed in. He
  opens a solution, writes the correction, and gives a mark if the homework has a total.
- He can correct the same solution again later (the mark and the words are replaced).

## What the student does

- The homework shows on the lesson page with its state: لم تسلّم / مستني التصحيح / اتصحح.
- He photographs his solution: one to four photos, straight from the phone camera or from the gallery.
- He can hand in again (replace the photos) **until the teacher corrects it**. After the correction
  the solution is closed, so the correction always describes the photos it was written about.
- He sees the teacher's words and his mark, and nobody else's: a student never sees another
  student's solution.

## Notifications

- A new homework reaches every student of the course (`واجب جديد`), except a student the teacher
  suspended.
- The correction reaches the student who handed in (`واجب اتصحح`).

## Photos

The browser uploads each photo straight to Cloudinary (`kind: "homework"`, folder
`homework/images`, up to 10 MB per photo), then sends the `publicId` back. The API reads the asset
again at Cloudinary and checks the folder, the size and the real image bytes before saving it, so a
public id from somewhere else is refused and deleted. The same rule the exam pictures use.

## Rules the API keeps

- Only the course's own teacher (or an admin) writes, changes, deletes or corrects. Anyone else gets
  the same `404` as for a homework that does not exist.
- Only a student who is in the course, and not suspended from it, sees the homework of a lesson or
  hands in a solution.
- A homework on a lesson inside a deleted unit cannot be created: the students cannot see that unit.
- A mark is refused when the homework has no total, and when it is above the total. Lowering the
  total below a mark that was already written is refused too.
- A correction needs the words, a mark, or both.

## Endpoints

| Method | Path | Who |
| --- | --- | --- |
| POST | `/api/homework` | teacher: write it on a lesson |
| GET | `/api/homework/course/:courseId` | teacher: every homework of the course, with counts |
| GET | `/api/homework/:id` | teacher: one homework and the whole roster |
| PATCH | `/api/homework/:id` | teacher: change it |
| DELETE | `/api/homework/:id` | teacher: delete it and its photos |
| POST | `/api/homework/:id/review` | teacher: correct one student's solution |
| GET | `/api/homework/lesson/:lessonId` | student: the homework of a lesson and his own solution |
| GET | `/api/homework/mine` | student: "واجباتي" — every homework in his courses, newest first |
| POST | `/api/homework/:id/submission` | student: hand in, or replace the photos |

## Tables

- `homework`: the assignment. `courseId` is copied from the lesson, so the course's homework is one
  query. Deleting the lesson or the course deletes its homework.
- `homework_submission`: one row per student per homework (unique rule): the photos (jsonb), the
  student's note, and the teacher's correction (`mark`, `feedback`, `reviewedAt`).

Migration: `1764000000028-Homework`. It creates the two tables, their indexes and foreign keys, and
adds `homework` to the notifications enum. It touches no existing table or row.
