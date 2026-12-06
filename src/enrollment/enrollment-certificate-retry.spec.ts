import { EnrollmentService } from './enrollment.service';
import { EnrollmentStatus } from 'src/utils/enums/enroll.enum';

const make = (
  enroll: any,
  opts: { finished?: boolean; total?: number; done?: number; addedAfterEnd?: number } = {},
) => {
  const total = opts.total ?? 3;
  const done = opts.done ?? total;
  const enrollRepo: any = {
    findOne: jest.fn().mockResolvedValue(enroll),
    save: jest.fn(async (e) => e),
    manager: {
      query: jest.fn(async (sql: string) =>
        sql.includes('COUNT(*) AS n')
          ? [{ n: String(opts.addedAfterEnd ?? 0) }]
          : [{ total: String(total), done: String(done) }],
      ),
    },
  };
  const courseService: any = {
    getSingleCourse: jest.fn(async () => ({
      id: 7,
      title: 'T',
      isFinished: opts.finished ?? true,
      finishedAt: new Date('2026-12-01T09:00:00Z'),
      Instractor: { id: 9 },
    })),
  };
  const certificateService: any = { creatCertification: jest.fn().mockResolvedValue({}) };
  const svc = new EnrollmentService(enrollRepo, courseService, certificateService, {} as any, {} as any);
  return { svc, enrollRepo, courseService, certificateService };
};

describe('EnrollmentService.updateEnrollStatus certificate retry', () => {
  it('completes an in-progress enrollment and issues the certificate with the same time', async () => {
    const e = { status: EnrollmentStatus.IN_PROGRESS, completedAt: null, course: { title: 'T' } };
    const { svc, enrollRepo, certificateService } = make(e);
    await svc.updateEnrollStatus(7, 5);
    expect(e.status).toBe(EnrollmentStatus.COMPLETED);
    expect(e.completedAt).toBeInstanceOf(Date);
    expect(enrollRepo.save).toHaveBeenCalledTimes(1);
    expect(certificateService.creatCertification).toHaveBeenCalledWith(5, 7, 'T', e.completedAt);
  });

  it('on an already completed enrollment retries the certificate and changes nothing else', async () => {
    const done = new Date('2026-11-20T09:00:00Z');
    const e = { status: EnrollmentStatus.COMPLETED, completedAt: done, course: { title: 'T' } };
    const { svc, enrollRepo, certificateService } = make(e);
    await svc.updateEnrollStatus(7, 5);
    expect(enrollRepo.save).not.toHaveBeenCalled();
    expect(e.completedAt).toBe(done);
    expect(certificateService.creatCertification).toHaveBeenCalledWith(5, 7, 'T', done);
  });

  it('does not make up a date for an old completed enrollment without one', async () => {
    const e = { status: EnrollmentStatus.COMPLETED, completedAt: null, course: { title: 'T' } };
    const { svc, enrollRepo, certificateService } = make(e);
    await svc.updateEnrollStatus(7, 5);
    expect(enrollRepo.save).not.toHaveBeenCalled();
    expect(e.completedAt).toBeNull();
    expect(certificateService.creatCertification).toHaveBeenCalledWith(5, 7, 'T', null);
  });

  it('passes a certificate failure on to the caller', async () => {
    const e = { status: EnrollmentStatus.COMPLETED, completedAt: null, course: { title: 'T' } };
    const { svc, certificateService } = make(e);
    certificateService.creatCertification.mockRejectedValue(new Error('boom'));
    await expect(svc.updateEnrollStatus(7, 5)).rejects.toThrow('boom');
  });
});

describe('EnrollmentService.updateEnrollStatus never issues a certificate on its own', () => {
  it('refuses while the teacher has not ended the course', async () => {
    const e = { status: EnrollmentStatus.IN_PROGRESS, completedAt: null, course: { title: 'T' } };
    const { svc, enrollRepo, certificateService } = make(e, { finished: false });
    const res: any = await svc.updateEnrollStatus(7, 5);
    expect(res.message).toContain('المدرس');
    expect(enrollRepo.save).not.toHaveBeenCalled();
    expect(e.status).toBe(EnrollmentStatus.IN_PROGRESS);
    expect(certificateService.creatCertification).not.toHaveBeenCalled();
  });

  it('refuses while lessons are left, even for an enrollment already marked completed', async () => {
    const e = { status: EnrollmentStatus.COMPLETED, completedAt: null, course: { title: 'T' } };
    const { svc, certificateService } = make(e, { finished: true, total: 5, done: 4 });
    await svc.updateEnrollStatus(7, 5);
    expect(certificateService.creatCertification).not.toHaveBeenCalled();
  });

  it('issues the certificate once the course is ended and every lesson is watched', async () => {
    const e = { status: EnrollmentStatus.IN_PROGRESS, completedAt: null, course: { title: 'T' } };
    const { svc, certificateService } = make(e, { finished: true, total: 4, done: 4 });
    await svc.updateEnrollStatus(7, 5);
    expect(e.status).toBe(EnrollmentStatus.COMPLETED);
    expect(certificateService.creatCertification).toHaveBeenCalledTimes(1);
  });
});

describe('a lesson added after the course was ended blocks the certificate on its own', () => {
  it('refuses even though the course still says it is finished (a reopen that never ran)', async () => {
    const e = { status: EnrollmentStatus.IN_PROGRESS, completedAt: null, course: { title: 'T' } };
    const { svc, certificateService } = make(e, { finished: true, addedAfterEnd: 1, total: 4, done: 4 });
    const res: any = await svc.updateEnrollStatus(7, 5);
    expect(res.message).toContain('اتضافله دروس');
    expect(certificateService.creatCertification).not.toHaveBeenCalled();
  });
});
