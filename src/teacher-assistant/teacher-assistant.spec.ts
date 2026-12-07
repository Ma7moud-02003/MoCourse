import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { TeacherAssistantService } from './teacher-assistant.service';
import { PurchaseService } from 'src/Purchase/purchase.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

function make(opts: { link?: any; user?: any } = {}) {
  const updates: any[] = [];
  const saved: any[] = [];
  const deleted: any[] = [];
  const linkRepo: any = {
    findOne: jest.fn(async () => opts.link ?? null),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => saved.push(x)),
    delete: jest.fn(async (x: any) => deleted.push(x)),
  };
  const userRepoInner: any = { update: jest.fn(async (...a: any[]) => updates.push(a)) };
  const manager: any = {
    getRepository: (e: any) => (e?.name === 'TeacherAssistantEntity' ? linkRepo : userRepoInner),
  };
  const userRepo: any = {
    manager: { transaction: async (cb: any) => cb(manager) },
    createQueryBuilder: () => ({ where: () => ({ getOne: async () => opts.user ?? null }) }),
  };
  const svc = new TeacherAssistantService(linkRepo, userRepo, {} as any, {} as any);
  return { svc, updates, saved, deleted, linkRepo };
}

describe('resolveTeacherId', () => {
  it('a teacher works on his own data', async () => {
    expect(await make().svc.resolveTeacherId({ id: 9, role: UserRoles.INSTRACTOR })).toBe(9);
  });
  it('an assistant gets the teacher from the database link, not from the request', async () => {
    const { svc, linkRepo } = make({ link: { id: 1, teacher: { id: 9 } } });
    expect(await svc.resolveTeacherId({ id: 4, role: UserRoles.ASSISTANT })).toBe(9);
    expect(linkRepo.findOne.mock.calls[0][0].where.assistant.id).toBe(4);
  });
  it('an assistant token with no link (removed assistant, old token) is refused', async () => {
    await expect(make().svc.resolveTeacherId({ id: 4, role: UserRoles.ASSISTANT })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('a student with a link works for his teacher and stays a student', async () => {
    const { svc } = make({ link: { id: 1, teacher: { id: 9 } } });
    expect(await svc.resolveTeacherId({ id: 4, role: UserRoles.STUDENT })).toBe(9);
  });
  it('a student with no link, and admins, get no teacher', async () => {
    await expect(make().svc.resolveTeacherId({ id: 4, role: UserRoles.STUDENT })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make().svc.resolveTeacherId({ id: 4, role: UserRoles.ADMIN })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('add assistant', () => {
  const student = { id: 4, role: UserRoles.STUDENT, isVerified: true, email: 'a@b.com', fullName: 'A' };
  it('links a verified student as assistant and keeps his role student', async () => {
    const { svc, updates, saved } = make({ user: student });
    const r: any = await svc.add(9, ' A@B.com ');
    expect(r.assistant.id).toBe(4);
    expect(updates).toHaveLength(0);
    expect(saved[0]).toEqual({ teacher: { id: 9 }, assistant: { id: 4 } });
  });
  it('unknown email, yourself, teachers and admins are refused', async () => {
    await expect(make().svc.add(9, 'x@y.com')).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ user: { ...student, id: 9 } }).svc.add(9, 'a@b.com')).rejects.toBeInstanceOf(BadRequestException);
    await expect(make({ user: { ...student, role: UserRoles.INSTRACTOR } }).svc.add(9, 'a@b.com')).rejects.toBeInstanceOf(BadRequestException);
    await expect(make({ user: { ...student, role: UserRoles.ADMIN } }).svc.add(9, 'a@b.com')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('the same assistant added twice by the same teacher is refused', async () => {
    await expect(make({ user: student, link: { teacher: { id: 9 } } }).svc.add(9, 'a@b.com')).rejects.toThrow('بالفعل');
  });
  it('an unverified account is refused', async () => {
    await expect(make({ user: { ...student, isVerified: false } }).svc.add(9, 'a@b.com')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('an assistant of another teacher is refused', async () => {
    const m = make({ user: student, link: { teacher: { id: 7 } } });
    await expect(m.svc.add(9, 'a@b.com')).rejects.toThrow('مدرس آخر');
  });
});

describe('remove assistant', () => {
  it('only the linked teacher can remove: the lookup uses both ids, no link means 404', async () => {
    const m = make();
    await expect(m.svc.remove(9, 4)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.linkRepo.findOne.mock.calls[0][0].where).toEqual({ assistant: { id: 4 }, teacher: { id: 9 } });
    expect(m.updates).toHaveLength(0);
  });
  it('removing deletes the link only and leaves the role alone', async () => {
    const m = make({ link: { id: 1 } });
    await m.svc.remove(9, 4);
    expect(m.deleted).toEqual([1]);
    expect(m.updates).toHaveLength(0);
  });
});

describe('assistant decides a transfer', () => {
  function purchaseSvc(studentId: number) {
    const patches: any[] = [];
    const repo: any = {
      findOne: jest.fn(async () => ({ id: 1, status: StatusEnum.WAITING_APPROVAL, course: { id: 5, title: 'C', Instractor: { id: 9 } }, user: { id: studentId } })),
      update: jest.fn(async (_i: number, p: any) => patches.push(p)),
    };
    const purchaseRepo: any = { manager: { transaction: async (cb: any) => cb({ getRepository: () => repo }) } };
    const enroll: any = { enrollCourseInTransaction: jest.fn(async () => true) };
    enroll.grantAccessInTransaction = (...a: any[]) => enroll.enrollCourseInTransaction(...a);
    const notif: any = { creatNotification: jest.fn().mockResolvedValue(undefined) };
    return { svc: new PurchaseService(purchaseRepo, {} as any, enroll, {} as any, notif), patches, enroll };
  }
  it('records the assistant as the reviewer', async () => {
    const { svc, patches } = purchaseSvc(3);
    await svc.updatPurchaseStatus(1, StatusEnum.PAID, 9, 4);
    expect(patches[0]).toEqual({ status: StatusEnum.PAID, reviewedById: 4, rejectionReason: null, paidAt: expect.any(Date) });
  });
  it('the teacher is recorded as reviewer when he decides himself', async () => {
    const { svc, patches } = purchaseSvc(3);
    await svc.updatPurchaseStatus(1, StatusEnum.FAILED, 9);
    expect(patches[0]).toEqual({ status: StatusEnum.FAILED, reviewedById: 9, rejectionReason: null, paidAt: null });
  });
  it('an assistant cannot approve his own purchase', async () => {
    const { svc, patches, enroll } = purchaseSvc(4);
    await expect(svc.updatPurchaseStatus(1, StatusEnum.PAID, 9, 4)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(patches).toHaveLength(0);
    expect(enroll.enrollCourseInTransaction).not.toHaveBeenCalled();
  });
  it("a different teacher's purchase is refused", async () => {
    const { svc } = purchaseSvc(3);
    await expect(svc.updatPurchaseStatus(1, StatusEnum.PAID, 8, 4)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
