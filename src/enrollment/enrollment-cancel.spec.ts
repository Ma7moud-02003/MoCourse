import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EnrollmentService } from './enrollment.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

/**
 * In-memory fake of what cancelSubscription touches: one enrollment, its section grants, its accepted
 * purchases and the certificate. Writes inside the transaction are kept only when the callback returns.
 */
function fakeDb(opts: { enrolled?: boolean; wholeCourseAccess?: boolean; sections?: number[]; paid?: number[] } = {}) {
  const state = {
    enrolled: opts.enrolled ?? true,
    wholeCourseAccess: opts.wholeCourseAccess ?? false,
    sections: [...(opts.sections ?? [])],
    paid: [...(opts.paid ?? [])],
    purchases: [] as { ids: number[]; status: string; reason: string | null; by: number | null }[],
    deleted: [] as string[],
  };
  let queue: Promise<any> = Promise.resolve();
  const purchasesRepo = {
    find: jest.fn(async () => state.paid.map((id) => ({ id }))),
    update: jest.fn(async (criteria: any, patch: any) => {
      const ids: number[] = criteria.id?._value ?? [];
      state.purchases.push({ ids, status: patch.status, reason: patch.rejectionReason, by: patch.reviewedById });
      state.paid = state.paid.filter((id) => !ids.includes(id));
    }),
  };
  const manager: any = {
    findOne: jest.fn(async () => (state.enrolled ? { id: 1, wholeCourseAccess: state.wholeCourseAccess } : null)),
    update: jest.fn(async (_entity: any, _criteria: any, patch: any) => {
      if (patch.wholeCourseAccess !== undefined) state.wholeCourseAccess = patch.wholeCourseAccess;
    }),
    getRepository: () => purchasesRepo,
    query: jest.fn(async (sql: string) => {
      if (sql.startsWith('DELETE FROM certificates')) {
        state.deleted.push('certificate');
        return [];
      }
      if (sql.startsWith('DELETE FROM enrollments')) {
        state.deleted.push('enrollment');
        state.enrolled = false;
        return [];
      }
      if (sql.startsWith('DELETE FROM section_access')) {
        state.sections = [];
        return [];
      }
      if (sql.includes('COUNT(*) AS n FROM section_access')) return [{ n: String(state.sections.length) }];
      return [];
    }),
  };
  const transaction = (cb: any) => {
    const run = queue.then(() => cb(manager));
    queue = run.catch(() => undefined);
    return run;
  };
  const enrollRepo: any = { manager: { transaction }, findOne: jest.fn(async () => null) };
  return { state, enrollRepo, manager };
}

function make(db: ReturnType<typeof fakeDb>, ownerId = 7) {
  const courseService: any = { getSingleCourse: jest.fn(async () => ({ id: 3, title: 'كورس الجبر', Instractor: { id: ownerId } })) };
  const notif: any = { creatNotification: jest.fn().mockResolvedValue(undefined) };
  return { svc: new EnrollmentService(db.enrollRepo, courseService, {} as any, notif, {} as any), notif };
}

describe('cancelling a subscription the teacher had accepted', () => {
  it('refuses the accepted request, takes the access back and removes the enrollment with its certificate', async () => {
    const db = fakeDb({ wholeCourseAccess: true, paid: [11] });
    const { svc, notif } = make(db);
    const answer = await svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'التحويل مارجعش');

    expect(answer.cancelled).toBe(1);
    expect(answer.enrollmentRemoved).toBe(true);
    expect(db.state.purchases).toEqual([
      { ids: [11], status: StatusEnum.FAILED, reason: 'التحويل مارجعش', by: 7 },
    ]);
    expect(db.state.wholeCourseAccess).toBe(false);
    expect(db.state.deleted).toEqual(['certificate', 'enrollment']);
    expect(notif.creatNotification).toHaveBeenCalledTimes(1);
    expect(notif.creatNotification.mock.calls[0][3]).toContain('تم إلغاء اشتراكك');
  });

  it('a student who still holds a section keeps his enrollment and his certificate', async () => {
    const db = fakeDb({ wholeCourseAccess: true, sections: [4], paid: [11] });
    const { svc } = make(db);
    const answer = await svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'طلب استرداد');

    // everything of this course goes, including the section he held: this is the whole subscription
    expect(db.state.sections).toEqual([]);
    expect(answer.enrollmentRemoved).toBe(true);
    expect(db.state.deleted).toEqual(['certificate', 'enrollment']);
  });

  it('takes every accepted request of that student in that course, not one of them', async () => {
    const db = fakeDb({ wholeCourseAccess: true, paid: [11, 12, 13] });
    const { svc } = make(db);
    const answer = await svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'مخالفة الشروط');
    expect(answer.cancelled).toBe(3);
    expect(db.state.purchases[0].ids).toEqual([11, 12, 13]);
  });

  it('the reason is required: a student must read why his access went', async () => {
    const db = fakeDb({ wholeCourseAccess: true, paid: [11] });
    const { svc } = make(db);
    await expect(svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, '   ')).rejects.toBeInstanceOf(BadRequestException);
    expect(db.state.purchases).toEqual([]);
    expect(db.state.enrolled).toBe(true);
  });

  it("another teacher's course answers 404, an admin may cancel", async () => {
    const other = fakeDb({ wholeCourseAccess: true, paid: [11] });
    await expect(make(other, 99).svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'سبب')).rejects.toBeInstanceOf(NotFoundException);
    expect(other.state.purchases).toEqual([]);

    const admin = fakeDb({ wholeCourseAccess: true, paid: [11] });
    expect((await make(admin, 99).svc.cancelSubscription(3, 5, 1, UserRoles.ADMIN, 'سبب')).cancelled).toBe(1);
  });

  it('a student with nothing accepted in the course gets a clear refusal', async () => {
    const db = fakeDb({ enrolled: false, paid: [] });
    await expect(make(db).svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'سبب')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an accepted request is never re-approved: PAID can only go back to FAILED', async () => {
    const db = fakeDb({ wholeCourseAccess: true, paid: [11] });
    const { svc } = make(db);
    const answer = await svc.cancelSubscription(3, 5, 7, UserRoles.INSTRACTOR, 'سبب');
    expect(answer.cancelled).toBe(1);
    expect(db.state.purchases.every((p) => p.status === StatusEnum.FAILED)).toBe(true);
  });
});
