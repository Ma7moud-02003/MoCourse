import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { QuestionBankService } from './question-bank.service';
import { QuestionDifficulty } from 'src/utils/enums/difficulty.enum';
import { QuestionType } from 'src/utils/enums/questionTyoe.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';

const TEACHER = 7;

function choices(correct = 0) {
  return [
    { text: 'أ', isCorrect: correct === 0, order: 1 },
    { text: 'ب', isCorrect: correct === 1, order: 2 },
  ];
}

function make(overrides: {
  lesson?: any;
  section?: any;
  course?: any;
  rows?: any[];
  quizOwned?: boolean;
  missing?: boolean;
} = {}) {
  const saved: any[] = [];
  const bank: any = {
    create: jest.fn((row: any) => row),
    save: jest.fn(async (row: any) => {
      const withId = { ...row, id: 100 + saved.length };
      saved.push(withId);
      return withId;
    }),
    // the row being edited is the one asked for; a test can also say there is no such row
    findOne: jest.fn(async ({ where }: any) =>
      overrides.missing
        ? null
        : (overrides.rows ?? []).find((row) => row.id === where?.id) ??
          overrides.rows?.[0] ?? { id: where?.id ?? 1, teacherId: TEACHER, choices: [], difficulty: 'easy' },
    ),
    // the difficulty filter is the one that matters: each difficulty is asked for on its own
    find: jest.fn(async ({ where }: any) =>
      (overrides.rows ?? []).filter((row) => !where?.difficulty || row.difficulty === where.difficulty),
    ),
    findAndCount: jest.fn(async () => [overrides.rows ?? [], (overrides.rows ?? []).length]),
    delete: jest.fn(async () => ({})),
    createQueryBuilder: jest.fn(() => {
      const qb: any = {
        select: () => qb,
        addSelect: () => qb,
        where: () => qb,
        groupBy: () => qb,
        getRawMany: async () => [{ difficulty: 'easy', total: '2' }, { difficulty: 'hard', total: '1' }],
      };
      return qb;
    }),
    manager: { transaction: async (run: any) => run({ getRepository: () => ({ update: async () => ({}), delete: async () => ({}), save: async (x: any) => x, create: (x: any) => x }) }) },
  };
  const courses: any = { findOne: jest.fn(async () => overrides.course ?? null) };
  const sections: any = { findOne: jest.fn(async () => overrides.section ?? null) };
  const lessons: any = { findOne: jest.fn(async () => overrides.lesson ?? null) };
  const quizService: any = { verifyingInstractors: jest.fn(async () => overrides.quizOwned ?? true) };

  // a stand-in for the transaction the exam insert runs in
  const questionRepo: any = {
    create: jest.fn((row: any) => row),
    save: jest.fn(async (rows: any) => (Array.isArray(rows) ? rows : [rows]).map((row: any, i: number) => ({ ...row, id: 500 + i }))),
    createQueryBuilder: jest.fn(() => {
      const qb: any = { select: () => qb, where: () => qb, getRawOne: async () => ({ max: 4 }) };
      return qb;
    }),
  };
  const manager: any = {
    findOne: jest.fn(async () => ({ id: 9, course: { id: 3 } })),
    count: jest.fn(async () => 0),
    // syncTotalMarks sums the marks and writes the new total back on the exam
    sum: jest.fn(async () => 7),
    update: jest.fn(async () => ({})),
    find: jest.fn(async () => overrides.rows ?? []),
    save: jest.fn(async (rows: any) => rows),
    getRepository: jest.fn(() => questionRepo),
  };
  const dataSource: any = { transaction: async (run: any) => run(manager) };

  const svc = new QuestionBankService(bank, courses, sections, lessons, quizService, dataSource, undefined);
  return { svc, bank, courses, sections, lessons, quizService, dataSource, manager, questionRepo, saved };
}

const lessonOf = (teacherId: number, level: CourseLevel | null = CourseLevel.SECONDARY_3) => ({
  id: 12,
  title: 'النهايات',
  section: { id: 4, title: 'الوحدة الأولى', course: { id: 3, level, Instractor: { id: teacherId } } },
});

