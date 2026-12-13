import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService, parseTransferRef } from './admin.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

/**
 * Book sales count in the admin's transfers list and totals, next to course transfers, and the admin
 * accepts or refuses them with the same two actions. These tests keep the two kinds apart: a book row is
 * addressed as "book-7", never as "7", so a decision can never land on a different course's row 7.
 */
describe('admin transfers: course sales and book sales in one list', () => {
  const courseRow = {
    kind: 'course', id: 4, status: 'WAITING_APPROVAL', amount: 200, paymentMethod: 'instapay',
    transactionId: 'TRX-1', proofUrl: 'https://img/1.png', submittedAt: '2026-12-13T10:00:00Z',
    suspicious: false, suspiciousReason: null, rejectionReason: null, reviewedById: null,
    studentId: 11, studentName: 'أحمد', studentEmail: 'ahmed@example.com',
    courseId: 9, courseTitle: 'فيزياء', bookId: null, bookTitle: null, expectedAmount: 200,
    teacherId: 3, teacherName: 'أ. سيد', reviewedByName: null,
  };
  const bookRow = {
    kind: 'book', id: 7, status: 'WAITING_APPROVAL', amount: 50, paymentMethod: 'vodafone',
    transactionId: 'TRX-2', proofUrl: 'https://img/2.png', submittedAt: '2026-12-13T11:00:00Z',
    suspicious: true, suspiciousReason: 'السعر اتغير', rejectionReason: null, reviewedById: null,
    studentId: 12, studentName: 'منى', studentEmail: 'mona@example.com',
    courseId: 9, courseTitle: null, bookId: 7, bookTitle: 'ملزمة الفيزياء', expectedAmount: 60,
    teacherId: 3, teacherName: 'أ. سيد', reviewedByName: null,
  };

  const make = (rows: any[] = [courseRow, bookRow], totals: any = { count: 2, sum: 250 }, extra: any = {}) => {
    const db = {
      query: jest.fn(async (sql: string) => {
        if (/count\(\*\)::int AS count/.test(sql)) return [totals];
        if (/^SELECT b\."teacherId"/.test(sql)) return extra.bookTeacherRow ?? [];
        if (/count\(\*\) FROM purchase WHERE/.test(sql)) return [{}];
        return rows;
      }),
    };
    const purchases = { updatPurchaseStatus: jest.fn(async () => ({ message: 'ok' })) };
    const bookPurchases = { decide: jest.fn(async () => ({ message: 'تم قبول الشراء' })) };
    const purchaseRepo = { findOne: jest.fn(async () => ({ id: 5, course: { id: 9, Instractor: { id: 3 } } })) };
    const logRepo = { create: (x: any) => x, save: jest.fn(async () => ({})) };
    const svc = new AdminService(
      db as any, {} as any, {} as any, {} as any, {} as any, {} as any, purchaseRepo as any,
      logRepo as any, purchases as any, {} as any, { deleteUser: jest.fn() } as any, bookPurchases as any,
    );
    return { svc, db, purchases, bookPurchases, purchaseRepo, logRepo };
  };

  it('reads course transfers and book sales in one query, so the filters and the total cover both', async () => {
    const { svc, db } = make();
    const res: any = await svc.listTransfers({});

    const [countSql] = db.query.mock.calls[0] as any[];
    const [rowsSql] = db.query.mock.calls[1] as any[];
    expect(countSql).toContain('FROM book_purchase bp');
    expect(rowsSql).toContain('UNION ALL');
    expect(rowsSql).toContain('FROM purchase p');
    expect(countSql).toContain('UNION ALL');

    expect(res.totalAmount).toBe(250);
    expect(res.total).toBe(2);
    expect(res.items.map((i: any) => i.kind)).toEqual(['course', 'book']);
  });

  it('a book row carries its own number, its book and its teacher', async () => {
    const { svc } = make();
    const res: any = await svc.listTransfers({});
    const [course, book] = res.items;

    expect(course.id).toBe(4);
    expect(course.course).toEqual({ id: 9, title: 'فيزياء' });
    expect(course.book).toBeNull();

    // "book-7", never a bare 7: the purchase table has its own row 7
    expect(book.id).toBe('book-7');
    expect(book.kind).toBe('book');
    expect(book.book).toEqual({ id: 7, title: 'ملزمة الفيزياء' });
    // the older admin page reads course.title, so a book row still fills it with the book's name
    expect(book.course.title).toBe('ملزمة الفيزياء');
    expect(book.teacher).toEqual({ id: 3, name: 'أ. سيد' });
    expect(book.student).toEqual({ id: 12, name: 'منى', email: 'mona@example.com' });
    // a book's price now against the amount he sent
    expect(book.expectedAmount).toBe(60);
    expect(book.amountMismatch).toBe(true);
    expect(book.suspicious).toBe(true);
  });

  it('a student who deleted his account keeps his row, shown as a deleted account', async () => {
    const { svc } = make([{ ...bookRow, studentId: null, studentName: null, studentEmail: null }], { count: 1, sum: 50 });
    const res: any = await svc.listTransfers({});
    expect(res.items[0].student).toEqual({ id: null, name: 'حساب محذوف', email: '' });
  });

  it('the status filter, the teacher filter and the search apply to both kinds', async () => {
    const { svc, db } = make();
    await svc.listTransfers({ status: 'PAID', teacherId: '3', search: 'ملزمة' });
    const [countSql, args] = db.query.mock.calls[0] as any[];
    expect(countSql).toContain('u.status = $1');
    expect(countSql).toContain('u."teacherId" = $2');
    // one search box covers the student, the transfer number, the course name and the book name
    expect(countSql).toContain('u."bookTitle" ILIKE $3');
    expect(countSql).toContain('u."courseTitle" ILIKE $3');
    expect(args).toEqual(['PAID', 3, '%ملزمة%']);
  });

  it('without a status it still hides requests whose proof never arrived, for both kinds', async () => {
    const { svc, db } = make();
    await svc.listTransfers({});
    const [countSql] = db.query.mock.calls[0] as any[];
    expect(countSql).toContain(`u.status <> 'PENDING'`);
  });

  it('the dashboard totals add book sales to course transfers', async () => {
    const { svc, db } = make();
    await svc.stats();
    const [sql] = db.query.mock.calls[0] as any[];
    for (const column of ['pendingTransfers', 'suspiciousPending', 'todayTransfers', 'todayAmount', 'paidTotal']) {
      expect(sql).toContain(column);
    }
    expect((sql.match(/book_purchase/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('an admin accepts a book sale through the same decision the teacher uses', async () => {
    const { svc, bookPurchases, purchaseRepo, logRepo } = make([], { count: 0, sum: 0 }, { bookTeacherRow: [{ teacherId: 3 }] });
    await svc.decideTransfer('book-7', StatusEnum.PAID, 1);

    expect(bookPurchases.decide).toHaveBeenCalledWith(7, StatusEnum.PAID, 3, 1, undefined);
    expect(purchaseRepo.findOne).not.toHaveBeenCalled();
    expect((logRepo.save.mock.calls[0] as any[])[0]).toMatchObject({
      adminId: 1, action: 'book-transfer.accept', targetType: 'book_purchase', targetId: 7,
    });
  });

  it('refusing a book sale keeps the reason the student reads', async () => {
    const { svc, bookPurchases, logRepo } = make([], { count: 0, sum: 0 }, { bookTeacherRow: [{ teacherId: 3 }] });
    await svc.decideTransfer('book-7', StatusEnum.FAILED, 1, 'الإيصال مش واضح');
    expect(bookPurchases.decide).toHaveBeenCalledWith(7, StatusEnum.FAILED, 3, 1, 'الإيصال مش واضح');
    expect((logRepo.save.mock.calls[0] as any[])[0]).toMatchObject({ action: 'book-transfer.reject', targetId: 7 });
  });

  it('a book number that does not exist is not found, never a course row', async () => {
    const { svc, bookPurchases, purchases } = make([], { count: 0, sum: 0 }, { bookTeacherRow: [] });
    await expect(svc.decideTransfer('book-7', StatusEnum.PAID, 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(bookPurchases.decide).not.toHaveBeenCalled();
    expect(purchases.updatPurchaseStatus).not.toHaveBeenCalled();
  });

  it('a course transfer still goes through the purchase decision', async () => {
    const { svc, purchases, bookPurchases, logRepo } = make();
    await svc.decideTransfer(5, StatusEnum.PAID, 1);
    expect(purchases.updatPurchaseStatus).toHaveBeenCalledWith(5, StatusEnum.PAID, 3, 1, undefined);
    expect(bookPurchases.decide).not.toHaveBeenCalled();
    expect((logRepo.save.mock.calls[0] as any[])[0]).toMatchObject({ action: 'transfer.accept', targetType: 'purchase' });
  });

  it('only PAID or FAILED can be decided, for both kinds', async () => {
    const { svc, purchases, bookPurchases } = make();
    await expect(svc.decideTransfer(5, StatusEnum.PENDING, 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.decideTransfer('book-7', StatusEnum.WAITING_APPROVAL, 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(purchases.updatPurchaseStatus).not.toHaveBeenCalled();
    expect(bookPurchases.decide).not.toHaveBeenCalled();
  });
});

describe('transfer ids', () => {
  it('tells a book sale from a course transfer', () => {
    expect(parseTransferRef(12)).toEqual({ kind: 'course', id: 12 });
    expect(parseTransferRef('12')).toEqual({ kind: 'course', id: 12 });
    expect(parseTransferRef('book-7')).toEqual({ kind: 'book', id: 7 });
  });

  it('refuses anything else instead of guessing', () => {
    for (const bad of ['', 'book-', 'book-x', 'abc', '-3', '0', '1.5', '12abc', 'book-7x', null as any]) {
      expect(() => parseTransferRef(bad)).toThrow(BadRequestException);
    }
  });
});

describe('admin transfers controller', () => {
  it('passes the transfer id as it arrived, so a book id reaches the service intact', () => {
    const decideTransfer = jest.fn();
    const controller = new AdminController({ decideTransfer } as any);
    controller.decide('book-7', { status: StatusEnum.PAID }, { id: 1 } as any);
    expect(decideTransfer).toHaveBeenCalledWith('book-7', StatusEnum.PAID, 1, undefined);
  });
});
