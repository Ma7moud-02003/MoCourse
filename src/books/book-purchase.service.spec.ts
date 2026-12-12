import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { BookPurchaseService } from './book-purchase.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { PaymentMethoeEnum } from 'src/utils/enums/paymentMethode.enum';
import { NotificationType } from 'src/utils/enums/notification.enum';

const PROOF = {
  publicId: 'course/images/proof', secureUrl: 'https://res.cloudinary.com/x/image/upload/course/images/proof.jpg', bytes: 4000,
  folder: 'course/images', resourceType: 'image', type: 'upload', format: 'jpg', durationSeconds: null,
};

function build(opts: {
  book?: any;
  existing?: any;
  enrolled?: boolean;
  teacherNumbers?: boolean;
  refClash?: boolean;
  proofClash?: boolean;
  salesRows?: any[];
  insertConflict?: boolean;
  updateAffected?: number;
  lockedStatus?: StatusEnum;
  ownerId?: number;
} = {}) {
  const saved: any[] = [];
  const queries: { sql: string; params: any[] }[] = [];
  const rows: any[] = opts.existing ? [opts.existing] : [];

  const purchaseRepo: any = {
    create: (x: any) => ({ id: 7, ...x }),
    save: jest.fn(async (p: any) => { saved.push(p); return p; }),
    findOne: jest.fn(async () => rows[0] ?? null),
    find: jest.fn(async () => []),
    update: jest.fn(async (_where: any, values: any) => { Object.assign(rows[0] ?? {}, values); return { affected: 1 }; }),
    createQueryBuilder: () => ({
      update: () => ({
        set: (values: any) => ({
          where: () => ({ execute: async () => { Object.assign(rows[0] ?? {}, values); return { affected: opts.updateAffected ?? 1 }; } }),
        }),
      }),
    }),
    manager: {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/FROM payment_info/.test(sql)) return opts.teacherNumbers === false ? [] : [{ one: 1 }];
        // one request with its book: the shape both confirm() and decide() read
        if (/FROM book_purchase bp/.test(sql) && !/bp\.suspicious/.test(sql)) {
          if (!rows[0]) return [];
          return [{
            id: rows[0].id,
            status: rows[0].status,
            amount: rows[0].amount,
            userId: 20,
            studentId: 20,
            bookId: 9,
            bookTitle: 'كتاب الفيزياء',
            bookPrice: rows[0].book?.price ?? 75,
            teacherId: opts.ownerId ?? rows[0].book?.teacherId ?? 3,
          }];
        }
        if (/bp.suspicious/.test(sql)) return opts.salesRows ?? [];
        if (/"userId" = \$2 AND status = 'PAID'/.test(sql)) return opts.bought ? [{ 1: 1 }] : [];
        if (/INSERT INTO book_purchase/.test(sql)) {
          if (opts.insertConflict) return [];
          saved.push({ amount: params[0], book: { id: params[1] }, user: { id: params[2] }, status: 'PENDING' });
          return [{ id: 7 }];
        }
        if (/FOR UPDATE/.test(sql)) return rows[0] ? [{ id: rows[0].id, status: opts.lockedStatus ?? rows[0].status }] : [];
        // one request with its book: the shape both confirm() and decide() read
        if (/FROM book_purchase bp/.test(sql) && !/bp\.suspicious/.test(sql)) {
          if (!rows[0]) return [];
          return [{
            id: rows[0].id,
            status: rows[0].status,
            amount: rows[0].amount,
            userId: 20,
            studentId: 20,
            bookId: 9,
            bookTitle: 'كتاب الفيزياء',
            bookPrice: rows[0].book?.price ?? 75,
            teacherId: opts.ownerId ?? rows[0].book?.teacherId ?? 3,
          }];
        }
        // the student sends the proof: the request goes to waiting, and keeps the transfer number
        if (/SET status = 'WAITING_APPROVAL'/.test(sql)) {
          if (rows[0]) { rows[0].status = 'WAITING_APPROVAL'; rows[0].transactionId = params[1]; }
          return [{ id: params[0] }];
        }
        // the teacher decides
        if (/SET status = \$2::purchase_status_enum/.test(sql)) {
          if (rows[0]) {
            rows[0].status = params[1];
            rows[0].rejectionReason = params[3];
            rows[0].paidAt = params[4] ?? null;
          }
          return [{ id: params[0] }];
        }
        if (/FROM book_purchase WHERE "bookId" = \$1 AND "userId" = \$2 LIMIT 1/.test(sql)) return opts.existing ? [opts.existing] : [];
        if (/FROM purchase WHERE "transactionId"/.test(sql)) return opts.refClash ? [{ 1: 1 }] : [];
        if (/FROM purchase WHERE "proofHash"/.test(sql)) return opts.proofClash ? [{ 1: 1 }] : [];
        return [];
      }),
      // the decision runs in a transaction: hand back a manager whose repository is the same mock
      transaction: async (fn: any) => fn({ query: purchaseRepo.manager.query, getRepository: () => purchaseRepo }),
    },
  };
  const booksRepo: any = {
    findOne: jest.fn(async () => (opts.book === undefined ? { id: 9, courseId: 12, price: 75, title: 'كتاب الفيزياء', teacherId: 3 } : opts.book)),
  };
  const enrollment: any = { verifyStudentEnrollment: jest.fn(async () => opts.enrolled ?? true) };
  const cloud: any = {
    getAsset: jest.fn(async () => PROOF),
    destroyAsset: jest.fn(async () => true),
    uploadFile: jest.fn(async () => ({ secure_url: PROOF.secureUrl, public_id: PROOF.publicId })),
  };
  const notifications: any = { creatNotification: jest.fn(async () => true) };
  (global as any).fetch = jest.fn(async () => ({
    ok: true, status: 200, arrayBuffer: async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
  }));
  return {
    service: new BookPurchaseService(purchaseRepo, booksRepo, enrollment, cloud, notifications),
    purchaseRepo, booksRepo, enrollment, cloud, notifications, saved, queries,
  };
}

