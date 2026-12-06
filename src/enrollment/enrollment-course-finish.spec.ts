import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { EnrollmentService } from './enrollment.service';
import { EnrollmentStatus } from 'src/utils/enums/enroll.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const make = (
  opts: { course?: any; finished?: { userId: number }[]; revoked?: any[]; total?: number; done?: number; addedAfterEnd?: number } = {},
) => {
  const course =
    opts.course === undefined
      ? { id: 7, title: 'T', isFinished: false, finishedAt: null, Instractor: { id: 9 } }
      : opts.course === null
        ? null
        : { finishedAt: new Date('2026-12-01T09:00:00Z'), ...opts.course };
  const calls: { sql: string; params: any[] }[] = [];
  const enrollRepo: any = {
    findOne: jest.fn(),
    save: jest.fn(async (e) => e),
    manager: {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('DELETE FROM certificates')) return opts.revoked ?? [];
        if (sql.includes('SELECT e."userId"')) return opts.finished ?? [];
        if (sql.includes('COUNT(*) AS n')) return [{ n: String(opts.addedAfterEnd ?? 0) }];
        if (sql.includes('AS total')) return [{ total: String(opts.total ?? 2), done: String(opts.done ?? 2) }];
        return [];
      }),
    },
  };
  const courseService: any = { getSingleCourse: jest.fn(async () => course) };
  const certificateService: any = { creatCertification: jest.fn(async () => ({})) };
  const svc = new EnrollmentService(enrollRepo, courseService, certificateService, {} as any, {} as any);
  const complete = jest.spyOn(svc, 'updateEnrollStatus').mockResolvedValue({} as any);
  return { svc, enrollRepo, courseService, certificateService, complete, calls, course };
};

describe('EnrollmentService.markLessonsFinished waits for the teacher to close the course', () => {
  it('does not complete or issue a certificate while the course is open', async () => {
    const { svc, complete } = make({ course: { id: 7, title: 'T', isFinished: false, Instractor: { id: 9 } } });
    const res: any = await svc.markLessonsFinished(7, 5);
    expect(complete).not.toHaveBeenCalled();
    expect(res.message).toContain('المدرس');
  });

  it('completes the student and issues the certificate once the course is closed', async () => {
    const { svc, complete } = make({ course: { id: 7, title: 'T', isFinished: true, Instractor: { id: 9 } } });
    await svc.markLessonsFinished(7, 5);
    expect(complete).toHaveBeenCalledWith(7, 5);
  });

  it('waits while lessons are left, even when the course is closed', async () => {
    const { svc, complete } = make({ course: { id: 7, title: 'T', isFinished: true, Instractor: { id: 9 } }, total: 10, done: 9 });
    const res: any = await svc.markLessonsFinished(7, 5);
    expect(complete).not.toHaveBeenCalled();
    expect(res.message).toContain('دروس');
  });

  it('finishes nobody in a course with no lessons', async () => {
    const { svc, complete } = make({ course: { id: 7, title: 'T', isFinished: true, Instractor: { id: 9 } }, total: 0, done: 0 });
    const res: any = await svc.markLessonsFinished(7, 5);
    expect(complete).not.toHaveBeenCalled();
    expect(res.message).toContain('دروس');
  });

  it('answers with a message when the course is gone', async () => {
    const { svc, complete } = make({ course: null });
    const res: any = await svc.markLessonsFinished(7, 5);
    expect(complete).not.toHaveBeenCalled();
    expect(res.message).toBe('Course Is not Found');
  });
});

describe('EnrollmentService.finishCourse closes the course for its finished students', () => {
  it('marks the course finished and completes every student who watched every lesson', async () => {
    const { svc, complete, calls } = make({ finished: [{ userId: 5 }, { userId: 6 }] });
    const res: any = await svc.finishCourse(7, 9);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledWith(7, 5);
    expect(complete).toHaveBeenCalledWith(7, 6);
    expect(res.completedStudents).toBe(2);
    const update = calls.find((c) => c.sql.startsWith('UPDATE courses SET "isFinished" = true'));
    expect(update).toBeTruthy();
    expect(update!.params).toEqual([7]);
  });

  it('completes nobody when no student finished every lesson', async () => {
    const { svc, complete } = make({ finished: [] });
    const res: any = await svc.finishCourse(7, 9);
    expect(complete).not.toHaveBeenCalled();
    expect(res.completedStudents).toBe(0);
  });

  it('never completes students of a course with no lessons', async () => {
    const { svc, calls } = make({ finished: [] });
    await svc.finishCourse(7, 9);
    const select = calls.find((c) => c.sql.includes('SELECT e."userId"'))!;
    // the lesson count must be greater than zero before anyone counts as finished
    expect(select.sql).toContain('> 0');
  });

  it('refuses a teacher who does not own the course', async () => {
    const { svc, complete, calls } = make({ finished: [{ userId: 5 }] });
    await expect(svc.finishCourse(7, 3)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(complete).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql.startsWith('UPDATE course'))).toBe(false);
  });

  it('lets an admin close any course', async () => {
    const { svc, complete } = make({ finished: [{ userId: 5 }] });
    await svc.finishCourse(7, 3, UserRoles.ADMIN);
    expect(complete).toHaveBeenCalledWith(7, 5);
  });

  it('answers not found for a missing course', async () => {
    const { svc } = make({ course: null });
    await expect(svc.finishCourse(7, 9)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('EnrollmentService.reopenCourse takes the certificates back', () => {
  it('opens the course, deletes its certificates and sends completed students back to learning', async () => {
    const { svc, calls } = make({ revoked: [{ count: '1' }, { count: '1' }] });
    const res: any = await svc.reopenCourse(7, 9);
    expect(res.revokedCertificates).toBe(2);
    expect(calls.some((c) => c.sql.startsWith('UPDATE courses SET "isFinished" = false'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM certificates'))).toBe(true);
    const reset = calls.find((c) => c.sql.includes('UPDATE enrollments SET status'))!;
    expect(reset.params).toEqual([7, EnrollmentStatus.IN_PROGRESS, EnrollmentStatus.COMPLETED]);
  });

  it('refuses a teacher who does not own the course', async () => {
    const { svc, calls } = make();
    await expect(svc.reopenCourse(7, 3)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(calls.length).toBe(0);
  });
});

describe('EnrollmentService.reopenOnContentChange puts a closed course back to open', () => {
  it('reopens a closed course and touches nothing else', async () => {
    const { svc, calls } = make({ course: { id: 7, title: 'T', isFinished: true, Instractor: { id: 9 } } });
    const res: any = await svc.reopenOnContentChange(7);
    expect(res.message).toBe('تم فتح الكورس تاني');
    expect(calls.some((c) => c.sql.startsWith('UPDATE courses SET "isFinished" = false'))).toBe(true);
    // a certificate a student already earned is never deleted by a content change
    expect(calls.some((c) => c.sql.startsWith('DELETE FROM certificates'))).toBe(false);
    expect(calls.some((c) => c.sql.includes('UPDATE enrollments SET status'))).toBe(false);
  });

  it('keeps the certificate gate closed when the reopen itself fails', async () => {
    const { svc, enrollRepo } = make({ course: { id: 7, title: 'T', isFinished: true, Instractor: { id: 9 } } });
    enrollRepo.manager.query.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.reopenOnContentChange(7)).resolves.toBeNull();
  });

  it('leaves an open course exactly as it is', async () => {
    const { svc, calls } = make({ course: { id: 7, title: 'T', isFinished: false, Instractor: { id: 9 } } });
    const res = await svc.reopenOnContentChange(7);
    expect(res).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
