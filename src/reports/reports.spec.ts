import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CourseReportRow,
  isPeriod,
  overallFrom,
  percent,
  toCourseReport,
} from './reports.calc';
import { ReportsService } from './reports.service';

/** a row exactly as pg hands it back: counts and sums arrive as strings */
function row(over: Partial<CourseReportRow> = {}): CourseReportRow {
  return {
    id: '7',
    title: 'رياضة تالتة ثانوي',
    price: '1000',
    isPublished: true,
    isFinished: false,
    students: '10',
    completed: '4',
    avg_frac: '0.4567',
    revenue_total: '12500',
    revenue_period: '3000',
    ...over,
  };
}

describe('report percentages', () => {
  it('rounds to a whole percent', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(2, 3)).toBe(67);
  });

  it('never divides by nothing', () => {
    expect(percent(5, 0)).toBe(0);
    expect(percent(0, 0)).toBe(0);
  });

  it('stays inside 0 and 100 even when the numbers do not add up', () => {
    expect(percent(12, 10)).toBe(100);
    expect(percent(-3, 10)).toBe(0);
  });
});

describe('one course of the report', () => {
  it('reads the strings pg returns as numbers', () => {
    const course = toCourseReport(row());
    expect(course.id).toBe(7);
    expect(course.students).toBe(10);
    expect(course.completedStudents).toBe(4);
    expect(course.activeStudents).toBe(6);
    expect(course.completionPercent).toBe(40);
    expect(course.avgProgressPercent).toBe(46);
    expect(course.revenuePeriod).toBe(3000);
    expect(course.revenueTotal).toBe(12500);
  });

  it('a course with no students and no money reads as zeros, not as empty', () => {
    const course = toCourseReport(
      row({ students: '0', completed: '0', avg_frac: null, revenue_total: null, revenue_period: null }),
    );
    expect(course.students).toBe(0);
    expect(course.completionPercent).toBe(0);
    expect(course.avgProgressPercent).toBe(0);
    expect(course.revenuePeriod).toBe(0);
    expect(course.revenueTotal).toBe(0);
  });

  it('a course whose lessons were all deleted has no progress to show', () => {
    expect(toCourseReport(row({ avg_frac: '0' })).avgProgressPercent).toBe(0);
  });

  it('never shows more finished students than students', () => {
    const course = toCourseReport(row({ students: '3', completed: '5' }));
    expect(course.completedStudents).toBe(3);
    expect(course.activeStudents).toBe(0);
    expect(course.completionPercent).toBe(100);
  });
});

describe('the line above the table', () => {
  it('adds the courses up', () => {
    const courses = [
      toCourseReport(row({ id: '1', students: '10', completed: '5', avg_frac: '0.5', revenue_total: '1000', revenue_period: '400' })),
      toCourseReport(row({ id: '2', students: '30', completed: '15', avg_frac: '0.9', revenue_total: '5000', revenue_period: '600' })),
    ];
    const all = overallFrom(courses);
    expect(all.courses).toBe(2);
    expect(all.students).toBe(40);
    expect(all.completedStudents).toBe(20);
    expect(all.activeStudents).toBe(20);
    expect(all.completionPercent).toBe(50);
    expect(all.revenuePeriod).toBe(1000);
    expect(all.revenueTotal).toBe(6000);
  });

  it('weighs the progress average by how many students each course has', () => {
    const courses = [
      toCourseReport(row({ id: '1', students: '10', avg_frac: '0.5' })),
      toCourseReport(row({ id: '2', students: '30', avg_frac: '0.9' })),
    ];
    // (50*10 + 90*30) / 40 = 80, not the 70 an unweighted average of the two courses would give
    expect(overallFrom(courses).avgProgressPercent).toBe(80);
  });

  it('no courses at all reads as zeros', () => {
    expect(overallFrom([])).toEqual({
      courses: 0,
      students: 0,
      activeStudents: 0,
      completedStudents: 0,
      completionPercent: 0,
      avgProgressPercent: 0,
      revenuePeriod: 0,
      revenueTotal: 0,
    });
  });
});

describe('the period', () => {
  it('accepts only the four choices', () => {
    expect(isPeriod('month')).toBe(true);
    expect(isPeriod('all')).toBe(true);
    expect(isPeriod('week')).toBe(false);
    expect(isPeriod(undefined)).toBe(false);
  });

  it('an unknown or missing period falls back to this month', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('AS start') ? [{ start: '2026-12-01T00:00:00.000Z' }] : []));
    const service = new ReportsService({ query } as unknown as DataSource);
    const report = await service.teacherReport(3, 'last-year');
    expect(report.period).toBe('month');
    expect(report.periodStart).toBe('2026-12-01T00:00:00.000Z');
    // the teacher id is the first parameter, never something the caller sends
    expect(query.mock.calls[1][1]).toEqual([3, new Date('2026-12-01T00:00:00.000Z')]);
  });

  it('all time counts the money from the beginning', async () => {
    const query = jest.fn(async () => []);
    const service = new ReportsService({ query } as unknown as DataSource);
    const report = await service.teacherReport(3, 'all');
    expect(report.periodStart).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([3, new Date(0)]);
    expect(report.overall.students).toBe(0);
  });

  it('refuses to run without a teacher', async () => {
    const service = new ReportsService({ query: jest.fn() } as unknown as DataSource);
    await expect(service.teacherReport(0, 'month')).rejects.toBeInstanceOf(BadRequestException);
  });
});
