import { fakeAttemptDb } from './attempt-fake-db-spec';

// exam: Q1 (2 marks, correct choice 11), Q2 (3 marks, correct 21); total 5
const questions = {
  1: { mark: 2, choices: [{ id: 10, isCorrect: false }, { id: 11, isCorrect: true }] },
  2: { mark: 3, choices: [{ id: 20, isCorrect: false }, { id: 21, isCorrect: true }] },
};
const attempt = (extra: any = {}) => ({
  id: 1,
  quiz: { id: 10 },
  user: { id: 7, fullName: 'محمد أحمد علي' },
  submitted: false,
  score: 0,
  passed: false,
  expiresAt: new Date('2026-01-01T10:30:00Z'),
  submittedAt: null,
  ...extra,
});

describe('a graded exam reaches both sides', () => {
  beforeEach(() =>
    jest
      .useFakeTimers({ doNotFake: ['setTimeout', 'nextTick', 'setImmediate'] })
      .setSystemTime(new Date('2026-01-01T10:10:00Z')),
  );
  afterEach(() => jest.useRealTimers());

  it('the student hears his score and the teacher hears that a student handed in', async () => {
    const { service, state } = fakeAttemptDb({
      questions,
      attempts: [attempt()],
      instructorId: 99,
      passMark: 0,
      answers: [
        { attemptId: 1, questionId: 1, choiceId: 11 }, // 2 correct
        { attemptId: 1, questionId: 2, choiceId: 20 }, // wrong
      ],
    });

    await service.submitAttempt(1, 7);

    expect(state.notifications).toHaveLength(2);
    const [toStudent, toTeacher] = state.notifications;
    expect(toStudent).toMatchObject({ userId: 7, type: 'quiz', resourceId: 10, title: 'نتيجة الامتحان' });
    expect(toStudent.message).toContain('2 من 5');
    expect(toTeacher).toMatchObject({ userId: 99, type: 'quiz', resourceId: 10, title: 'طالب سلّم امتحان' });
    expect(toTeacher.message).toContain('محمد أحمد علي');
  });

  it('submitting again sends nothing more', async () => {
    const { service, state } = fakeAttemptDb({ questions, attempts: [attempt()], instructorId: 99, answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }] });
    await service.submitAttempt(1, 7);
    await service.submitAttempt(1, 7);
    await service.getResult(1, 7);
    expect(state.notifications).toHaveLength(2);
  });

  it('a held result is not given away in the notification', async () => {
    const { service, state } = fakeAttemptDb({
      questions,
      attempts: [attempt()],
      instructorId: 99,
      showResultImmediately: false,
      closesAt: new Date('2026-01-01T12:00:00Z'),
      answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }],
    });

    const result = await service.submitAttempt(1, 7);

    expect(result.resultHidden).toBe(true);
    const toStudent = state.notifications.find((n) => n.userId === 7)!;
    expect(toStudent.message).toContain('هتظهر');
    expect(toStudent.message).not.toContain('من 5');
    // the teacher is still told, the score is not his to hide from himself
    expect(state.notifications.some((n) => n.userId === 99)).toBe(true);
  });

  it('an exam with no teacher tells only the student', async () => {
    const { service, state } = fakeAttemptDb({ questions, attempts: [attempt()], answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }] });
    await service.submitAttempt(1, 7);
    expect(state.notifications).toHaveLength(1);
    expect(state.notifications[0].userId).toBe(7);
  });

  it('a result read after the deadline is graded and told once', async () => {
    const { service, state } = fakeAttemptDb({
      questions,
      attempts: [attempt({ expiresAt: new Date('2026-01-01T10:00:00Z') })],
      instructorId: 99,
      answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }],
    });

    await service.getResult(1, 7);
    await service.getResult(1, 7);

    expect(state.notifications).toHaveLength(2);
    expect(state.notifications[0].message).toContain('2 من 5');
  });

  it('a notification that fails never breaks the submit', async () => {
    const { service, state, notifications } = fakeAttemptDb({
      questions,
      attempts: [attempt()],
      instructorId: 99,
      answers: [{ attemptId: 1, questionId: 1, choiceId: 11 }],
    });
    notifications.creatNotification.mockRejectedValueOnce(new Error('push down'));

    const result = await service.submitAttempt(1, 7);

    expect(result.submitted).toBe(true);
    expect(result.score).toBe(2);
    expect(state.attempts[0].submitted).toBe(true);
  });
});
