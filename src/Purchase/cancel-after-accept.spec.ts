import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PurchaseService } from './purchase.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

/**
 * One purchase row in a fake database. The teacher is id 9, the student id 3, the course id 5.
 * A section purchase carries its section; a whole-course purchase carries none.
 */
function fakeDb(from: StatusEnum, opts: { section?: { id: number; title: string } | null } = {}) {
  const state = { status: from, patch: null as any };
  const repo = {
    findOne: jest.fn(async () => ({
      id: 1, status: state.status,
      course: { id: 5, title: 'كورس', Instractor: { id: 9 } },
      user: { id: 3 },
      section: opts.section ?? null,
    })),
    update: jest.fn(async (_id: number, patch: any) => {
      state.status = patch.status;
      state.patch = patch;
    }),
  };
  const manager: any = { getRepository: () => repo };
  const purchaseRepo: any = { manager: { transaction: (cb: any) => cb(manager), query: jest.fn(async () => []) } };
  const enroll: any = {
    grantAccessInTransaction: jest.fn(async () => undefined),
    revokeAccessInTransaction: jest.fn(async () => undefined),
    dropEnrollmentIfNothingLeftInTransaction: jest.fn(async () => true),
  };
  const notif: any = { creatNotification: jest.fn().mockResolvedValue(undefined) };
  return { state, svc: new PurchaseService(purchaseRepo, {} as any, enroll, {} as any, notif), enroll, notif };
}

describe('taking back an accepted request', () => {
  it('cancels it with the reason, takes the access back and tells the student why', async () => {
    const { state, svc, enroll, notif } = fakeDb(StatusEnum.PAID);
    const answer = await svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9, 9, '  الإيصال ده متكرر  ');

    expect(answer.message).toBe('تم إلغاء الاشتراك');
    expect(state.status).toBe(StatusEnum.FAILED);
    expect(state.patch.rejectionReason).toBe('الإيصال ده متكرر');
    expect(state.patch.reviewedById).toBe(9);
    // a whole-course request takes the course-wide flag back, not a section grant
    expect(enroll.revokeAccessInTransaction).toHaveBeenCalledWith(expect.anything(), 5, 3, null);
    expect(enroll.dropEnrollmentIfNothingLeftInTransaction).toHaveBeenCalledWith(expect.anything(), 5, 3);
    expect(enroll.grantAccessInTransaction).not.toHaveBeenCalled();
    expect(notif.creatNotification.mock.calls[0][3]).toContain('تم إلغاء اشتراكك');
  });

  it('a section request takes back only that section', async () => {
    const { svc, enroll } = fakeDb(StatusEnum.PAID, { section: { id: 4, title: 'الوحدة الأولى' } });
    await svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9, 9, 'مبلغ ناقص');
    expect(enroll.revokeAccessInTransaction).toHaveBeenCalledWith(expect.anything(), 5, 3, 4);
  });

  it('a cancellation without a reason is refused and changes nothing', async () => {
    const { state, svc, enroll } = fakeDb(StatusEnum.PAID);
    await expect(svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9, 9, '  ')).rejects.toBeInstanceOf(BadRequestException);
    expect(state.status).toBe(StatusEnum.PAID);
    expect(enroll.revokeAccessInTransaction).not.toHaveBeenCalled();
  });

  it('an accepted request is never re-approved', async () => {
    const { state, svc, enroll } = fakeDb(StatusEnum.PAID);
    await expect(svc.updatPurchaseStatus(1, StatusEnum.PAID, 9)).rejects.toBeInstanceOf(BadRequestException);
    expect(state.status).toBe(StatusEnum.PAID);
    expect(enroll.grantAccessInTransaction).not.toHaveBeenCalled();
  });

  it('the teacher does it himself: his assistant cannot take an accepted subscription back', async () => {
    const { state, svc, enroll } = fakeDb(StatusEnum.PAID);
    await expect(svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9, 44, 'سبب')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(state.status).toBe(StatusEnum.PAID);
    expect(enroll.revokeAccessInTransaction).not.toHaveBeenCalled();
  });

  it('a request still waiting for approval is refused, not cancelled (that is the plain rejection)', async () => {
    const { state, svc, enroll } = fakeDb(StatusEnum.WAITING_APPROVAL);
    await svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9, 44, 'صورة مش واضحة');
    expect(state.status).toBe(StatusEnum.FAILED);
    expect(state.patch.rejectionReason).toBe('صورة مش واضحة');
    expect(enroll.revokeAccessInTransaction).not.toHaveBeenCalled();
  });
});
