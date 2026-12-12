import { BadRequestException } from '@nestjs/common';
import { SectionService } from './section.service';

function build(opts: { paid?: number; deletedAt?: Date | null } = {}) {
  const section: any = { id: 3, deletedAt: opts.deletedAt ?? null, course: { id: 9, Instractor: { id: 1 } } };
  const manager: any = {
    query: jest.fn(async (sql: string) => (/purchase/.test(sql) ? [{ n: String(opts.paid ?? 0) }] : [{ n: '2' }])),
    update: jest.fn(async () => ({})),
    delete: jest.fn(),
    transaction: async (fn: any) => fn(manager),
  };
  const repo: any = { findOne: jest.fn(async () => section), update: jest.fn(async () => ({})), manager };
  const enroll: any = { reopenOnContentChange: jest.fn(async () => undefined) };
  return { svc: new SectionService(repo, {} as any, enroll), manager, repo, enroll };
}

describe('deleting a unit is a soft delete', () => {
  it('marks the unit deleted, removes nothing, reports the lessons it keeps', async () => {
    const { svc, manager } = build();
    const r = await svc.deleteSection(3, 1);
    expect(r).toMatchObject({ deleted: true, lessonsKept: 2 });
    expect(manager.update).toHaveBeenCalledWith(expect.anything(), { id: 3 }, { deletedAt: expect.any(Date) });
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.query.mock.calls.every((c: any[]) => !/DELETE/i.test(c[0]))).toBe(true);
  });
  it('a unit students paid for is refused', async () => {
    const { svc, manager } = build({ paid: 1 });
    await expect(svc.deleteSection(3, 1)).rejects.toThrow(BadRequestException);
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('restore clears deletedAt and reopens the course; restoring a live unit is refused', async () => {
    const a = build({ deletedAt: new Date() });
    await a.svc.restoreSection(3, 1);
    expect(a.repo.update).toHaveBeenCalledWith({ id: 3 }, { deletedAt: null });
    expect(a.enroll.reopenOnContentChange).toHaveBeenCalledWith(9);
    await expect(build().svc.restoreSection(3, 1)).rejects.toThrow(BadRequestException);
  });
});
