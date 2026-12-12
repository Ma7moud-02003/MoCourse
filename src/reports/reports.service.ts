import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { COMMISSION_TIMEZONE } from 'src/commission/commission-period';
import {
  CourseReportRow,
  ReportPeriod,
  TeacherReport,
  isPeriod,
  overallFrom,
  toCourseReport,
} from './reports.calc';

/**
 * Where the money on a report starts, as a real instant. The months are Cairo months, the same
 * boundary the platform commission counts with, so a report and an invoice never disagree about
 * which month a transfer belongs to.
 */
const PERIOD_START_SQL: Record<Exclude<ReportPeriod, 'all'>, string> = {
  month: `date_trunc('month', now() AT TIME ZONE $1::text)`,
  quarter: `date_trunc('month', now() AT TIME ZONE $1::text) - interval '2 months'`,
  year: `date_trunc('year', now() AT TIME ZONE $1::text)`,
};

/** one row per course of the teacher, with the roster, the completion and the money already counted */
const REPORT_SQL = `
WITH mine AS (
  SELECT c.id, c.title, c.price, c."isPublished", c."isFinished", c."createdAt"
    FROM courses c
   WHERE c."instractorId" = $1
),
lessons_per_course AS (
  SELECT s."courseId" AS course_id, COUNT(l.id)::int AS lessons
    FROM sections s
    JOIN lessons l ON l."sectionId" = s.id
   WHERE s."deletedAt" IS NULL
   GROUP BY 1
),
done_per_student AS (
  SELECT s."courseId" AS course_id, p."userId" AS user_id, COUNT(*)::int AS done
    FROM progreses p
    JOIN lessons l ON l.id = p."lessonId"
    JOIN sections s ON s.id = l."sectionId"
   WHERE p.completed = true AND s."deletedAt" IS NULL
   GROUP BY 1, 2
),
roster AS (
  SELECT e."courseId" AS course_id,
         COUNT(*)::int AS students,
         COUNT(*) FILTER (WHERE e.status = 'completed')::int AS completed,
         AVG(CASE WHEN lc.lessons > 0
                  THEN LEAST(1.0, COALESCE(d.done, 0)::numeric / lc.lessons)
             END) AS avg_frac
    FROM enrollments e
    JOIN lessons_per_course lc ON lc.course_id = e."courseId"
    LEFT JOIN done_per_student d ON d.course_id = e."courseId" AND d.user_id = e."userId"
   GROUP BY 1
),
money AS (
  -- the money of a course: its own accepted transfers plus the books sold to its students
  SELECT paid.course_id,
         SUM(paid.amount)::bigint AS total,
         SUM(paid.amount) FILTER (WHERE paid."paidAt" >= $2::timestamptz)::bigint AS period
    FROM (
      SELECT p."courseId" AS course_id, p.amount, p."paidAt"
        FROM purchase p
       WHERE p.status = 'PAID' AND p."paidAt" IS NOT NULL
      UNION ALL
      SELECT b."courseId" AS course_id, bp.amount, bp."paidAt"
        FROM book_purchase bp
        JOIN books b ON b.id = bp."bookId"
       WHERE bp.status = 'PAID' AND bp."paidAt" IS NOT NULL AND b."courseId" IS NOT NULL
    ) paid
   GROUP BY 1
)
SELECT m.id, m.title, m.price, m."isPublished", m."isFinished",
       COALESCE(r.students, 0)::int AS students,
       COALESCE(r.completed, 0)::int AS completed,
       COALESCE(r.avg_frac, 0) AS avg_frac,
       COALESCE(mo.total, 0)::bigint AS revenue_total,
       COALESCE(mo.period, 0)::bigint AS revenue_period
  FROM mine m
  LEFT JOIN roster r ON r.course_id = m.id
  LEFT JOIN money mo ON mo.course_id = m.id
 ORDER BY m."createdAt" DESC, m.id DESC
`;

/**
 * The teacher's reports page: for every course of his, and for all of them together, how many
 * students joined, how many finished, how far the average student got, and what the course earned.
 *
 * Money means accepted transfers (purchase.status = PAID with a paidAt), the same rows the platform
 * commission counts, so the two pages always tell the same story. A subscription code writes a PAID
 * row too, so a free seat still shows what it was worth. A book sold to a student of the course is that
 * course's money as well: it is counted in the same column, from its own accepted transfers.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly dataSource: DataSource) {}

  public async teacherReport(teacherId: number, period?: unknown): Promise<TeacherReport> {
    if (!teacherId) throw new BadRequestException('Id is not provided');
    const chosen: ReportPeriod = isPeriod(period) ? period : 'month';
    const periodStart = await this.startOf(chosen);
    const rows: CourseReportRow[] = await this.dataSource.query(REPORT_SQL, [
      teacherId,
      periodStart ?? new Date(0),
    ]);
    const courses = (rows ?? []).map(toCourseReport);
    return {
      period: chosen,
      periodStart: periodStart ? periodStart.toISOString() : null,
      generatedAt: new Date().toISOString(),
      currency: 'EGP',
      overall: overallFrom(courses),
      courses,
    };
  }

  /** null for 'all': the money column then counts from the beginning */
  private async startOf(period: ReportPeriod): Promise<Date | null> {
    if (period === 'all') return null;
    const rows: { start: string | Date }[] = await this.dataSource.query(
      `SELECT (${PERIOD_START_SQL[period]} AT TIME ZONE $1::text) AS start`,
      [COMMISSION_TIMEZONE],
    );
    const start = rows?.[0]?.start;
    return start ? new Date(start) : null;
  }
}
