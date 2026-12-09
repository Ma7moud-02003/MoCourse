/**
 * The numbers on the teacher's reports page, worked out from the rows the database returns.
 * Kept pure so the arithmetic (rounding, averages, empty courses) is tested without a database.
 */

export type ReportPeriod = 'month' | 'quarter' | 'year' | 'all';

export const REPORT_PERIODS: ReportPeriod[] = ['month', 'quarter', 'year', 'all'];

export function isPeriod(value: unknown): value is ReportPeriod {
  return typeof value === 'string' && (REPORT_PERIODS as string[]).includes(value);
}

/** a whole percent, never below 0 or above 100; nothing to divide by reads as 0 */
export function percent(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part * 100) / whole)));
}

/** one row as the SQL returns it (numbers arrive as strings from pg) */
export interface CourseReportRow {
  id: number | string;
  title: string;
  price: number | string | null;
  isPublished: boolean;
  isFinished: boolean;
  students: number | string;
  completed: number | string;
  avg_frac: number | string | null;
  revenue_total: number | string | null;
  revenue_period: number | string | null;
}

export interface TeacherReportCourse {
  id: number;
  title: string;
  price: number;
  isPublished: boolean;
  isFinished: boolean;
  students: number;
  activeStudents: number;
  completedStudents: number;
  completionPercent: number;
  avgProgressPercent: number;
  revenuePeriod: number;
  revenueTotal: number;
}

export interface TeacherReportOverall {
  courses: number;
  students: number;
  activeStudents: number;
  completedStudents: number;
  completionPercent: number;
  avgProgressPercent: number;
  revenuePeriod: number;
  revenueTotal: number;
}

export interface TeacherReport {
  period: ReportPeriod;
  periodStart: string | null;
  generatedAt: string;
  currency: 'EGP';
  overall: TeacherReportOverall;
  courses: TeacherReportCourse[];
}

function count(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** the average student is this far through the course: 0..1, with a course that has no lessons reading as 0 */
function fraction(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1, n);
}

export function toCourseReport(row: CourseReportRow): TeacherReportCourse {
  const students = count(row.students);
  const completedStudents = Math.min(count(row.completed), students);
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    price: count(row.price),
    isPublished: row.isPublished === true,
    isFinished: row.isFinished === true,
    students,
    activeStudents: students - completedStudents,
    completedStudents,
    completionPercent: percent(completedStudents, students),
    avgProgressPercent: Math.round(fraction(row.avg_frac) * 100),
    revenuePeriod: count(row.revenue_period),
    revenueTotal: count(row.revenue_total),
  };
}

/**
 * The line above the per-course table. Completion is every completed student over every student,
 * and the progress average counts each course by how many students it has, so a course with one
 * student does not weigh the same as a course with two hundred.
 */
export function overallFrom(courses: TeacherReportCourse[]): TeacherReportOverall {
  const students = courses.reduce((sum, c) => sum + c.students, 0);
  const completedStudents = courses.reduce((sum, c) => sum + c.completedStudents, 0);
  const weighted = courses.reduce((sum, c) => sum + c.avgProgressPercent * c.students, 0);
  return {
    courses: courses.length,
    students,
    activeStudents: students - completedStudents,
    completedStudents,
    completionPercent: percent(completedStudents, students),
    avgProgressPercent: students > 0 ? Math.round(weighted / students) : 0,
    revenuePeriod: courses.reduce((sum, c) => sum + c.revenuePeriod, 0),
    revenueTotal: courses.reduce((sum, c) => sum + c.revenueTotal, 0),
  };
}
