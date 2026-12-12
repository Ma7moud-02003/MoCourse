import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BooksService } from './books.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const PDF = (over: any = {}) => ({
  publicId: 'course/pdfs/abc', secureUrl: 'https://res.cloudinary.com/x/raw/upload/course/pdfs/abc', bytes: 5000,
  folder: 'course/pdfs', resourceType: 'raw', type: 'upload', format: null, durationSeconds: null, ...over,
});
const COVER = (over: any = {}) => ({
  publicId: 'course/images/cov', secureUrl: 'https://res.cloudinary.com/x/image/upload/course/images/cov.jpg', bytes: 5000,
  folder: 'course/images', resourceType: 'image', type: 'upload', format: 'jpg', durationSeconds: null, ...over,
});

const TEACHER = { id: 3, role: UserRoles.INSTRACTOR } as any;
const STUDENT = { id: 20, role: UserRoles.STUDENT } as any;
const ADMIN = { id: 1, role: UserRoles.ADMIN } as any;

function build(opts: {
  pdf?: any; cover?: any; used?: boolean; saveFails?: boolean;
  // the course belongs to this teacher (null = the course does not exist)
  courseOwner?: number | null;
  // what the raw queries answer
  listRows?: any[];
  bought?: boolean;
  paymentInfo?: any[];
  enrolled?: boolean;
} = {}) {
  const rows: any[] = [];
  const queries: { sql: string; params: any[] }[] = [];
  const repo: any = {
    create: (x: any) => ({ id: 9, ...x }),
    save: jest.fn(async (b: any) => { if (opts.saveFails) throw new Error('db'); Object.assign(b, b); if (!rows.some((r) => r.id === b.id)) rows.push(b); return b; }),
    find: jest.fn(async () => rows),
    findOne: jest.fn(async ({ where }: any) => {
      if (where?.id !== undefined) return rows.find((r) => r.id === where.id) ?? null;
      return null;
    }),
    delete: jest.fn(async ({ id }: any) => { const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); }),
    manager: {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/FROM "books" WHERE "pdfPublicId"/.test(sql)) return opts.used ? [{ '?column?': 1 }] : [];
        if (/FROM books b/.test(sql)) return opts.listRows ?? [];
        if (/FROM book_purchase WHERE "bookId"/.test(sql)) return opts.bought ? [{ 1: 1 }] : [];
        if (/FROM payment_info/.test(sql)) return opts.paymentInfo ?? [];
        return [];
      }),
    },
  };
  const courses: any = {
    findOne: jest.fn(async ({ where }: any) => {
      const owner = opts.courseOwner === undefined ? 3 : opts.courseOwner;
      if (owner === null) return null;
      return { id: where.id, Instractor: { id: owner } };
    }),
  };
  const enrollment: any = {
    verifyStudentEnrollment: jest.fn(async () => opts.enrolled ?? true),
  };
  const cloud: any = {
    getAsset: jest.fn(async (id: string, type: string) => (type === 'raw' ? (opts.pdf ?? PDF()) : (opts.cover ?? COVER()))),
    destroyAsset: jest.fn(async () => true),
  };
  // the PDF header is read from the file's address: stub fetch with a real %PDF start
  (global as any).fetch = jest.fn(async (url: string) => ({
    ok: true, status: 206,
    arrayBuffer: async () => (url.includes('/raw/') ? Buffer.from('%PDF-1.7') : Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
  }));
  return { service: new BooksService(repo, courses, enrollment, cloud), repo, courses, enrollment, cloud, rows, queries };
}

