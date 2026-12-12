import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BookEntity } from './book.entity';
import { CreateBookDto, UpdateBookDto } from './dtos/book.dto';
import { CloudinaryService, isAuthenticatedAssetUrl } from 'src/common/cloudinary/cloudinary.service';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { PayloadType } from 'src/utils/types/paylod.type';

// the teacher's name and photo next to a book (never his email or anything private)
const TEACHER_FIELDS = { id: true, fullName: true, avatar: true, slug: true } as const;

/**
 * How long the signed address of a book's PDF lives: ten minutes, made again on every request.
 * Long enough to open the book and page through it, short enough that a copied link is dead soon after.
 */
export const BOOK_PDF_URL_TTL_SECONDS = 600;

/** One row of the library, as the list and the reader see it. */
type LibraryRow = {
  id: number;
  title: string;
  description: string | null;
  coverUrl: string | null;
  pdfUrl: string;
  pdfBytes: number;
  createdAt: Date;
  courseId: number | null;
  courseTitle: string | null;
  price: number | null;
  teacherId: number;
  teacherName: string;
  teacherAvatar: string | null;
  teacherSlug: string | null;
};

/**
 * مكتبة الكتب. A teacher uploads a PDF (and optionally a cover) and picks the course it belongs to.
 * Only the students of that course see the book: a student with a purchase in the course (a section
 * purchase counts, it writes an enrollment too), never one the teacher suspended.
 *
 * A free book opens for anyone in the audience. A priced book is locked until its own purchase is accepted
 * (see BookPurchaseService); a student outside the audience does not see it at all.
 */
@Injectable()
export class BooksService {
  constructor(
    @InjectRepository(BookEntity) private readonly books: Repository<BookEntity>,
    @InjectRepository(CourseEntity) private readonly courses: Repository<CourseEntity>,
    private readonly enrollment: EnrollmentService,
    @Optional() private readonly cloud?: CloudinaryService,
  ) {}

  /** Put a book in the library. The files are checked at Cloudinary first; a failed check deletes the upload. */
  public async create(teacherId: number, dto: CreateBookDto) {
    if (!this.cloud) throw new BadRequestException('Uploads are not available right now');
    const title = dto.title.trim();
    if (title.length < 3) throw new BadRequestException('Book title must be at least 3 characters');
    const pdfPublicId = dto.pdfPublicId.trim();
    const coverPublicId = dto.coverPublicId?.trim() || null;
    // the book belongs to one of his own courses: that course's students are its audience
    const courseId = await this.assertOwnCourse(dto.courseId, teacherId);
    const price = this.cleanPrice(dto.price);

    // a public_id is only a claim: a file already used by a lesson, a course or another book is not his to take
    await this.assertFileIsFree(pdfPublicId, coverPublicId);

    const pdfSpec = kindSpec('book-pdf');
    const pdfAsset = await this.cloud.getAsset(pdfPublicId, pdfSpec.resourceType, 'authenticated');
    const pdf = await verifyUploadedAsset('book-pdf', pdfAsset, () =>
      this.cloud!.destroyAsset(pdfPublicId, pdfSpec.resourceType, 'authenticated'),
    );

    let cover: { secureUrl: string; publicId: string } | null = null;
    if (coverPublicId) {
      const coverSpec = kindSpec('cover');
      try {
        const coverAsset = await this.cloud.getAsset(coverPublicId, coverSpec.resourceType);
        cover = await verifyUploadedAsset('cover', coverAsset, () => this.cloud!.destroyAsset(coverPublicId, coverSpec.resourceType));
      } catch (e) {
        // the PDF already passed: do not leave it orphaned at Cloudinary because the cover was refused
        await this.cloud.destroyAsset(pdf.publicId, pdfSpec.resourceType, 'authenticated');
        throw e;
      }
    }

    const book = this.books.create({
      teacherId,
      courseId,
      title,
      description: dto.description?.trim() || null,
      coverUrl: cover?.secureUrl ?? null,
      coverPublicId: cover?.publicId ?? null,
      // the unsigned address: it names the file, and only a signed address made per request opens it
      pdfUrl: this.cloud.protectedRawUrl(pdf.publicId),
      pdfPublicId: pdf.publicId,
      pdfBytes: pdf.bytes,
      price,
    });
    try {
      return await this.books.save(book);
    } catch (e) {
      await this.cloud.destroyAsset(pdf.publicId, pdfSpec.resourceType, 'authenticated');
      if (cover) await this.cloud.destroyAsset(cover.publicId, 'image');
      throw e;
    }
  }

