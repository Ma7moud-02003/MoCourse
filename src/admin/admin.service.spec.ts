import { BadRequestException, ConflictException } from '@nestjs/common';
import { AdminService, dateParam, intParam, likeTerm } from './admin.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';

describe('admin search helpers', () => {
  it('escapes LIKE characters and ignores empty search', () => {
    expect(likeTerm('50%_off')).toBe('%50\\%\\_off%');
    expect(likeTerm('   ')).toBeNull();
    expect(likeTerm(undefined)).toBeNull();
  });
  it('accepts only whole positive numbers and real dates', () => {
    expect(intParam('7')).toBe(7);
    expect(intParam('7.5')).toBeNull();
    expect(intParam('-1')).toBeNull();
    expect(intParam('abc')).toBeNull();
    expect(dateParam('2026-11-30')).toBe('2026-11-30');
    expect(dateParam('2026-13-45')).toBeNull();
    expect(dateParam("2026-11-30'; drop table users;--")).toBeNull();
  });
});

describe('AdminService guards', () => {
  const make = (overrides: any = {}) => {
    const userRepo = { findOne: jest.fn(), update: jest.fn(), manager: { transaction: jest.fn() } };
    const courseRepo = { count: jest.fn(async () => 0), update: jest.fn() };
    const logRepo = { create: (x: any) => x, save: jest.fn(async () => ({})) };
    const purchases = { updatPurchaseStatus: jest.fn(async () => ({ message: 'ok' })) };
    const bookPurchases = { decide: jest.fn(async () => ({ message: 'ok' })) };
    const purchaseRepo = { findOne: jest.fn(async () => ({ id: 5, course: { id: 9, Instractor: { id: 3 } } })) };
    const svc = new AdminService({} as any, userRepo as any, courseRepo as any, {} as any, {} as any, {} as any, purchaseRepo as any, logRepo as any, purchases as any, {} as any, { deleteUser: jest.fn() } as any, bookPurchases as any);
    return { svc, userRepo, courseRepo, logRepo, purchases, purchaseRepo, bookPurchases, ...overrides };
  };

  it('an admin cannot suspend, delete or change the role of himself', async () => {
    const { svc } = make();
    await expect(svc.setSuspended(1, true, 1)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.deleteUser(1, 1)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.setRole(1, UserRoles.STUDENT, 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('another admin cannot be suspended or deleted from here', async () => {
    const { svc, userRepo } = make();
    userRepo.findOne.mockResolvedValue({ id: 2, role: UserRoles.ADMIN });
    await expect(svc.setSuspended(2, true, 1)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.deleteUser(2, 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('the assistant role cannot be set directly', async () => {
    const { svc } = make();
    await expect(svc.setRole(2, UserRoles.ASSISTANT, 1)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a teacher with courses cannot be turned into another role', async () => {
    const { svc, userRepo, courseRepo } = make();
    userRepo.findOne.mockResolvedValue({ id: 2, role: UserRoles.INSTRACTOR });
    courseRepo.count.mockResolvedValue(2);
    await expect(svc.setRole(2, UserRoles.STUDENT, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(userRepo.update).not.toHaveBeenCalled();
  });

  it('accepting a transfer runs through the normal purchase decision with the course teacher, recorded under the admin', async () => {
    const { svc, purchases, logRepo } = make();
    await svc.decideTransfer(5, StatusEnum.PAID, 1);
    expect(purchases.updatPurchaseStatus).toHaveBeenCalledWith(5, StatusEnum.PAID, 3, 1, undefined);
    expect((logRepo.save.mock.calls[0] as any[])[0]).toMatchObject({ adminId: 1, action: 'transfer.accept', targetId: 5 });
  });

  it('only PAID or FAILED can be decided', async () => {
    const { svc, purchases } = make();
    await expect(svc.decideTransfer(5, StatusEnum.PENDING, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(purchases.updatPurchaseStatus).not.toHaveBeenCalled();
  });
});
