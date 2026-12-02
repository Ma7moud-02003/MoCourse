import { NotFoundException } from '@nestjs/common';
import { EnrollmentService } from './enrollment.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function make(enroll: any, ownerId = 7) {
  const enrollRepo: any = { findOne: jest.fn(async () => enroll), save: jest.fn(async (e: any) => e) };
  const accessRepo: any = { findOne: jest.fn(async () => null), manager: { query: jest.fn(async () => []) } };
  const courseService: any = { getSingleCourse: jest.fn(async () => ({ id: 3, Instractor: { id: ownerId } })) };
  return { svc: new EnrollmentService(enrollRepo, courseService, {} as any, {} as any, accessRepo), enrollRepo };
}

describe('suspending a student', () => {
  it('a suspended student has no access, an active one does', async () => {
    expect(await make({ wholeCourseAccess: true, suspendedAt: new Date() }).svc.verifyStudentSectionAccess(1, 2, 3)).toBe(false);
    expect(await make({ wholeCourseAccess: true, suspendedAt: null }).svc.verifyStudentSectionAccess(1, 2, 3)).toBe(true);
    expect(await make({ suspendedAt: new Date() }).svc.verifyStudentEnrollment(1, 3)).toBe(false);
    expect(await make({ suspendedAt: null }).svc.verifyStudentEnrollment(1, 3)).toBe(true);
    expect(await make({ wholeCourseAccess: true, suspendedAt: new Date() }).svc.hasWholeCourseAccess(1, 3)).toBe(false);
    expect(await make({ wholeCourseAccess: true, suspendedAt: new Date() }).svc.getAccessibleSectionIds(1, 3)).toEqual([]);
  });
  it('the teacher still sees a suspended student on the roster check', async () => {
    expect(await make({ id: 1, suspendedAt: new Date() }).svc.isEnrolledIncludingSuspended(1, 3)).toBe(true);
  });
  it("the course's teacher suspends and lifts it", async () => {
    const { svc, enrollRepo } = make({ id: 1, suspendedAt: null });
    const r = await svc.setSuspended(3, 1, 7, UserRoles.INSTRACTOR, true);
    expect(r.suspended).toBe(true);
    expect(enrollRepo.save.mock.calls[0][0].suspendedAt).toBeInstanceOf(Date);
    const lifted = await make({ id: 1, suspendedAt: new Date() }).svc.setSuspended(3, 1, 7, UserRoles.INSTRACTOR, false);
    expect(lifted.suspendedAt).toBeNull();
  });
  it("another teacher or a student who is not enrolled gets 404", async () => {
    await expect(make({ id: 1 }, 99).svc.setSuspended(3, 1, 7, UserRoles.INSTRACTOR, true)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make(null).svc.setSuspended(3, 1, 7, UserRoles.INSTRACTOR, true)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('an admin may suspend in any course', async () => {
    expect((await make({ id: 1 }, 99).svc.setSuspended(3, 1, 1, UserRoles.ADMIN, true)).suspended).toBe(true);
  });
});

describe('my courses section counts', () => {
  it('adds owned and total sections to each enrollment', async () => {
    const enrollRepo: any = {
      find: jest.fn(async () => [{ id: 1, wholeCourseAccess: false, course: { id: 3 } }]),
      manager: { query: jest.fn()
        .mockResolvedValueOnce([{ courseId: 3, total: 4, done: 1 }])
        .mockResolvedValueOnce([{ courseId: 3, total: 5, owned: 2 }]) },
    };
    const svc = new EnrollmentService(enrollRepo, {} as any, {} as any, {} as any, {} as any);
    const [row] = (await svc.getStudentCourses(1)) as any[];
    expect(row.ownedSections).toBe(2);
    expect(row.totalSections).toBe(5);
    expect(row.progressPercent).toBe(25);
    expect(row.wholeCourseAccess).toBe(false);
  });
});
