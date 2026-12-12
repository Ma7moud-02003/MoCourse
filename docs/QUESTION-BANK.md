# Question bank

The teacher's own library of questions. He writes a question once, with its type, its difficulty
(سهل / متوسط / صعب), the grade and the lesson it belongs to, and uses it in as many exams as he likes.

## Tables

- `bank_question_entity`: the question itself (`teacherId`, `grade`, `courseId`, `sectionId`, `lessonId`,
  `type`, `difficulty`, `question`, `mark`, the optional picture, `originQuizId` / `originQuestionId` when it
  was written inside an exam).
- `bank_choice_entity`: its choices, same rules as an exam question (2 to 6 for multiple choice, exactly 2 for
  true/false, exactly one correct).
- `question_entity."bankQuestionId"`: which bank question an exam question was copied from.

## Endpoints (`/api/question-bank`)

| method | path | what it does |
| --- | --- | --- |
| POST | `/` | write a question (grade, or a lesson of one of his courses, which fills in its course and section) |
| GET | `/` | the bank: `grade`, `lessonId`, `courseId`, `difficulty`, `type`, `search`, `page`, `limit`; the answer also carries how many of each difficulty match, so a picker can show what is there |
| POST | `/auto-pick` | the one-click pick: `easy` / `medium` / `hard` counts, taken at random from what matches. Nothing is saved; it says what it found and what was missing |
| POST | `/into-exam` | put chosen questions into an exam (`quizId`, `questionIds`) |
| PATCH | `/:id` | edit a question, its choices, its difficulty, or where it belongs |
| DELETE | `/:id` | delete it from the bank |

Only the question's own teacher may read or change it, and a lesson, section or course he does not own is
refused. Every route needs a teacher or admin token.

## The two rules that matter

- **Using a question in an exam copies it.** The exam keeps its own rows, so editing or deleting the question
  in the bank never changes an exam a student already sat. The copy remembers `bankQuestionId`.
- **A question written inside an exam also lands in the bank.** The copy is made in the same transaction as the
  exam question, with the exam's grade, course, section and lesson, and the difficulty the teacher chose (متوسط
  when he left it out). That is how the exams he already wrote fill the bank: the migration copies every
  existing exam question in once.

Pictures are not deleted from Cloudinary when a bank question is deleted, because a copy of that picture may
still be sitting in an exam.

## Refused

- Adding questions to an exam once a student started it (same rule as every other question change).
- A question that belongs to another teacher.
- A pick of nothing, or of more than 100 questions at once.
- A question with no grade and no lesson: it would be filed nowhere.

Homework will pick from the same bank (grade, lesson, difficulty) when it is built; the endpoints here do not
assume the consumer is an exam.