  /**
   * The library this person may see, newest first.
   *
   * - a student: the books of the courses he has a purchase in (a suspended student sees none of them),
   *   and the books added before the audience rule, which have no course yet
   * - a teacher: his own books (the library page is the student's; a teacher uses "كتبي")
   * - an admin: everything
   */
  public async list(viewer: PayloadType) {
    const role = String(viewer.role);
    if (role === UserRoles.ADMIN) {
      const rows = await this.libraryRows(`TRUE`, []);
      return rows.map((row) => this.toCard(row, false));
    }
    if (role === UserRoles.INSTRACTOR) {
      const rows = await this.libraryRows(`b."teacherId" = $1`, [viewer.id]);
      return rows.map((row) => this.toCard(row, false));
    }
    // every book of a course he is in, plus the old ones that have no course yet; and whether he already owns it
    const rows = await this.libraryRows(
      `(b."courseId" IS NULL OR EXISTS (
          SELECT 1 FROM enrollments e
           WHERE e."courseId" = b."courseId" AND e."userId" = $1 AND e."suspendedAt" IS NULL
        ))`,
      [viewer.id],
      true,
    );
    return rows.map((row) => this.toCard(row, this.lockedFor(row, row.bought === true)));
  }

  /** The books of one teacher (his own page). Includes the course each one belongs to and its price. */
  public async listMine(teacherId: number) {
    const rows = await this.libraryRows(`b."teacherId" = $1`, [teacherId]);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      coverUrl: row.coverUrl,
      pdfBytes: row.pdfBytes,
      createdAt: row.createdAt,
      courseId: row.courseId,
      courseTitle: row.courseTitle,
      price: row.price,
      // false on a book whose file is still public (added before Dec 12): it cannot be given a price
      fileProtected: isAuthenticatedAssetUrl(row.pdfUrl),
    }));
  }

  /**
   * One book for the reader, with the PDF address when he may read it.
   *
   * A student outside the audience gets the same 404 as a book that does not exist: he is not supposed to
   * know the book is there. A priced book he has not bought comes back locked, without the PDF address.
   */
  public async getOne(id: number, viewer: PayloadType) {
    const book = await this.books.findOne({
      where: { id },
      relations: { teacher: true, course: true },
      select: {
        id: true, title: true, description: true, coverUrl: true, pdfUrl: true, pdfPublicId: true, pdfBytes: true, createdAt: true,
        // teacherId is what tells the owner's book from someone else's: without it every teacher got a 404
        teacherId: true, courseId: true, price: true,
        course: { id: true, title: true },
        teacher: TEACHER_FIELDS,
      },
    });
    if (!book) throw new NotFoundException('Book not found');
    const role = String(viewer.role);
    if (role === UserRoles.ADMIN) return this.toRead(book, false);
    if (role === UserRoles.INSTRACTOR) {
      // a teacher opens his own book; someone else's book is not his to read from here
      if (book.teacherId !== viewer.id) throw new NotFoundException('Book not found');
      return this.toRead(book, false);
    }
    if (!(await this.inAudience(viewer.id, book.courseId))) throw new NotFoundException('Book not found');
    const bought = await this.hasBought(id, viewer.id);
    return this.toRead(book, this.lockedFor({ price: book.price }, bought));
  }

  /**
   * Where to send the money for one book: the payment numbers of the book's teacher.
   * Only a student inside the audience, and only for a book that costs something.
   */
  public async paymentInfoForStudent(bookId: number, studentId: number) {
    const book = await this.books.findOne({ where: { id: bookId }, select: { id: true, courseId: true, price: true, teacherId: true } });
    if (!book) throw new NotFoundException('Book not found');
    if (!(await this.inAudience(studentId, book.courseId))) throw new NotFoundException('Book not found');
    if (!this.isPriced(book.price)) throw new BadRequestException('الكتاب ده مجاني، مش محتاج تحويل');
    const rows: any[] = await this.books.manager.query(
      `SELECT "instapay", "vodafonCach", "orangeCash", "bankAccount", "ownerName"
         FROM payment_info WHERE "instractorId" = $1 LIMIT 1`,
      [book.teacherId],
    );
    if (!rows.length) throw new NotFoundException('The instructor has not added payment information yet');
    const info = rows[0];
    return {
      instapay: info.instapay,
      vodafonCach: info.vodafonCach,
      orangeCash: info.orangeCash,
      bankAccount: info.bankAccount,
      ownerName: info.ownerName,
    };
  }

  /**
   * Change a book: its course, its price, its title or description.
   * Only its own teacher (or an admin). The PDF and the cover are not replaced here.
   */
  public async update(id: number, dto: UpdateBookDto, userId: number, role: UserRoles | undefined) {
    const book = await this.books.findOne({ where: { id } });
    if (!book) throw new NotFoundException('Book not found');
    if (role !== UserRoles.ADMIN && book.teacherId !== userId) throw new ForbiddenException('This book is not yours');
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (title.length < 3) throw new BadRequestException('Book title must be at least 3 characters');
      book.title = title;
    }
    if (dto.description !== undefined) book.description = dto.description.trim() || null;
    if (dto.courseId !== undefined) book.courseId = await this.assertOwnCourse(dto.courseId, book.teacherId);
    if (dto.price !== undefined) book.price = this.cleanPrice(dto.price ?? undefined);
    // a price needs an audience: a book with no course cannot charge anybody
    if (this.isPriced(book.price) && book.courseId == null) {
      throw new BadRequestException('اختار كورس للكتاب الأول، عشان السعر يخص طلبة الكورس ده');
    }
    // a price needs a file nobody can open for free: a book uploaded before Dec 12 keeps a public address
    // that works for anyone holding it, and re-signing it is impossible, so it is refused here rather than
    // sold while the old address still opens it
    if (this.isPriced(book.price) && !isAuthenticatedAssetUrl(book.pdfUrl)) {
      throw new BadRequestException(
        'ملف الكتاب ده اتضاف قبل ما نحمي الملفات، ولينكه لسه مفتوح لأي حد. ارفع الكتاب تاني بملف جديد، وبعدها تقدر تحطله سعر.',
      );
    }
    await this.books.save(book);
    return this.listMine(book.teacherId).then((list) => list.find((b) => b.id === id) ?? { id });
  }

  /** The teacher who added it (or an admin) takes it out of the library; its files go from Cloudinary too. */
  public async remove(id: number, userId: number, role: UserRoles | undefined) {
    const book = await this.books.findOne({ where: { id } });
    if (!book) throw new NotFoundException('Book not found');
    if (role !== UserRoles.ADMIN && book.teacherId !== userId) {
      throw new ForbiddenException('This book is not yours');
    }
    await this.books.delete({ id });
    // best effort, after the row is gone: a provider problem is logged and never turns this into an error
    if (this.cloud) {
      await this.cloud.destroyAsset(book.pdfPublicId, 'raw', isAuthenticatedAssetUrl(book.pdfUrl) ? 'authenticated' : undefined);
      if (book.coverPublicId) await this.cloud.destroyAsset(book.coverPublicId, 'image');
    }
    return { deleted: true };
  }

  /** true when this student is in the audience of that course (a book with no course is open to everyone). */
  public async inAudience(studentId: number, courseId: number | null): Promise<boolean> {
    if (!studentId) return false;
    // books added before the audience rule have no course: they stay open to every logged-in student
    if (courseId == null) return true;
    return this.enrollment.verifyStudentEnrollment(studentId, courseId);
  }

  /** true when the book costs something. An empty or zero price is a free book. */
  public isPriced(price: number | null | undefined): boolean {
    const value = Number(price ?? 0);
    return Number.isFinite(value) && value > 0;
  }

  // ---------------------------------------------------------------- inside

  /** One query for the library: the book, its teacher, its course, and (for a student) whether he bought it. */
  private async libraryRows(where: string, params: (string | number)[], withBought = false): Promise<(LibraryRow & { bought?: boolean })[]> {
    const bought = withBought
      ? `EXISTS (SELECT 1 FROM book_purchase bp WHERE bp."bookId" = b.id AND bp."userId" = $1 AND bp.status = 'PAID') AS "bought"`
      : `FALSE AS "bought"`;
    return this.books.manager.query(
      `SELECT b.id, b.title, b.description, b."coverUrl", b."pdfUrl", b."pdfBytes", b."createdAt",
              b."courseId", c.title AS "courseTitle", b.price,
              t.id AS "teacherId", t."fullName" AS "teacherName", t.avatar AS "teacherAvatar", t.slug AS "teacherSlug",
              ${bought}
         FROM books b
         LEFT JOIN courses c ON c.id = b."courseId"
         JOIN users t ON t.id = b."teacherId"
        WHERE ${where}
        ORDER BY b."createdAt" DESC, b.id DESC`,
      params,
    );
  }

  /** the card the library shows: no PDF address, only what the list needs */
  private toCard(row: LibraryRow, locked: boolean) {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      coverUrl: row.coverUrl,
      pdfBytes: row.pdfBytes,
      createdAt: row.createdAt,
      courseId: row.courseId,
      courseTitle: row.courseTitle,
      price: row.price,
      locked,
      teacher: {
        id: row.teacherId,
        fullName: row.teacherName,
        avatar: row.teacherAvatar,
        slug: row.teacherSlug,
      },
    };
  }

  /** one book for the reader: the PDF address only when he may read it */
  private toRead(book: BookEntity & { teacher?: any; course?: { id: number; title: string } | null }, locked: boolean) {
    const base = {
      id: book.id,
      title: book.title,
      description: book.description,
      coverUrl: book.coverUrl,
      pdfBytes: book.pdfBytes,
      createdAt: book.createdAt,
      courseId: book.courseId,
      courseTitle: book.course?.title ?? null,
      price: book.price,
      locked,
      teacher: book.teacher,
    };
    // a locked book never carries the address of its file; an open one gets a freshly signed address that expires
    return locked ? base : { ...base, pdfUrl: this.cloud?.pdfDeliveryUrl(book.pdfUrl, book.pdfPublicId, BOOK_PDF_URL_TTL_SECONDS) };
  }

  /** a priced book that this student has not bought is locked */
  private lockedFor(book: { price: number | null | undefined }, bought: boolean): boolean {
    return this.isPriced(book.price) && !bought;
  }

  private async hasBought(bookId: number, studentId: number): Promise<boolean> {
    const row: any[] = await this.books.manager.query(
      `SELECT 1 FROM book_purchase WHERE "bookId" = $1 AND "userId" = $2 AND status = 'PAID' LIMIT 1`,
      [bookId, studentId],
    );
    return row.length > 0;
  }

  /** the course must exist and be his: a book cannot be hung on another teacher's course */
  private async assertOwnCourse(courseId: number, teacherId: number): Promise<number> {
    if (!courseId) throw new BadRequestException('اختار الكورس اللي الكتاب بتاعه');
    const course = await this.courses.findOne({
      where: { id: courseId },
      relations: { Instractor: true },
      select: { id: true, Instractor: { id: true } },
    });
    if (!course) throw new BadRequestException('الكورس ده مش موجود');
    if (course.Instractor?.id !== teacherId) throw new ForbiddenException('الكورس ده مش كورسك');
    return course.id;
  }

  /** empty, zero or missing = free (null) */
  private cleanPrice(price: number | null | undefined): number | null {
    const value = Number(price ?? 0);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value);
  }

  private async assertFileIsFree(pdfPublicId: string, coverPublicId: string | null) {
    const used = await this.books.manager.query(
      `SELECT 1 FROM "books" WHERE "pdfPublicId" = $1 OR ($2::text IS NOT NULL AND "coverPublicId" = $2)
       UNION ALL SELECT 1 FROM "lessons" WHERE "pdfPublicId" = $1
       UNION ALL SELECT 1 FROM "courses" WHERE $2::text IS NOT NULL AND "publicId" = $2
       LIMIT 1`,
      [pdfPublicId, coverPublicId],
    );
    if (used.length > 0) throw new BadRequestException('This file is already used somewhere else');
  }
}
