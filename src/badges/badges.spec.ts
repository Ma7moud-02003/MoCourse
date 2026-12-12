import {
  BADGES,
  BadgeFacts,
  ExamRow,
  cairoDay,
  evaluate,
  excellentRun,
  progressFor,
  studyDays,
  topCourses,
} from './badges.calc';

const day = (n: number, h = 12) => new Date(Date.UTC(2026, 11, n, h));
const exam = (percent: number, d: number, courseId = 1, quizId = d): ExamRow => ({ courseId, quizId, percent, submittedAt: day(d) });
const facts = (over: Partial<BadgeFacts> = {}): BadgeFacts => ({
  userId: 7,
  exams: [],
  lessonDoneAt: [],
  completedCourses: [],
  closedCourseAverages: [],
  ...over,
});
const codes = (f: BadgeFacts) => evaluate(f).map((e) => e.code);

describe('the catalog', () => {
  it('has unique codes and only the four tiers the owner named', () => {
    expect(new Set(BADGES.map((b) => b.code)).size).toBe(BADGES.length);
    for (const b of BADGES) expect(['common', 'special', 'strong', 'legend']).toContain(b.tier);
  });
});

describe('a new student', () => {
  it('has no badge and no progress made up', () => {
    expect(evaluate(facts())).toEqual([]);
    expect(progressFor('steady', facts())).toEqual({ current: 0, target: 5 });
  });
});

describe('first steps', () => {
  it('first lesson and first exam, with the date they happened', () => {
    const out = evaluate(facts({ lessonDoneAt: [day(3), day(1)], exams: [exam(40, 2)] }));
    expect(out.find((e) => e.code === 'first_lesson')?.earnedAt).toEqual(day(1));
    expect(out.find((e) => e.code === 'first_exam')?.earnedAt).toEqual(day(2));
  });
});

describe('exam grades', () => {
  it('90 is excellent, 89.9 is not', () => {
    expect(codes(facts({ exams: [exam(90, 1)] }))).toContain('exam_90');
    expect(codes(facts({ exams: [exam(89.9, 1)] }))).not.toContain('exam_90');
  });

  it('full marks needs 100', () => {
    expect(codes(facts({ exams: [exam(99, 1)] }))).not.toContain('exam_full');
    expect(codes(facts({ exams: [exam(100, 1)] }))).toContain('exam_full');
  });

  it('three excellent exams in a row, not three in total', () => {
    expect(codes(facts({ exams: [exam(95, 1), exam(92, 2), exam(91, 3)] }))).toContain('streak3');
    expect(codes(facts({ exams: [exam(95, 1), exam(60, 2), exam(92, 3), exam(91, 4)] }))).not.toContain('streak3');
    expect(excellentRun([exam(95, 1), exam(60, 2), exam(92, 3), exam(91, 4)], 3).best).toBe(2);
  });

  it('the streak is dated at the third exam', () => {
    const out = evaluate(facts({ exams: [exam(95, 1), exam(92, 2), exam(91, 3), exam(99, 4)] }));
    expect(out.find((e) => e.code === 'streak3')?.earnedAt).toEqual(day(3));
  });

  it('exams are read in the order they were submitted, whatever order they arrive in', () => {
    expect(codes(facts({ exams: [exam(91, 3), exam(95, 1), exam(92, 2)] }))).toContain('streak3');
  });

  it('improving: 15 points over the exam before it in the same course', () => {
    expect(codes(facts({ exams: [exam(50, 1), exam(65, 2)] }))).toContain('improver');
    expect(codes(facts({ exams: [exam(50, 1), exam(64, 2)] }))).not.toContain('improver');
  });

  it('improving is not measured across two different courses', () => {
    expect(codes(facts({ exams: [exam(30, 1, 1), exam(80, 2, 2)] }))).not.toContain('improver');
  });
});

describe('progress', () => {
  it('steady needs five different days, not five lessons in one day', () => {
    const oneDay = [day(1, 8), day(1, 9), day(1, 10), day(1, 11), day(1, 12)];
    expect(codes(facts({ lessonDoneAt: oneDay }))).not.toContain('steady');
    expect(codes(facts({ lessonDoneAt: [day(1), day(2), day(3), day(4), day(5)] }))).toContain('steady');
  });

  it('a day ends at midnight in Cairo, not in UTC', () => {
    // 22:30 UTC on the 1st is already the 2nd in Cairo (UTC+2 in December)
    expect(cairoDay(new Date(Date.UTC(2026, 11, 1, 22, 30)))).toBe('2026-12-02');
    expect(studyDays([new Date(Date.UTC(2026, 11, 1, 21, 0)), new Date(Date.UTC(2026, 11, 1, 22, 30))])).toHaveLength(2);
  });

  it('finishing a course gives one badge for that course', () => {
    const out = evaluate(facts({ completedCourses: [{ courseId: 4, completedAt: day(5) }, { courseId: 9, completedAt: day(6) }] }));
    expect(out.filter((e) => e.code === 'course_done').map((e) => e.courseId)).toEqual([4, 9]);
  });

  it('progress toward a locked badge counts what is there', () => {
    expect(progressFor('streak3', facts({ exams: [exam(95, 1), exam(92, 2)] }))).toEqual({ current: 2, target: 3 });
    expect(progressFor('steady', facts({ lessonDoneAt: [day(1), day(1), day(2)] }))).toEqual({ current: 2, target: 5 });
    expect(progressFor('exam_90', facts())).toBeNull();
  });
});

describe('first in the course', () => {
  const avg = (userId: number, average: number, courseId = 1) => ({ courseId, userId, average });

  it('the best average among at least three students', () => {
    expect(topCourses(7, [avg(7, 91), avg(8, 85), avg(9, 70)])).toEqual([1]);
  });

  it('not with fewer than three students: first of two means nothing', () => {
    expect(topCourses(7, [avg(7, 91), avg(8, 85)])).toEqual([]);
  });

  it('not for a weak best average', () => {
    expect(topCourses(7, [avg(7, 70), avg(8, 60), avg(9, 50)])).toEqual([]);
  });

  it('a tie shares the first place', () => {
    expect(topCourses(7, [avg(7, 90), avg(8, 90), avg(9, 70)])).toEqual([1]);
    expect(topCourses(8, [avg(7, 90), avg(8, 90), avg(9, 70)])).toEqual([1]);
  });

  it('second place does not get it', () => {
    expect(topCourses(8, [avg(7, 91), avg(8, 85), avg(9, 70)])).toEqual([]);
  });

  it('earns it once per course', () => {
    const rows = [avg(7, 91, 1), avg(8, 85, 1), avg(9, 70, 1), avg(7, 88, 2), avg(8, 95, 2), avg(9, 70, 2)];
    expect(topCourses(7, rows)).toEqual([1]);
  });
});