describe('the question bank', () => {
  it('a question written on a lesson takes its grade, course and section from the lesson', async () => {
    const { svc, saved } = make({ lesson: lessonOf(TEACHER) });
    await svc.create(TEACHER, {
      question: 'نهاية الدالة؟',
      type: QuestionType.MCQ,
      difficulty: QuestionDifficulty.HARD,
      mark: 2,
      lessonId: 12,
      choices: choices(),
    } as any);
    expect(saved[0]).toMatchObject({
      teacherId: TEACHER,
      lessonId: 12,
      sectionId: 4,
      courseId: 3,
      grade: CourseLevel.SECONDARY_3,
      difficulty: QuestionDifficulty.HARD,
    });
  });

  it('refuses a lesson, section or course of another teacher', async () => {
    const other = lessonOf(TEACHER + 1);
    const { svc } = make({ lesson: other });
    await expect(
      svc.create(TEACHER, {
        question: 'سؤال',
        type: QuestionType.MCQ,
        difficulty: QuestionDifficulty.EASY,
        mark: 1,
        lessonId: 12,
        choices: choices(),
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a question with no grade and no lesson is refused: it would be filed nowhere', async () => {
    const { svc } = make();
    await expect(
      svc.create(TEACHER, {
        question: 'سؤال',
        type: QuestionType.MCQ,
        difficulty: QuestionDifficulty.EASY,
        mark: 1,
        choices: choices(),
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a grade on its own is enough', async () => {
    const { svc, saved } = make();
    await svc.create(TEACHER, {
      question: 'سؤال',
      type: QuestionType.MCQ,
      difficulty: QuestionDifficulty.EASY,
      mark: 1,
      grade: CourseLevel.PREP_3,
      choices: choices(),
    } as any);
    expect(saved[0]).toMatchObject({ grade: CourseLevel.PREP_3, courseId: null, lessonId: null });
  });

  it('refuses two correct answers before it saves anything', async () => {
    const { svc, bank } = make();
    await expect(
      svc.create(TEACHER, {
        question: 'سؤال',
        type: QuestionType.MCQ,
        difficulty: QuestionDifficulty.EASY,
        mark: 1,
        grade: CourseLevel.PREP_3,
        choices: [
          { text: 'أ', isCorrect: true, order: 1 },
          { text: 'ب', isCorrect: true, order: 2 },
        ],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(bank.save).not.toHaveBeenCalled();
  });

  it('will not touch another teacher\'s question', async () => {
    const { svc } = make({ rows: [{ id: 1, teacherId: TEACHER + 1, choices: [] }] });
    await expect(svc.remove(TEACHER, 1)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update(TEACHER, 1, { mark: 3 } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a question that is gone is a 404, not a 403', async () => {
    const { svc } = make({ missing: true });
    await expect(svc.remove(TEACHER, 55)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('puts bank questions into an exam as copies, after the questions already there', async () => {
    const rows = [
      { id: 21, question: 'س1', type: QuestionType.MCQ, mark: 2, imageUrl: null, imagePublicId: null, choices: [{ text: 'أ', isCorrect: true, order: 1 }, { text: 'ب', isCorrect: false, order: 2 }] },
      { id: 22, question: 'س2', type: QuestionType.TRUE_FALSE, mark: 1, imageUrl: null, imagePublicId: null, choices: [{ text: 'صح', isCorrect: true, order: 1 }, { text: 'غلط', isCorrect: false, order: 2 }] },
    ];
    const { svc, questionRepo } = make({ rows });
    const result = await svc.insertIntoExam(TEACHER, { quizId: 9, questionIds: [21, 22] } as any);
    expect(result.added).toBe(2);
    const created = questionRepo.create.mock.calls.map((call: any[]) => call[0]);
    // the exam already had questions up to order 4, so the copies continue at 5 and 6
    expect(created.map((row: any) => row.order)).toEqual([5, 6]);
    // each copy remembers the bank question it came from and carries its own choices
    expect(created.map((row: any) => row.bankQuestionId)).toEqual([21, 22]);
    expect(created[0].choices).toHaveLength(2);
    expect(created[1].choices[0].isCorrect).toBe(true);
    expect(created[0].question).toBe('س1');
  });

  it('will not put a question of another teacher into an exam', async () => {
    const { svc } = make({ rows: [{ id: 21, choices: [] }] });
    await expect(svc.insertIntoExam(TEACHER, { quizId: 9, questionIds: [21, 22] } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('will not touch an exam that is not his', async () => {
    const { svc } = make({ quizOwned: false });
    await expect(svc.insertIntoExam(TEACHER, { quizId: 9, questionIds: [21] } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('counts what the bank has of each difficulty, whatever difficulty was asked for', async () => {
    const { svc } = make({ rows: [{ id: 1, teacherId: TEACHER, difficulty: QuestionDifficulty.EASY, choices: [] }] });
    const page = await svc.list(TEACHER, { difficulty: QuestionDifficulty.EASY } as any);
    expect(page.counts).toEqual({ easy: 2, medium: 0, hard: 1 });
    expect(page.totalInBank).toBe(3);
    expect(page.items).toHaveLength(1);
  });

  it('picks only the difficulties asked for and reports the shortfall', async () => {
    const easy = [
      { id: 1, teacherId: TEACHER, difficulty: QuestionDifficulty.EASY, choices: [] },
      { id: 2, teacherId: TEACHER, difficulty: QuestionDifficulty.EASY, choices: [] },
    ];
    const { svc } = make({ rows: easy });
    const picked = await svc.autoPick(TEACHER, { grade: CourseLevel.PREP_3, easy: 5, hard: 2 } as any);
    // two easy questions exist, so it takes both and says three are missing; hard has none
    expect(picked.report.found).toEqual({ easy: 2, medium: 0, hard: 0 });
    expect(picked.report.shortfall).toEqual({ easy: 3, hard: 2 });
  });
});
