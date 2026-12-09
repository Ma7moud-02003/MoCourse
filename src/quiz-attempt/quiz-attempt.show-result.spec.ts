import { QuizAttemptService } from './quiz-attempt.service';
import { fakeAttemptDb } from './attempt-fake-db-spec';

const OWNER = 3;
const STUDENT = 7;

const questions = { 1: { mark: 5, choices: [{ id: 10, isCorrect: false }, { id: 11, isCorrect: true }] } };
const attempt = (extra: any = {}) => ({
  id: 1,
  quiz: { id: 10 },
  user: { id: STUDENT },
  submitted: false,
  score: 0,
  passed: false,
  expiresAt: new Date('2026-01-01T10:00:00Z'),
  submittedAt: null,
  ...extra,
});

// exam closes at 10:30; the student hands in at 10:05, while it is still open
const CLOSES_AT = new Date('2026-01-01T10:30:00Z');
const SUBMIT_AT = new Date('2026-01-01T10:05:00Z');

function build(opts: { showResultImmediately?: boolean; closesAt?: Date | null } = {}) {
  const db = fakeAttemptDb({
    questions,
    attempts: [attempt()],
    answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }],
    closesAt: opts.closesAt === undefined ? CLOSES_AT : opts.closesAt,
  });
  db.state.quiz.showResultImmediately = opts.showResultImmediately ?? false;
  return db;
}

describe('showResultImmediately decides what a student gets back', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setTimeout', 'nextTick', 'setImmediate'] }).setSystemTime(SUBMIT_AT));
  afterEach(() => jest.useRealTimers());

  it('true: the score, total, percentage and pass state come back on submit exactly as before', async () => {
    const { service } = build({ showResultImmediately: true });
    const result = await service.submitAttempt(1, STUDENT);
    expect(result).toMatchObject({ submitted: true, resultHidden: false, resultOpensAt: null, score: 5, totalMarks: 5, percentage: 100, passMark: 60, passed: true });
  });

  it('false while the exam is open: none of the score, total, percentage or pass state is sent', async () => {
    const { service } = build({ showResultImmediately: false });
    const result = await service.submitAttempt(1, STUDENT);
    expect(result).toMatchObject({ submitted: true, resultHidden: true });
    expect(result.resultOpensAt?.toISOString()).toBe(CLOSES_AT.toISOString());
    expect(Object.keys(result).sort()).toEqual(['attemptId', 'quizId', 'resultHidden', 'resultOpensAt', 'reviewAvailable', 'reviewOpensAt', 'submitted', 'submittedAt']);
    // nothing that could give the score away, not even inside another field
    expect(JSON.stringify(result)).not.toMatch(/score|percentage|passed|passMark|totalMarks/);
  });

  it('false, and reading the result again before the exam closes stays hidden', async () => {
    const { service } = build({ showResultImmediately: false });
    await service.submitAttempt(1, STUDENT);
    const again = await service.getResult(1, STUDENT);
    expect(again.resultHidden).toBe(true);
    expect(again.score).toBeUndefined();
  });

  it('false, but once the exam closes the score is readable', async () => {
    const { service } = build({ showResultImmediately: false });
    await service.submitAttempt(1, STUDENT);
    jest.setSystemTime(new Date('2026-01-01T10:31:00Z'));
    const later = await service.getResult(1, STUDENT);
    expect(later).toMatchObject({ resultHidden: false, score: 5, totalMarks: 5, percentage: 100, passed: true });
  });

  it('false with no close time at all: treated as immediate, nothing to wait for', async () => {
    const { service } = build({ showResultImmediately: false, closesAt: null });
    const result = await service.submitAttempt(1, STUDENT);
    expect(result).toMatchObject({ resultHidden: false, resultOpensAt: null, score: 5, totalMarks: 5, passed: true });
  });

  it('the exam page (my attempt) hides it the same way', async () => {
    const { service, state } = build({ showResultImmediately: false });
    await service.submitAttempt(1, STUDENT);
    (service as any).attemptRepo.findOne = async () => ({ ...state.attempts[0], quiz: { id: 10 } });
    const mine: any = await service.getMyAttempt(10, STUDENT);
    expect(mine.attempt.result.resultHidden).toBe(true);
    expect(mine.attempt.result.score).toBeUndefined();
  });

  it("the teacher's results page still shows everything while the student's is hidden", async () => {
    const { service, state } = build({ showResultImmediately: false });
    await service.submitAttempt(1, STUDENT);
    // the score is graded and stored, whatever the student is told
    expect(state.attempts[0]).toMatchObject({ submitted: true, score: 5, passed: true });

    const row = { id: 1, submitted: true, expiresAt: state.attempts[0].expiresAt, score: 5, passed: true, startedAt: SUBMIT_AT, submittedAt: SUBMIT_AT, user: { id: STUDENT, fullName: 'طالب', email: 's@example.com' } };
    const manager: any = {
      find: async () => [],
      count: async () => 1,
      findAndCount: async () => [[row], 1],
      sum: async () => 5,
      createQueryBuilder: () => {
        const chain: any = { from: () => chain, innerJoin: () => chain, where: () => chain, andWhere: () => chain, select: () => chain, addSelect: () => chain, distinct: () => chain, orderBy: () => chain, limit: () => chain, getRawOne: async () => ({ n: '0' }), getRawMany: async () => [] };
        return chain;
      },
    };
    (service as any).attemptRepo.manager = manager;
    (service as any).quizRepo.findOne = async () => ({ ...state.quiz, course: { id: 5, Instractor: { id: OWNER } } });

    const teacher: any = await service.getExamResults(10, OWNER);
    expect(teacher.attempts[0]).toMatchObject({ score: 5, percentage: 100, passed: true });
    expect(teacher.summary).toMatchObject({ submitted: 1, passed: 1 });
  });
});
