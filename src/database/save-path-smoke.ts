import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from 'src/app.module';
import { QuestionService } from 'src/question/question.service';
import { QuestionEntity } from 'src/question/question.entity';
import { BankQuestionEntity } from 'src/question-bank/bank-question.entity';
import { QuizEntity } from 'src/quiz/quiz.entity';

/**
 * npm run smoke:save-path
 *
 * Writes one question through the real save path against the real database and removes it again.
 *
 * Why this exists: the unit tests run on sqlite, and sqlite accepts SQL that Postgres refuses (for
 * example FOR UPDATE over the nullable side of an outer join, which broke saving exam questions on
 * production). This script boots the app against the database in the environment and saves a real
 * question, so a Postgres-only failure shows up before a deploy instead of after one.
 *
 * It leaves nothing behind: the question, its bank copy and the choices are deleted at the end.
 * It refuses to run against a published exam or one a student already started.
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const data = app.get(DataSource);
  const questions = app.get(QuestionService);
  let questionId: number | null = null;
  let bankId: number | null = null;
  try {
    // a draft exam of a real teacher: the save path refuses once a student started one
    const [quiz] = (await data.query(
      `SELECT q.id, c."instractorId" AS "teacherId"
         FROM quiz_entity q
         JOIN courses c ON c.id = q."courseId"
        WHERE q."isPublished" = false
          AND NOT EXISTS (SELECT 1 FROM quiz_attempt_entity a WHERE a."quizId" = q.id)
        ORDER BY q.id DESC
        LIMIT 1`,
    )) as { id: number; teacherId: number }[];
    if (!quiz) {
      console.log('SKIP: no draft exam without attempts to write into');
      return;
    }

    const order = Number(
      (
        (await data.query(
          `SELECT COALESCE(MAX("order"), 0) + 1 AS next FROM question_entity WHERE "quizId" = $1`,
          [quiz.id],
        )) as { next: number }[]
      )[0].next,
    );
    const text = `سؤال فحص الحفظ ${new Date().toISOString()}`;
    const saved = await questions.addQuestins(quiz.teacherId, {
      quizId: quiz.id,
      questions: [
        {
          question: text,
          type: 'mcq' as any,
          mark: 1,
          order,
          choices: [
            { text: 'أ', isCorrect: true, order: 1 },
            { text: 'ب', isCorrect: false, order: 2 },
          ],
        } as any,
      ],
    } as any);

    const savedId = Number((saved as any)[0].id);
    questionId = savedId;
    const examRow = await data.getRepository(QuestionEntity).findOne({ where: { id: savedId } });
    if (!examRow) throw new Error('the question was not saved');

    // the bank must have received its copy, and the exam question must point back at it
    const copy = await data
      .getRepository(BankQuestionEntity)
      .findOne({ where: { originQuestionId: savedId } });
    if (!copy) throw new Error('the question saved but no bank copy was written');
    bankId = copy.id;
    if (examRow.bankQuestionId !== copy.id) {
      throw new Error('the bank copy exists but the exam question does not point at it');
    }
    console.log(`PASS: saved question ${questionId} on exam ${quiz.id} and bank copy ${copy.id}`);
  } finally {
    // leave the database exactly as it was
    if (questionId) await data.getRepository(QuestionEntity).delete({ id: questionId });
    if (bankId) await data.getRepository(BankQuestionEntity).delete({ id: bankId });
    await app.close();
  }
}

main().catch((error) => {
  console.error('FAIL:', error?.message ?? error);
  process.exit(1);
});
