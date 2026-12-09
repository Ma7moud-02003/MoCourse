/**
 * Student badges: what a student earned from his exam grades and his progress.
 *
 * The rules live here as plain functions on plain rows, so every rule can be tested without a
 * database. The tiers use the names the owner chose (عادي / مميز / جامد / أسطوري), not metal
 * names, because those would read like a subscription level.
 */

export type BadgeTier = 'common' | 'special' | 'strong' | 'legend';

export interface BadgeDef {
  code: string;
  name: string;
  /** one line the student reads on the page: what he has to do */
  description: string;
  tier: BadgeTier;
  /** a course badge can be earned once per course, the others once */
  perCourse: boolean;
}

export const BADGES: BadgeDef[] = [
  { code: 'first_lesson', name: 'أول خطوة', description: 'خلّص أول درس ليك', tier: 'common', perCourse: false },
  { code: 'first_exam', name: 'أول امتحان', description: 'سلّم أول امتحان', tier: 'common', perCourse: false },
  { code: 'steady', name: 'مواظب', description: 'خلّص دروس في 5 أيام مختلفة', tier: 'special', perCourse: false },
  { code: 'exam_90', name: 'متفوّق', description: 'هات 90% أو أكتر في امتحان', tier: 'special', perCourse: false },
  { code: 'improver', name: 'بتتحسّن', description: 'درجتك في امتحان أعلى من اللي قبله في نفس الكورس بـ 15% أو أكتر', tier: 'special', perCourse: false },
  { code: 'course_done', name: 'خلّصت الكورس', description: 'خلّص كل دروس كورس والمدرّس قفله', tier: 'special', perCourse: true },
  { code: 'exam_full', name: 'الدرجة النهائية', description: 'هات 100% في امتحان', tier: 'strong', perCourse: false },
  { code: 'streak3', name: 'ثلاثية التفوّق', description: '3 امتحانات ورا بعض، كل واحد 90% أو أكتر', tier: 'strong', perCourse: false },
  { code: 'top_of_course', name: 'الأول على الكورس', description: 'أعلى متوسط درجات في كورس اتقفل، بين 3 طلبة على الأقل', tier: 'legend', perCourse: true },
];

export const BADGE_BY_CODE = new Map(BADGES.map((b) => [b.code, b]));

/** the percentage a student has to reach to count as excellent */
export const EXCELLENT = 90;
/** how many points higher than the exam before counts as improving */
export const IMPROVE_BY = 15;
export const STEADY_DAYS = 5;
export const TOP_MIN_STUDENTS = 3;
/** a student who is first with a weak average has not earned "الأول": he needs at least this */
export const TOP_MIN_AVERAGE = 80;

export interface ExamRow {
  courseId: number;
  quizId: number;
  /** 0 to 100 */
  percent: number;
  submittedAt: Date;
}

export interface CourseAverage {
  courseId: number;
  userId: number;
  /** 0 to 100 */
  average: number;
}

export interface BadgeFacts {
  userId: number;
  /** submitted exams, oldest first */
  exams: ExamRow[];
  /** when each finished lesson was finished */
  lessonDoneAt: Date[];
  completedCourses: { courseId: number; completedAt: Date }[];
  /** averages of every student in the courses that are closed and that this student is in */
  closedCourseAverages: CourseAverage[];
}

export interface Earned {
  code: string;
  courseId: number | null;
  earnedAt: Date;
}

export interface BadgeProgress {
  current: number;
  target: number;
}

/** the calendar day in Cairo, because that is when a student's "day" ends */
export function cairoDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** distinct days (Cairo) with a finished lesson, each with the first moment it happened */
export function studyDays(done: Date[]): Date[] {
  const first = new Map<string, Date>();
  for (const d of [...done].sort((a, b) => a.getTime() - b.getTime())) {
    const key = cairoDay(d);
    if (!first.has(key)) first.set(key, d);
  }
  return [...first.values()];
}

/** the longest run of exams in a row at or above the line, and where the run first reaches `need` */
export function excellentRun(exams: ExamRow[], need: number): { best: number; reachedAt: Date | null } {
  let run = 0;
  let best = 0;
  let reachedAt: Date | null = null;
  for (const e of exams) {
    run = e.percent >= EXCELLENT ? run + 1 : 0;
    best = Math.max(best, run);
    if (run >= need && !reachedAt) reachedAt = e.submittedAt;
  }
  return { best, reachedAt };
}

/** the courses where this student has the best average (ties share the place) */
export function topCourses(userId: number, rows: CourseAverage[]): number[] {
  const byCourse = new Map<number, CourseAverage[]>();
  for (const r of rows) byCourse.set(r.courseId, [...(byCourse.get(r.courseId) ?? []), r]);
  const won: number[] = [];
  for (const [courseId, list] of byCourse) {
    if (list.length < TOP_MIN_STUDENTS) continue;
    const mine = list.find((r) => r.userId === userId);
    if (!mine || mine.average < TOP_MIN_AVERAGE) continue;
    const best = Math.max(...list.map((r) => r.average));
    if (mine.average >= best) won.push(courseId);
  }
  return won;
}

export function evaluate(f: BadgeFacts, now: Date = new Date()): Earned[] {
  const out: Earned[] = [];
  const add = (code: string, earnedAt: Date, courseId: number | null = null) => out.push({ code, courseId, earnedAt });
  const exams = [...f.exams].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
  const lessons = [...f.lessonDoneAt].sort((a, b) => a.getTime() - b.getTime());

  if (lessons.length >= 1) add('first_lesson', lessons[0]);
  if (exams.length >= 1) add('first_exam', exams[0].submittedAt);

  const days = studyDays(lessons);
  if (days.length >= STEADY_DAYS) add('steady', days[STEADY_DAYS - 1]);

  const excellent = exams.find((e) => e.percent >= EXCELLENT);
  if (excellent) add('exam_90', excellent.submittedAt);
  const full = exams.find((e) => e.percent >= 100);
  if (full) add('exam_full', full.submittedAt);

  const run = excellentRun(exams, 3);
  if (run.reachedAt) add('streak3', run.reachedAt);

  // improving: compared with the exam before it in the same course
  const lastInCourse = new Map<number, ExamRow>();
  for (const e of exams) {
    const prev = lastInCourse.get(e.courseId);
    if (prev && e.percent - prev.percent >= IMPROVE_BY) {
      add('improver', e.submittedAt);
      break;
    }
    lastInCourse.set(e.courseId, e);
  }

  for (const c of f.completedCourses) add('course_done', c.completedAt, c.courseId);
  for (const courseId of topCourses(f.userId, f.closedCourseAverages)) add('top_of_course', now, courseId);
  return out;
}

/** how far a locked badge is, for the ones that count something */
export function progressFor(code: string, f: BadgeFacts): BadgeProgress | null {
  switch (code) {
    case 'first_lesson':
      return { current: Math.min(f.lessonDoneAt.length, 1), target: 1 };
    case 'first_exam':
      return { current: Math.min(f.exams.length, 1), target: 1 };
    case 'steady':
      return { current: Math.min(studyDays(f.lessonDoneAt).length, STEADY_DAYS), target: STEADY_DAYS };
    case 'streak3':
      return { current: Math.min(excellentRun(f.exams, 3).best, 3), target: 3 };
    default:
      return null;
  }
}