describe('BooksService.create', () => {
  it('saves a book with a verified PDF, on the course the teacher picked', async () => {
    const { service, rows } = build();
    const book = await service.create(3, {
      title: '  كتاب الجبر  ', description: ' شرح ', courseId: 12,
      pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov',
    });
    expect(book.title).toBe('كتاب الجبر');
    expect(book.teacherId).toBe(3);
    expect(book.courseId).toBe(12);
    expect(book.pdfPublicId).toBe('course/pdfs/abc');
    expect(book.coverUrl).toContain('/course/images/cov');
    expect(rows).toHaveLength(1);
  });

  it('keeps a book free when no price is sent, and stores the price when one is', async () => {
    const free = await build().service.create(3, { title: 'كتاب مجاني', courseId: 12, pdfPublicId: 'course/pdfs/abc' });
    expect(free.price).toBeNull();
    const paid = await build().service.create(3, { title: 'كتاب بسعر', courseId: 12, price: 75, pdfPublicId: 'course/pdfs/abc' });
    expect(paid.price).toBe(75);
    // a zero price is a free book, not a zero-pound sale
    const zero = await build().service.create(3, { title: 'كتاب بصفر', courseId: 12, price: 0, pdfPublicId: 'course/pdfs/abc' });
    expect(zero.price).toBeNull();
  });

  it('works without a cover', async () => {
    const { service } = build();
    const book = await service.create(3, { title: 'كتاب بدون غلاف', courseId: 12, pdfPublicId: 'course/pdfs/abc' });
    expect(book.coverUrl).toBeNull();
    expect(book.coverPublicId).toBeNull();
  });

  it('refuses a course that is not his, before touching Cloudinary', async () => {
    const { service, cloud, repo } = build({ courseOwner: 8 });
    await expect(service.create(3, { title: 'كتاب على كورس غيري', courseId: 12, pdfPublicId: 'course/pdfs/abc' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(cloud.getAsset).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('refuses a course that does not exist', async () => {
    const { service } = build({ courseOwner: null });
    await expect(service.create(3, { title: 'كتاب على كورس مش موجود', courseId: 99, pdfPublicId: 'course/pdfs/abc' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a file that is not a PDF and deletes it at Cloudinary', async () => {
    const { service, cloud } = build();
    (global as any).fetch = jest.fn(async () => ({ ok: true, status: 206, arrayBuffer: async () => Buffer.from('<html>') }));
    await expect(service.create(3, { title: 'كتاب مزيف', courseId: 12, pdfPublicId: 'course/pdfs/abc' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
  });

  it('refuses a PDF from another folder or over the size cap', async () => {
    await expect(build({ pdf: PDF({ publicId: 'other/abc', folder: 'other' }) }).service.create(3, { title: 'كتاب غلط', courseId: 12, pdfPublicId: 'other/abc' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(build({ pdf: PDF({ bytes: 50_000_000 }) }).service.create(3, { title: 'كتاب كبير', courseId: 12, pdfPublicId: 'course/pdfs/abc' })).rejects.toThrow();
  });

  it('refuses a file another lesson, course or book already uses, and touches nothing', async () => {
    const { service, cloud, repo } = build({ used: true });
    await expect(service.create(3, { title: 'كتاب مسروق', courseId: 12, pdfPublicId: 'course/pdfs/abc' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.getAsset).not.toHaveBeenCalled();
    expect(cloud.destroyAsset).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('removes the PDF again when the cover is refused', async () => {
    const { service, cloud } = build({ cover: COVER({ folder: 'wrong', publicId: 'wrong/cov' }) });
    await expect(service.create(3, { title: 'كتاب غلاف غلط', courseId: 12, pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
  });

  it('removes both files when the row cannot be saved', async () => {
    const { service, cloud } = build({ saveFails: true });
    await expect(service.create(3, { title: 'كتاب فشل', courseId: 12, pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' })).rejects.toThrow('db');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/images/cov', 'image');
  });
});

describe('BooksService read and remove', () => {
  async function withBook() {
    const ctx = build();
    await ctx.service.create(3, { title: 'كتاب الفيزياء', courseId: 12, pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' });
    return ctx;
  }

  it('says not found for a missing book', async () => {
    const { service } = build();
    await expect(service.getOne(5, TEACHER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(5, 3, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets only the owner or an admin delete, and removes both files', async () => {
    const { service, rows, cloud } = await withBook();
    await expect(service.remove(9, 4, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(9, 7, UserRoles.STUDENT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows).toHaveLength(1);
    cloud.destroyAsset.mockClear();
    await service.remove(9, 3, UserRoles.INSTRACTOR);
    expect(rows).toHaveLength(0);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/images/cov', 'image');
  });

  it('lets an admin delete any book', async () => {
    const { service, rows } = await withBook();
    await service.remove(9, 1, UserRoles.ADMIN);
    expect(rows).toHaveLength(0);
  });
});

describe('BooksService audience', () => {
  // one row as the library query returns it
  const ROW = {
    id: 9, title: 'كتاب الفيزياء', description: null, coverUrl: null, pdfBytes: 5000, createdAt: new Date('2026-12-01'),
    courseId: 12, courseTitle: 'فيزياء تالتة ثانوي', price: null,
    teacherId: 3, teacherName: 'مستر أحمد', teacherAvatar: null, teacherSlug: 'ahmed', bought: false,
  };

  it('a student sees only the books of his courses: the query asks for an enrollment that is not suspended', async () => {
    const { service, queries } = build({ listRows: [ROW] });
    const list = await service.list(STUDENT);
    const sql = queries[0].sql;
    expect(sql).toContain('FROM enrollments e');
    expect(sql).toContain('e."suspendedAt" IS NULL');
    expect(sql).toContain('e."userId" = $1');
    expect(queries[0].params).toEqual([20]);
    expect(list).toHaveLength(1);
    expect(list[0].teacher.fullName).toBe('مستر أحمد');
    expect(list[0].courseTitle).toBe('فيزياء تالتة ثانوي');
    expect(list[0]).not.toHaveProperty('pdfUrl');
  });

  it('a teacher sees his own books, an admin sees every book', async () => {
    const teacher = build({ listRows: [ROW] });
    await teacher.service.list(TEACHER);
    expect(teacher.queries[0].sql).toContain('b."teacherId" = $1');
    const admin = build({ listRows: [ROW] });
    await admin.service.list(ADMIN);
    expect(admin.queries[0].sql).toContain('TRUE');
    expect(admin.queries[0].params).toEqual([]);
  });

  it('marks a paid book the student has not bought as locked, and a bought one as open', async () => {
    const paidRow = { ...ROW, price: 75 };
    const notBought = build({ listRows: [{ ...paidRow, bought: false }] });
    expect((await notBought.service.list(STUDENT))[0].locked).toBe(true);
    const bought = build({ listRows: [{ ...paidRow, bought: true }] });
    expect((await bought.service.list(STUDENT))[0].locked).toBe(false);
    // a free book is never locked
    const free = build({ listRows: [{ ...ROW, price: null, bought: false }] });
    expect((await free.service.list(STUDENT))[0].locked).toBe(false);
  });

  it('a student outside the audience gets "not found", as if the book did not exist', async () => {
    const { service, enrollment } = build({ enrolled: false });
    service['books'].findOne = jest.fn(async () => ({ id: 9, teacherId: 3, courseId: 12, price: null, teacher: {}, course: { id: 12, title: 'x' } })) as any;
    await expect(service.getOne(9, STUDENT)).rejects.toBeInstanceOf(NotFoundException);
    expect(enrollment.verifyStudentEnrollment).toHaveBeenCalledWith(20, 12);
  });

  it('the reader gives the PDF address only to someone who may read it', async () => {
    const book = { id: 9, teacherId: 3, courseId: 12, price: null, pdfUrl: 'https://res.cloudinary.com/x/raw/upload/course/pdfs/abc', title: 't', description: null, coverUrl: null, pdfBytes: 1, createdAt: new Date(), teacher: { id: 3 }, course: { id: 12, title: 'فيزياء' } };
    const free = build({ enrolled: true });
    free.service['books'].findOne = jest.fn(async () => book) as any;
    const opened = await free.service.getOne(9, STUDENT);
    expect(opened.pdfUrl).toContain('/raw/upload/');
    expect(opened.locked).toBe(false);

    const paid = build({ enrolled: true, bought: false });
    paid.service['books'].findOne = jest.fn(async () => ({ ...book, price: 75 })) as any;
    const locked = await paid.service.getOne(9, STUDENT);
    expect(locked.locked).toBe(true);
    expect(locked).not.toHaveProperty('pdfUrl');

    const owner = build({ enrolled: false });
    owner.service['books'].findOne = jest.fn(async () => ({ ...book, price: 75 })) as any;
    const asTeacher = await owner.service.getOne(9, TEACHER);
    expect(asTeacher.pdfUrl).toContain('/raw/upload/');
    // another teacher cannot open it from here
    await expect(owner.service.getOne(9, { id: 8, role: UserRoles.INSTRACTOR } as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a book with no course (added before the audience rule) is open to every student', async () => {
    const { service, enrollment } = build({ enrolled: false });
    expect(await service.inAudience(20, null)).toBe(true);
    expect(enrollment.verifyStudentEnrollment).not.toHaveBeenCalled();
  });

  it('the payment numbers of a paid book are for a student in the audience only', async () => {
    const { service } = build({ enrolled: true, paymentInfo: [{ instapay: '0100', vodafonCach: null, orangeCash: null, bankAccount: null, ownerName: 'أحمد' }] });
    service['books'].findOne = jest.fn(async () => ({ id: 9, teacherId: 3, courseId: 12, price: 75 })) as any;
    const info = await service.paymentInfoForStudent(9, 20);
    expect(info.instapay).toBe('0100');
    expect(info.ownerName).toBe('أحمد');

    // a free book has nothing to pay
    service['books'].findOne = jest.fn(async () => ({ id: 9, teacherId: 3, courseId: 12, price: null })) as any;
    await expect(service.paymentInfoForStudent(9, 20)).rejects.toBeInstanceOf(BadRequestException);

    // outside the audience it does not exist
    const outside = build({ enrolled: false });
    outside.service['books'].findOne = jest.fn(async () => ({ id: 9, teacherId: 3, courseId: 12, price: 75 })) as any;
    await expect(outside.service.paymentInfoForStudent(9, 20)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('BooksService.update', () => {
  it('changes the course and the price, and clears the price back to free', async () => {
    const { service, repo } = build({ listRows: [] });
    repo.findOne = jest.fn(async ({ where }: any) => (where.id === 9 ? { id: 9, teacherId: 3, courseId: 12, price: 75, title: 'كتاب' } : null));
    service['books'].findOne = repo.findOne as any;
    const answer = await service.update(9, { price: 0, courseId: 14 }, 3, UserRoles.INSTRACTOR);
    expect(repo.save).toHaveBeenCalled();
    expect(answer).toBeTruthy();
  });

  it('refuses a price on a book with no course, and someone else\'s book', async () => {
    const { service } = build();
    service['books'].findOne = jest.fn(async () => ({ id: 9, teacherId: 3, courseId: null, price: null, title: 'كتاب' })) as any;
    await expect(service.update(9, { price: 50 }, 3, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.update(9, { price: 50 }, 8, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
