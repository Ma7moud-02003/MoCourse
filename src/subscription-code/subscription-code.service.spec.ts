import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SubscriptionCodeService } from './subscription-code.service';
import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function make(course: any = { id: 3, title: 'كورس', price: 200, discountPrice: null, isPublished: true, sellMode: CourseSellMode.COURSE, Instractor: { id: 7 } }) {
  const codes: any = {
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => []),
    save: jest.fn(async (row: any) => ({ ...row, id: 11, createdAt: new Date() })),
    create: jest.fn((row: any) => row),
    update: jest.fn(async () => ({})),
  };
  const attempts: any = { create: jest.fn((r: any) => r), save: jest.fn(async (r: any) => r), createQueryBuilder: jest.fn() };
  const courses: any = { findOne: jest.fn(async () => course) };
  const enrollments: any = { findOne: jest.fn(async () => null) };
  const users: any = { findOne: jest.fn(async () => ({ id: 5, email: 'student@example.com', fullName: 'طالب' })) };
  const notifications: any = { creatNotification: jest.fn(async () => ({})) };
  const svc = new SubscriptionCodeService(codes, attempts, courses, enrollments, users, {} as any, notifications);
  return { svc, codes, attempts, courses, enrollments, users, notifications };
}

describe('subscription codes (teacher side)', () => {
  it('makes the number of codes asked for, each with the course and the expiry', async () => {
    const { svc, codes } = make();
    const result = await svc.generate(7, UserRoles.INSTRACTOR, { courseId: 3, count: 3, expiresOn: '2027-01-20' } as any);
    expect(result.created).toBe(3);
    expect(codes.save).toHaveBeenCalledTimes(3);
    const saved = codes.save.mock.calls[0][0];
    expect(saved.courseId).toBe(3);
    expect(saved.teacherId).toBe(7);
    // the whole chosen day counts: the code dies at the very end of it, not at midnight
    expect(saved.expiresAt.getTime()).toBeGreaterThan(new Date('2027-01-20T21:00:00Z').getTime());
  });

  it('refuses another teacher\'s course with a 404, not a 403', async () => {
    const { svc } = make();
    await expect(svc.generate(99, UserRoles.INSTRACTOR, { courseId: 3 } as any)).rejects.toBeInstanceOf(NotFoundException);
    // an admin may work on any course
    await expect(svc.generate(1, UserRoles.ADMIN, { courseId: 3 } as any)).resolves.toBeDefined();
  });

  it('refuses a course that is sold section by section: a code gives the whole course', async () => {
    const { svc } = make({ id: 3, title: 'كورس', price: 100, isPublished: true, sellMode: CourseSellMode.SECTION, Instractor: { id: 7 } });
    await expect(svc.generate(7, UserRoles.INSTRACTOR, { courseId: 3 } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a used code is not revoked: that would take a student\'s access away', async () => {
    const { svc, codes } = make();
    codes.findOne.mockResolvedValueOnce({ id: 4, courseId: 3, usedAt: new Date(), revokedAt: null });
    await expect(svc.revoke(7, UserRoles.INSTRACTOR, 4)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('using a subscription code (student side)', () => {
  it('a code that does not exist counts as one wrong try', async () => {
    const { svc, attempts } = make();
    attempts.createQueryBuilder.mockReturnValue({ where: () => ({ andWhere: () => ({ getCount: async () => 0 }) }) });
    await expect(svc.redeem(5, 'nope1234')).rejects.toBeInstanceOf(BadRequestException);
    expect(attempts.save).toHaveBeenCalledTimes(1);
  });

  it('five wrong codes in the last hour block the student before any lookup', async () => {
    const { svc, codes } = make();
    const qb: any = { where: () => qb, andWhere: () => qb, getCount: async () => 5 };
    (svc as any).attempts.createQueryBuilder = jest.fn(() => qb);
    await expect(svc.redeem(5, 'K7M2PQX4')).rejects.toBeInstanceOf(BadRequestException);
    expect(codes.findOne).not.toHaveBeenCalled();
  });

  it('a real code on a course that is closed is refused and does not burn a try', async () => {
    const { svc, codes, attempts } = make();
    const qb: any = { where: () => qb, andWhere: () => qb, getCount: async () => 0 };
    attempts.createQueryBuilder = jest.fn(() => qb);
    codes.findOne.mockResolvedValue({
      id: 4,
      code: 'K7M2PQX4',
      courseId: 3,
      studentEmail: null,
      usedAt: null,
      revokedAt: null,
      expiresAt: null,
      course: { id: 3, title: 'كورس', isPublished: false, isFinished: false },
    });
    await expect(svc.redeem(5, 'K7M2PQX4')).rejects.toBeInstanceOf(BadRequestException);
    expect(attempts.save).not.toHaveBeenCalled();
  });
});