describe('BookPurchaseService.buy', () => {
  it('opens a request for a paid book at its current price', async () => {
    const { service, saved } = build();
    const answer = await service.buy(9, 20);
    expect(saved).toHaveLength(1);
    expect(saved[0].amount).toBe(75);
    expect(saved[0].status).toBe(StatusEnum.PENDING);
    expect(answer.amount).toBe(75);
  });

  it('refuses a free book: there is nothing to buy', async () => {
    const { service } = build({ book: { id: 9, courseId: 12, price: null, title: 'كتاب' } });
    await expect(service.buy(9, 20)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hides the book from a student outside the audience', async () => {
    const { service, saved } = build({ enrolled: false });
    await expect(service.buy(9, 20)).rejects.toBeInstanceOf(NotFoundException);
    expect(saved).toHaveLength(0);
  });

  it('follows the request that already exists instead of opening a second one', async () => {
    const waiting = build({ existing: { id: 7, status: StatusEnum.WAITING_APPROVAL, amount: 75 } });
    expect((await waiting.service.buy(9, 20)).message).toContain('مراجعة');
    expect(waiting.saved).toHaveLength(0);

    const rejected = build({ existing: { id: 7, status: StatusEnum.FAILED, amount: 75 } });
    await rejected.service.buy(9, 20);
    expect(rejected.purchaseRepo.update).toHaveBeenCalledWith({ id: 7, status: StatusEnum.FAILED }, { status: StatusEnum.PENDING });

    const owned = build({ existing: { id: 7, status: StatusEnum.PAID, amount: 75 } });
    await expect(owned.service.buy(9, 20)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('BookPurchaseService.confirm', () => {
  // a fresh object for every test: the tests change the status, so a shared one would leak into the next
  const existing = () => ({ id: 7, status: StatusEnum.PENDING, amount: 75, user: { id: 20 }, book: { id: 9, title: 'كتاب الفيزياء', price: 75, teacherId: 3 } });
  const dto = { paymentMethod: PaymentMethoeEnum.INSYTAPAY, transactionId: ' 123 456 ', proofPublicId: 'course/images/proof' } as any;

  it('moves the request to waiting for the teacher with the proof', async () => {
    const request = existing();
    const { service, queries } = build({ existing: request });
    await service.confirm(9, dto, 20, null);
    // the reference number is stored without spaces and in lower case
    expect(queries.some((q) => q.params[0] === '123456')).toBe(true);
    expect(request.status).toBe(StatusEnum.WAITING_APPROVAL);
  });

  it('refuses a teacher who has not added payment numbers', async () => {
    const { service } = build({ existing: existing(), teacherNumbers: false });
    await expect(service.confirm(9, dto, 20, null)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a transfer number that already proves another request, before uploading anything', async () => {
    const { service, cloud } = build({ existing: existing(), refClash: true });
    await expect(service.confirm(9, dto, 20, null)).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).not.toHaveBeenCalled();
  });

  it('refuses a screenshot that already proves another request, and deletes the copy it just uploaded', async () => {
    const { service, cloud } = build({ existing: existing(), proofClash: true });
    await expect(service.confirm(9, dto, 20, null)).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/images/proof');
  });

  it('refuses when there is no request for this book', async () => {
    const { service } = build({ existing: null });
    await expect(service.confirm(9, dto, 20, null)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a request that is already paid or waiting', async () => {
    const { service } = build({ existing: { ...existing(), status: StatusEnum.PAID } });
    await expect(service.confirm(9, dto, 20, null)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('BookPurchaseService.decide', () => {
  const waiting = () => ({ id: 7, status: StatusEnum.WAITING_APPROVAL, amount: 75, user: { id: 20 }, book: { id: 9, title: 'كتاب', teacherId: 3 } });

  it('accepts a sale and records the moment the money arrived', async () => {
    const existing = waiting();
    const { service, purchaseRepo, notifications } = build({ existing });
    const answer = await service.decide(7, StatusEnum.PAID, 3, 3);
    expect(answer.message).toContain('قبول');
    expect(existing.status).toBe(StatusEnum.PAID);
    expect(existing.paidAt).toBeInstanceOf(Date);
    // the decision is one UPDATE on the row, with the teacher as the reviewer
    expect(purchaseRepo.manager.query.mock.calls.some((c: any[]) => /SET status = \$2::purchase_status_enum/.test(c[0]))).toBe(true);
    expect(notifications.creatNotification).toHaveBeenCalledWith(9, 20, expect.any(String), expect.stringContaining('كتاب'), NotificationType.BOOK);
  });

  it('refuses the decision of another teacher', async () => {
    const { service } = build({ existing: waiting() });
    await expect(service.decide(7, StatusEnum.PAID, 8, 8)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('takes an accepted sale back only with a reason the student reads', async () => {
    const accepted = { ...waiting(), status: StatusEnum.PAID };
    const { service } = build({ existing: accepted });
    await expect(service.decide(7, StatusEnum.FAILED, 3, 3)).rejects.toBeInstanceOf(BadRequestException);
    const answer = await service.decide(7, StatusEnum.FAILED, 3, 3, 'التحويل رجع');
    expect(answer.message).toContain('إلغاء');
    expect(accepted.status).toBe(StatusEnum.FAILED);
    expect(accepted.paidAt).toBeNull();
    expect(accepted.rejectionReason).toBe('التحويل رجع');
  });

  it('accepts or refuses only a request that is waiting', async () => {
    const { service } = build({ existing: { ...waiting(), status: StatusEnum.PENDING } });
    await expect(service.decide(7, StatusEnum.PAID, 3, 3)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('BookPurchaseService.listForTeacher', () => {
  // one waiting sale, as the SQL returns it
  const SALE = {
    id: 3, status: 'WAITING_APPROVAL', amount: 75, paymentMethod: 'instapay', transactionId: 'insta-99213',
    thumbnail: 'https://res.cloudinary.com/x/image/upload/course/images/proof.jpg', submittedAt: new Date(),
    suspicious: false, suspiciousReason: null, rejectionReason: null,
    bookId: 9, bookTitle: 'ملزمة الفيزياء', userId: 20, userName: 'يوسف إبراهيم', userEmail: 'yousef@example.com',
  };

  it('lists the waiting sales of his books, with the student and the book', async () => {
    const { service, queries } = build({ salesRows: [SALE] });
    const sales = await service.listForTeacher(3);
    const hit = queries.find((q) => /FROM book_purchase bp/.test(q.sql))!;
    // only his books, and only the status that was asked for
    expect(hit.sql).toContain('b."teacherId" = $1');
    expect(hit.sql).toContain('bp.status = $2');
    expect(hit.params).toEqual([3, 'WAITING_APPROVAL']);
    expect(sales).toHaveLength(1);
    expect(sales[0].amount).toBe(75);
    expect(sales[0].user.fullName).toBe('يوسف إبراهيم');
    expect(sales[0].book.title).toBe('ملزمة الفيزياء');
  });

  it('shows a deleted student as such instead of a blank name', async () => {
    const { service } = build({ salesRows: [{ ...SALE, userId: null, userName: null, userEmail: null }] });
    const sales = await service.listForTeacher(3);
    expect(sales[0].user).toEqual({ id: null, fullName: 'حساب محذوف', email: '' });
  });

  it('answers an empty list when nothing is waiting', async () => {
    const { service } = build({ salesRows: [] });
    expect(await service.listForTeacher(3)).toEqual([]);
  });
});

describe('BookPurchaseService.status', () => {
  it('says NONE when he never asked, and the status of the request when he did', async () => {
    const none = build({ existing: null });
    expect((await none.service.status(9, 20)).status).toBe('NONE');

    const pending = build({ existing: { id: 7, status: StatusEnum.PENDING, amount: 75 } });
    expect((await pending.service.status(9, 20)).status).toBe(StatusEnum.PENDING);

    const rejected = build({ existing: { id: 7, status: StatusEnum.FAILED, amount: 75, rejectionReason: 'الصورة مش واضحة' } });
    const answer = await rejected.service.status(9, 20);
    expect(answer.canRetry).toBe(true);
    expect(answer.rejectionReason).toBe('الصورة مش واضحة');
  });

  it('hides the book from a student outside the audience', async () => {
    const { service } = build({ enrolled: false });
    await expect(service.status(9, 20)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('still answers for a book with no course, which every student may see', async () => {
    const { service } = build({ book: { id: 9, courseId: null, price: null }, enrolled: false });
    expect((await service.status(9, 20)).status).toBe('NONE');
  });
});
