import { createHash } from 'crypto';
import { PurchaseService } from './purchase.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const png: any = { buffer: pngBuffer, mimetype: 'image/png', size: pngBuffer.length, originalname: 'a.png' };
const pngHash = createHash('sha256').update(pngBuffer).digest('hex');

function make(opts: { refClash?: any; proofClash?: any; amount?: number; price?: number; discountPrice?: number | null } = {}) {
  const row = {
    id: 1,
    status: StatusEnum.PENDING,
    amount: opts.amount ?? 100,
    user: { id: 3 },
    course: { id: 5, title: 'C', price: opts.price ?? 100, discountPrice: opts.discountPrice ?? null, Instractor: { id: 9 } },
  };
  const setCalls: any[] = [];
  const repo: any = {
    // first findOne loads the purchase, second checks the reference number, third checks the screenshot
    findOne: jest
      .fn()
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(opts.refClash ?? null)
      .mockResolvedValue(opts.proofClash ?? null),
    manager: { query: jest.fn().mockResolvedValue([{ paid: '0' }]) },
    createQueryBuilder: () => {
      const b: any = {};
      b.update = () => b;
      b.set = (v: any) => {
        setCalls.push(v);
        return b;
      };
      b.where = () => b;
      b.execute = async () => ({ affected: 1 });
      return b;
    },
  };
  const cloud: any = {
    uploadFile: jest.fn(async () => ({ secure_url: 'u', public_id: 'p' })),
    destroyAsset: jest.fn(async () => true),
    getAsset: jest.fn(async () => ({
      publicId: 'course/images/x',
      secureUrl: 'u2',
      bytes: 100,
      format: 'png',
      folder: 'course/images',
      resourceType: 'image',
      type: 'upload',
    })),
  };
  const notif: any = { creatNotification: jest.fn(async () => undefined) };
  const dto: any = { transactionId: 'ref-1', paymentMethod: 'instapay' };
  return { svc: new PurchaseService(repo, {} as any, {} as any, cloud, notif), repo, cloud, notif, setCalls, dto };
}

describe('confirmCheckOut: fake receipt protection', () => {
  it('rejects a reference number already used on another request, before any upload', async () => {
    const { svc, cloud, dto } = make({ refClash: { id: 77 } });
    await expect(svc.confirmCheckOut(5, dto, 3, png)).rejects.toThrow(/رقم العملية/);
    expect(cloud.uploadFile).not.toHaveBeenCalled();
  });

  it('lets the same request keep its own reference number', async () => {
    const { svc, setCalls, dto } = make({ refClash: { id: 1 } });
    await svc.confirmCheckOut(5, dto, 3, png);
    expect(setCalls).toHaveLength(1);
  });

  it('rejects a screenshot already used on another request and deletes the new copy', async () => {
    const { svc, cloud, dto } = make({ proofClash: { id: 88 } });
    await expect(svc.confirmCheckOut(5, dto, 3, png)).rejects.toThrow(/صورة الإيصال/);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('p');
  });

  it('stores the screenshot hash and the submit time with the proof', async () => {
    const { svc, setCalls, dto } = make();
    await svc.confirmCheckOut(5, dto, 3, png);
    expect(setCalls[0]).toMatchObject({ proofHash: pngHash, suspicious: false, suspiciousReason: null });
    expect(setCalls[0].submittedAt).toBeInstanceOf(Date);
  });

  it('spaces in the reference number are ignored when storing and comparing', async () => {
    const { svc, setCalls, repo, dto } = make();
    dto.transactionId = ' 123 456 ';
    await svc.confirmCheckOut(5, dto, 3, png);
    expect(setCalls[0].transactionId).toBe('123456');
    expect(repo.findOne.mock.calls[1][0].where.transactionId).toBe('123456');
  });

  it('marks the request suspicious when the course price changed after the request', async () => {
    const { svc, setCalls, dto } = make({ amount: 100, price: 150 });
    await svc.confirmCheckOut(5, dto, 3, png);
    expect(setCalls[0].suspicious).toBe(true);
    expect(setCalls[0].suspiciousReason).toContain('150');
  });

  it('compares against the discount price when there is one', async () => {
    const { svc, setCalls, dto } = make({ amount: 80, price: 100, discountPrice: 80 });
    await svc.confirmCheckOut(5, dto, 3, png);
    expect(setCalls[0].suspicious).toBe(false);
  });

  it('the direct-upload path is hashed from the stored bytes, not from what the client claims', async () => {
    const { svc, setCalls, dto } = make();
    dto.proofPublicId = 'course/images/x';
    const bytes = Buffer.concat([pngBuffer, Buffer.from('real image bytes')]);
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch' as any)
      .mockResolvedValue({ ok: true, arrayBuffer: async () => body } as any);
    await svc.confirmCheckOut(5, dto, 3, null);
    expect(setCalls[0].proofHash).toBe(createHash('sha256').update(bytes).digest('hex'));
    fetchSpy.mockRestore();
  });
});

describe('getTodayTransfers', () => {
  function todayMake(rows: any[]) {
    const repo: any = {
      createQueryBuilder: () => {
        const b: any = {};
        for (const m of ['innerJoin', 'leftJoin', 'where', 'andWhere', 'select', 'orderBy']) b[m] = () => b;
        b.getRawMany = async () => rows;
        return b;
      },
    };
    return new PurchaseService(repo, {} as any, {} as any, {} as any, {} as any);
  }

  it('sums the day, splits the paid total, and flags a live price mismatch', async () => {
    const svc = todayMake([
      {
        id: 1, status: 'WAITING_APPROVAL', amount: '100', transactionId: 'r1', paymentMethod: 'instapay',
        thumbnail: 'u', suspicious: false, suspiciousReason: null, submittedAt: new Date(),
        studentName: 'A', studentEmail: 'a@x', courseId: 5, courseTitle: 'C', coursePrice: '150', courseDiscountPrice: null,
      },
      {
        id: 2, status: 'PAID', amount: '80', transactionId: 'r2', paymentMethod: 'vodafonCach',
        thumbnail: 'u2', suspicious: false, suspiciousReason: null, submittedAt: new Date(),
        studentName: 'B', studentEmail: 'b@x', courseId: 6, courseTitle: 'D', coursePrice: '100', courseDiscountPrice: '80',
      },
    ]);
    const r = await svc.getTodayTransfers(9);
    expect(r.count).toBe(2);
    expect(r.totalAmount).toBe(180);
    expect(r.paidTotal).toBe(80);
    expect(r.items[0]).toMatchObject({ purchaseId: 1, amountMismatch: true, expectedAmount: 150 });
    expect(r.items[1]).toMatchObject({ purchaseId: 2, amountMismatch: false, expectedAmount: 80 });
    expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('an empty day sums to zero', async () => {
    const r = await todayMake([]).getTodayTransfers(9);
    expect(r).toMatchObject({ count: 0, totalAmount: 0, paidTotal: 0, items: [] });
  });
});
