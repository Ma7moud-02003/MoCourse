import { BankQuestionEntity } from './bank-question.entity';
import { QuestionEntity } from 'src/question/question.entity';
import { QuestionDifficulty } from 'src/utils/enums/difficulty.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';

/**
 * Copying between the bank and an exam.
 *
 * The copy is deliberate in both directions: the bank is a library the teacher keeps editing, and
 * an exam a student already sat must never change because a question was edited or deleted in it.
 * Copying inside the exam's own transaction keeps the two in step.
 */

export type BankScope = {
  teacherId: number;
  grade: CourseLevel | null;
  courseId: number | null;
  sectionId: number | null;
  lessonId: number | null;
};

type ExamQuestionLike = {
  id: number;
  type: any;
  question: string;
  mark: number;
  order: number;
  imageUrl?: string | null;
  imagePublicId?: string | null;
  choices?: { text: string; isCorrect: boolean; order: number }[];
};

/**
 * Every question just written inside an exam also lands in the teacher's bank, so his exams build
 * the bank as he works. `difficulties[i]` is the difficulty the teacher gave question i (the form
 * may leave it out; then it is medium).
 */
export async function copyExamQuestionsIntoBank(
  manager: any,
  scope: BankScope,
  quizId: number,
  questions: ExamQuestionLike[],
  difficulties: (QuestionDifficulty | undefined)[] = [],
): Promise<void> {
  if (!questions.length) return;
  const repo = manager.getRepository(BankQuestionEntity);
  for (let i = 0; i < questions.length; i++) {
    const source = questions[i];
    const saved = await repo.save(
      repo.create({
        teacherId: scope.teacherId,
        grade: scope.grade,
        courseId: scope.courseId,
        sectionId: scope.sectionId,
        lessonId: scope.lessonId,
        type: source.type,
        difficulty: difficulties[i] ?? QuestionDifficulty.MEDIUM,
        question: source.question,
        mark: source.mark,
        imageUrl: source.imageUrl ?? null,
        imagePublicId: source.imagePublicId ?? null,
        originQuizId: quizId,
        originQuestionId: source.id,
        choices: (source.choices ?? []).map((choice) => ({
          text: choice.text,
          isCorrect: choice.isCorrect,
          order: choice.order,
        })),
      }),
    );
    // the exam question remembers where it came from, so the screens can say so
    await manager.update(QuestionEntity, source.id, { bankQuestionId: saved.id });
  }
}

/** The rows to insert for one bank question used in an exam, at the given order. */
export function examCopyOf(bank: BankQuestionEntity, order: number): Partial<QuestionEntity> {
  return {
    question: bank.question,
    type: bank.type,
    mark: bank.mark,
    order,
    imageUrl: bank.imageUrl,
    imagePublicId: bank.imagePublicId,
    bankQuestionId: bank.id,
    choices: (bank.choices ?? []).map((choice) => ({
      text: choice.text,
      isCorrect: choice.isCorrect,
      order: choice.order,
    })) as any,
  };
}
