import { PurchaseService } from './Purchase/purchase.service';
import { ProgressService } from './progress/progress.service';

describe('instructor totalProfite', () => {
  const svc = (rows: any[]) => {
    const query = jest.fn().mockResolvedValue(rows);
    return { service: new PurchaseService({ manager: { query } } as any, {} as any, {} as any, {} as any, {} as any), query };
  };
  it('is "0" (not null) when there are no paid sales', async () => {
    expect(await svc([]).service.getTotalProfite(1)).toBe('0');
    expect(await svc([{ totalAmount: null }]).service.getTotalProfite(1)).toBe('0');
  });
  it('keeps the existing string type when there are paid sales (SUM comes back as text)', async () => {
    expect(await svc([{ totalAmount: '350' }]).service.getTotalProfite(1)).toBe('350');
  });
  it("counts the teacher's book sales with his course sales", async () => {
    const { service, query } = svc([{ totalAmount: '500' }]);
    await service.getTotalProfite(7);
    const [sql, params] = query.mock.calls[0];
    // both kinds of accepted transfer, in one number
    expect(sql).toContain('FROM purchase p');
    expect(sql).toContain('FROM book_purchase bp');
    expect(sql).toContain('JOIN books b ON b.id = bp."bookId"');
    expect(params).toEqual([7, 'PAID']);
  });
});

describe('student last lesson ("continue learning")', () => {
  it('asks for the most recently updated progress first, ties by newest id', async () => {
    const find = jest.fn().mockResolvedValue({ id: 3 });
    const svc = new ProgressService({ findOne: find } as any, {} as any, {} as any, {} as any);
    await svc.getLastLessonForStudnt(5);
    expect(find.mock.calls[0][0].order).toEqual({ updatedAt: 'DESC', id: 'DESC' });
  });
});
