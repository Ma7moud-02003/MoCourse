import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { BookEntity } from './book.entity';
import { BookPurchaseEntity } from './book-purchase.entity';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { PaymentMethoeEnum } from 'src/utils/enums/paymentMethode.enum';
import { ConfirmCheckoutDto } from 'src/Purchase/dtos/confirm.dto';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import { assertImageFile } from 'src/utils/upload-validation';

/**
 * شراء الكتب. A paid book is bought the same way a course is: the student asks, transfers the money to the
 * teacher's number, sends a screenshot, and the teacher accepts it. Nothing moves by itself and no card is
 * charged here.
 *
 * The sale belongs to the book, not to the course: it does not enroll anybody (the student is already in the
 * course, that is how he sees the book). Its money still counts for the teacher and for the platform
 * commission, through `paidAt`.
 */
@Injectable()
export class BookPurchaseService {
  constructor(
    @InjectRepository(BookPurchaseEntity) private readonly purchases: Repository<BookPurchaseEntity>,
    @InjectRepository(BookEntity) private readonly books: Repository<BookEntity>,
    private readonly enrollment: EnrollmentService,
    private readonly cloud: CloudinaryService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Open a request to buy one book. A repeat request follows the one that exists: waiting for the teacher,
   * still to be paid, or rejected and free to try again.
   */
  public async buy(bookId: number, studentId: number) {
    if (!bookId || !studentId) throw new NotFoundException('Book Id Or Student Id Is Not Found');
    const book = await this.books.findOne({ where: { id: bookId }, select: { id: true, courseId: true, price: true, title: true } });
    if (!book) throw new NotFoundException('Book not found');
    // outside the audience the book does not exist for him
    if (!(await this.inAudience(studentId, book.courseId))) throw new NotFoundException('Book not found');
    const price = Number(book.price ?? 0);
    if (!Number.isFinite(price) || price <= 0) throw new BadRequestException('الكتاب ده مجاني، مش محتاج تشتريه');

    const exist = await this.findPurchase(bookId, studentId);
    if (exist) return this.answerForExisting(exist, price);

    // one row, written as one statement: two requests arriving together can only create one
    const inserted: { id: number }[] = await this.purchases.manager.query(
      `INSERT INTO book_purchase (status, amount, "bookId", "userId", "createdAt", "updatedAt")
       VALUES ('PENDING', $1, $2, $3, now(), now())
       ON CONFLICT ("bookId", "userId") DO NOTHING
       RETURNING id`,
      [price, bookId, studentId],
    );
    if (!inserted.length) {
      const winner = await this.findPurchase(bookId, studentId);
      if (winner) return this.answerForExisting(winner, price);
    }
    return { message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد', amount: price };
  }

  /** The student sends the proof of his transfer: how he paid, the transfer number and the screenshot. */
  public async confirm(bookId: number, dto: ConfirmCheckoutDto, studentId: number, file: any) {
    if (!bookId || !dto || !studentId) throw new BadRequestException('some required values are missed');
    const paymentMethode: PaymentMethoeEnum = dto.paymentMethod;
    // reference numbers compare without spaces and case: "123 456", "123456" and "Ref1001"/"ref1001" are the same transfer
    const transaction: string = (dto.transactionId || '').replace(/\s+/g, '').toLowerCase();
    if (!paymentMethode || !transaction) throw new BadRequestException('some require value is missed');

    // the request and its book, as one row (plain SQL, like every other read of this table)
    const rows: any[] = await this.purchases.manager.query(
      `SELECT bp.id, bp.status, bp.amount, bp."userId",
              b.id AS "bookId", b.title AS "bookTitle", b.price AS "bookPrice", b."teacherId"
         FROM book_purchase bp JOIN books b ON b.id = bp."bookId"
        WHERE bp."bookId" = $1 AND bp."userId" = $2 LIMIT 1`,
      [bookId, studentId],
    );
    const purchase = rows[0];
    if (!purchase) throw new NotFoundException('Purchase Not Fond');
    if (purchase.userId !== studentId) throw new UnauthorizedException('You Can Not Access That Purchase');
    if (purchase.status === StatusEnum.PAID || purchase.status === StatusEnum.WAITING_APPROVAL) {
      throw new NotFoundException('Purchase Already Paid');
    }
    // A teacher who has not added any payment number cannot be paid, so the proof is refused up front
    const numbers: { one: number }[] = await this.purchases.manager.query(
      `SELECT 1 AS one FROM payment_info WHERE "instractorId" = $1
         AND (COALESCE(NULLIF("instapay",''), NULL) IS NOT NULL
           OR COALESCE(NULLIF("vodafonCach",''), NULL) IS NOT NULL
           OR COALESCE(NULLIF("orangeCash",''), NULL) IS NOT NULL
           OR COALESCE(NULLIF("bankAccount",''), NULL) IS NOT NULL) LIMIT 1`,
      [purchase.teacherId],
    );
    if (!numbers.length) throw new BadRequestException('المدرّس لسه مضافش بيانات دفع، مش هينفع تبعت إثبات تحويل دلوقتي');

    // one reference number proves one transfer, in the library and in the courses alike
    const refClash: any[] = await this.purchases.manager.query(
      `SELECT 1 FROM purchase WHERE "transactionId" = $1 AND status IN ($2, $3)
       UNION ALL SELECT 1 FROM book_purchase WHERE "transactionId" = $1 AND status IN ($2, $3) AND id <> $4
       LIMIT 1`,
      [transaction, StatusEnum.WAITING_APPROVAL, StatusEnum.PAID, purchase.id],
    );
    if (refClash.length) throw new BadRequestException('رقم العملية ده متسجل قبل كده في طلب تاني');

    // the proof arrives either as a file through the API (small images) or as a public_id from a direct browser upload
    let proofUrl: string;
    let proofPublicId: string;
    let proofHash: string;
    if (file) {
      assertImageFile(file, 'Payment screenshot');
      proofHash = createHash('sha256').update(file.buffer).digest('hex');
      const image = await this.cloud.uploadFile(file, 'course/images', 'image');
      proofUrl = image.secure_url;
      proofPublicId = image.public_id;
    } else if (dto.proofPublicId) {
      const spec = kindSpec('proof');
      const asset = await this.cloud.getAsset(dto.proofPublicId, spec.resourceType);
      const verified = await verifyUploadedAsset('proof', asset, () => this.cloud.destroyAsset(dto.proofPublicId!));
      proofUrl = verified.secureUrl;
      proofPublicId = verified.publicId;
      // hash the same bytes a direct API upload would have hashed, so both paths compare equal
      try {
        proofHash = createHash('sha256').update(await this.downloadBytes(proofUrl)).digest('hex');
      } catch (e) {
        await this.cloud.destroyAsset(proofPublicId);
        throw e;
      }
    } else {
      assertImageFile(file, 'Payment screenshot'); // throws the usual 'required' message
      throw new BadRequestException('Payment screenshot file is required');
    }

    // one screenshot proves one transfer too: a reused picture is refused and its copy deleted
    const proofClash: any[] = await this.purchases.manager.query(
      `SELECT 1 FROM purchase WHERE "proofHash" = $1 AND status IN ($2, $3)
       UNION ALL SELECT 1 FROM book_purchase WHERE "proofHash" = $1 AND status IN ($2, $3) AND id <> $4
       LIMIT 1`,
      [proofHash, StatusEnum.WAITING_APPROVAL, StatusEnum.PAID, purchase.id],
    );
    if (proofClash.length) {
      await this.cloud.destroyAsset(proofPublicId);
      throw new BadRequestException('صورة الإيصال دي اتقدمت قبل كده في طلب تاني');
    }

    // the request keeps the price from when it was opened; a price change since then is marked for the teacher
    const currentPrice = Number(purchase.bookPrice ?? 0);
    const suspicious = currentPrice > 0 && currentPrice !== Number(purchase.amount);
    const suspiciousReason = suspicious ? `مبلغ الطلب (${purchase.amount}) مختلف عن سعر الكتاب الحالي (${currentPrice})` : null;

    let submitted: { id: number }[];
    try {
      submitted = await this.purchases.manager.query(
        `UPDATE book_purchase
            SET status = 'WAITING_APPROVAL', "transactionId" = $2, "paymentMethod" = $3::purchase_paymentmethod_enum,
                thumbnail = $4, "publicId" = $5, "submittedAt" = now(), "proofHash" = $6,
                suspicious = $7, "suspiciousReason" = $8, "updatedAt" = now()
          WHERE id = $1 AND status IN ('PENDING', 'FAILED')
          RETURNING id`,
        [purchase.id, transaction, paymentMethode, proofUrl, proofPublicId, proofHash, suspicious, suspiciousReason],
      );
    } catch (e) {
      // nothing was saved, so the file just uploaded is not referenced by any row
      await this.cloud.destroyAsset(proofPublicId);
      throw e;
    }
    if (!submitted.length) {
      // this request lost the race: delete ONLY the file it just uploaded
      await this.cloud.destroyAsset(proofPublicId);
      throw new BadRequestException('This purchase was already submitted');
    }

    // the proof is saved: a notification problem must not turn a saved submission into an error
    try {
      await this.notifications.creatNotification(
        purchase.bookId,
        purchase.teacherId,
        'طلب شراء كتاب',
        `طالب طلب يشتري كتاب «${purchase.bookTitle}» — افتح "كتبي" تراجع الطلب`,
        NotificationType.BOOK,
      );
    } catch (e) {
      console.error('notification failed after book payment proof submit', e);
    }
    return { message: 'تم إرسال إثبات الدفع، وهيوصل للمدرّس' };
  }

  /** Where the student's request for this book stands: NONE when he never asked, or the status of his request. */
  public async status(bookId: number, studentId: number) {
    const book = await this.books.findOne({ where: { id: bookId }, select: { id: true, courseId: true, price: true } });
    if (!book) throw new NotFoundException('Book not found');
    if (!(await this.inAudience(studentId, book.courseId))) throw new NotFoundException('Book not found');
    const purchase = await this.findPurchase(bookId, studentId);
    const paid = await this.purchases.manager.query(
      `SELECT 1 FROM book_purchase WHERE "bookId" = $1 AND "userId" = $2 AND status = 'PAID' LIMIT 1`,
      [bookId, studentId],
    );
    if (!purchase) {
      return { bookId, status: paid.length ? StatusEnum.PAID : 'NONE', price: book.price ?? null };
    }
    return {
      bookId,
      purchaseId: purchase.id,
      status: purchase.status,
      amount: purchase.amount,
      price: book.price ?? null,
      // rejected: he can send a new request, which reopens this one, and sees why it was refused
      canRetry: purchase.status === StatusEnum.FAILED,
      rejectionReason: purchase.status === StatusEnum.FAILED ? (purchase.rejectionReason ?? null) : null,
    };
  }

  /**
   * The book sales waiting for this teacher's answer (or, with a status, his sales in that state).
   *
   * Plain SQL on purpose: it is one read with two joins, and it keeps the enum column out of the ORM's
   * hands entirely (that column reuses the course-transfer enum type).
   */
  public async listForTeacher(teacherId: number, status?: StatusEnum) {
    const wanted = status && Object.values(StatusEnum).includes(status) ? status : StatusEnum.WAITING_APPROVAL;
    const rows: any[] = await this.purchases.manager.query(
      `SELECT bp.id, bp.status, bp.amount, bp."paymentMethod", bp."transactionId", bp.thumbnail,
              bp."submittedAt", bp.suspicious, bp."suspiciousReason", bp."rejectionReason",
              b.id AS "bookId", b.title AS "bookTitle",
              u.id AS "userId", u."fullName" AS "userName", u.email AS "userEmail"
         FROM book_purchase bp
         JOIN books b ON b.id = bp."bookId"
         LEFT JOIN users u ON u.id = bp."userId"
        WHERE b."teacherId" = $1 AND bp.status = $2
        ORDER BY bp.id DESC`,
      [teacherId, wanted],
    );
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      amount: row.amount,
      paymentMethod: row.paymentMethod,
      transactionId: row.transactionId,
      thumbnail: row.thumbnail,
      submittedAt: row.submittedAt,
      suspicious: row.suspicious === true,
      suspiciousReason: row.suspiciousReason,
      rejectionReason: row.rejectionReason,
      // a student who deleted his account keeps his payment row: show it as such instead of a blank name
      user: row.userId != null
        ? { id: row.userId, fullName: row.userName, email: row.userEmail }
        : { id: null, fullName: 'حساب محذوف', email: '' },
      book: { id: row.bookId, title: row.bookTitle },
    }));
  }

  /**
   * The teacher accepts or refuses one book sale. An accepted sale can be taken back (a refund outside the
   * site), and that has to say why: the student reads the reason.
   */
  public async decide(purchaseId: number, status: StatusEnum, teacherId: number, reviewerId?: number, reason?: string) {
    if (!status || !purchaseId || !teacherId) throw new BadRequestException('Status or id have not sended');
    if (status !== StatusEnum.PAID && status !== StatusEnum.FAILED) {
      throw new BadRequestException('Status must be PAID or FAILED');
    }
    const info = await this.purchases.manager.transaction(async (manager) => {
      // lock the row so two simultaneous decisions run one after the other
      const lockedRows: any[] = await manager.query(
        'SELECT id, status FROM book_purchase WHERE id = $1 FOR UPDATE',
        [purchaseId],
      );
      if (!lockedRows.length) throw new NotFoundException('Not Found');
      const locked = lockedRows[0];
      const rows: any[] = await manager.query(
        `SELECT bp.id, bp."userId" AS "studentId", b.id AS "bookId", b.title AS "bookTitle", b."teacherId"
           FROM book_purchase bp JOIN books b ON b.id = bp."bookId"
          WHERE bp.id = $1`,
        [purchaseId],
      );
      if (!rows.length) throw new NotFoundException('Not Found');
      const purchase = rows[0];
      if (purchase.teacherId !== teacherId) throw new UnauthorizedException('You Can Not Access That');
      const cancelling = locked.status === StatusEnum.PAID;
      if (cancelling) {
        if (status !== StatusEnum.FAILED) throw new BadRequestException('الطلب ده مقبول خلاص، بيتلغي بس');
      } else if (locked.status !== StatusEnum.WAITING_APPROVAL) {
        throw new BadRequestException('Only purchases waiting for approval can be updated');
      }
      const reasonText = String(reason ?? '').trim().slice(0, 500);
      // a cancellation must say why: the student reads it and can ask again
      if (cancelling && !reasonText) throw new BadRequestException('اكتب سبب إلغاء الشراء، الطالب هيشوفه');
      // a student who deleted his account keeps his payment row, but nobody can decide on it any more
      if (purchase.studentId == null) throw new BadRequestException('الطالب حذف حسابه، الطلب ده مقفول ومش هينفع يتعدل');
      await manager.query(
        `UPDATE book_purchase
            SET status = $2::purchase_status_enum, "reviewedById" = $3, "rejectionReason" = $4,
                "paidAt" = $5, "updatedAt" = now()
          WHERE id = $1`,
        [purchaseId, status, reviewerId ?? teacherId, status === StatusEnum.FAILED ? (reasonText || null) : null,
         status === StatusEnum.PAID ? new Date() : null],
      );
      return {
        bookId: purchase.bookId,
        bookTitle: purchase.bookTitle,
        studentId: purchase.studentId,
        reason: reasonText || null,
        cancelling,
      };
    });

    // notifications run after the commit; a notification problem must not undo the decision
    const paid = status === StatusEnum.PAID;
    try {
      await this.notifications.creatNotification(
        info.bookId,
        info.studentId,
        'تحديث جديد',
        paid
          ? `تم قبول شراء كتاب «${info.bookTitle}» — يمكنك فتحه من المكتبة`
          : info.cancelling
            ? `تم إلغاء شراء كتاب «${info.bookTitle}» — السبب: ${info.reason}`
            : `تم رفض شراء كتاب «${info.bookTitle}»${info.reason ? ` — السبب: ${info.reason}` : ''}`,
        NotificationType.BOOK,
      );
    } catch (e) {
      console.error('notification failed after book purchase update', e);
    }
    if (paid) return { message: 'تم قبول الشراء' };
    return info.cancelling ? { message: 'تم إلغاء الشراء' } : { message: 'تم رفض الشراء' };
  }

  // ---------------------------------------------------------------- inside

  /**
   * true when this student may see that book at all: the roster of its course, and a suspended student
   * is out. A book with no course is one added before the audience rule, and stays open to every student.
   */
  private async inAudience(studentId: number, courseId: number | null): Promise<boolean> {
    if (!studentId) return false;
    if (courseId == null) return true;
    return this.enrollment.verifyStudentEnrollment(studentId, courseId);
  }

  /** The student's request for this book, read as one row (plain SQL: the status column is an enum type). */
  private async findPurchase(bookId: number, studentId: number) {
    const rows: any[] = await this.purchases.manager.query(
      `SELECT id, status, amount, "rejectionReason"
         FROM book_purchase WHERE "bookId" = $1 AND "userId" = $2 LIMIT 1`,
      [bookId, studentId],
    );
    const row = rows[0];
    return row ? { id: row.id, status: row.status, amount: row.amount, rejectionReason: row.rejectionReason } : null;
  }

  /** The answer for a student who already has a request for this book (no second request is created). */
  private async answerForExisting(exist: { id: number; status: StatusEnum }, price: number) {
    switch (exist.status) {
      case StatusEnum.PAID:
        throw new BadRequestException('إنت شريت الكتاب ده بالفعل');
      case StatusEnum.WAITING_APPROVAL:
        return { message: 'طلبك قيد المراجعة من المدرس' };
      case StatusEnum.FAILED:
        // a rejected request can be retried: the same request goes back to PENDING (only if it is still rejected)
        await this.purchases.update({ id: exist.id, status: StatusEnum.FAILED }, { status: StatusEnum.PENDING });
        return { message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد', amount: price };
      default:
        return { message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد', amount: price };
    }
  }

  /** Reads back a just-uploaded proof so its hash matches what a direct API upload would have produced. */
  private async downloadBytes(url: string): Promise<Buffer> {
    const res = await fetch(url);
    if (!res.ok) throw new BadRequestException('Could not read back the uploaded payment screenshot');
    return Buffer.from(await res.arrayBuffer());
  }
}
