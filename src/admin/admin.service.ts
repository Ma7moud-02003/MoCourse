import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';
import { CategoryEntity } from 'src/category/category.entity';
import { ReviewEntity } from 'src/review/review.enity';
import { TeacherAssistantEntity } from 'src/teacher-assistant/teacher-assistant.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { PurchaseService } from 'src/Purchase/purchase.service';
import { BookPurchaseService } from 'src/books/book-purchase.service';
import { CourseService } from 'src/course/course.service';
import { UserService } from 'src/User/user/user.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { pageResult, parsePaging } from 'src/utils/pagination';
import { AdminLogEntity } from './admin-log.entity';
import { CreateTeacherDto } from 'src/User/user/Dtos/create-teacher.dto';

// the text a search box sends, safe to put inside LIKE '%...%'
export function likeTerm(value: unknown): string | null {
  const text = String(value ?? '').trim().slice(0, 100);
  if (!text) return null;
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

// a whole number from a query string, or null
export function intParam(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// YYYY-MM-DD or null (anything else is ignored)
export function dateParam(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) ? text : null;
}

/**
 * Which transfer an id names: "book-12" is a book sale, "12" is a course transfer.
 *
 * The two tables number their rows separately, so the same number exists on both sides. A book row is
 * therefore never addressed by a bare number: an admin accepting row 7 must not accept a different
 * course's row 7. Anything else is a bad request, never a guess.
 */
export function parseTransferRef(value: string | number): { kind: 'course' | 'book'; id: number } {
  const text = String(value ?? '').trim();
  const book = /^book-(\d+)$/.exec(text);
  if (book) return { kind: 'book', id: Number(book[1]) };
  if (!/^\d+$/.test(text)) throw new BadRequestException('Invalid transfer id');
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id < 1) throw new BadRequestException('Invalid transfer id');
  return { kind: 'course', id };
}

/**
 * Every transfer the platform took, as one list: a course sale joins its course and that course's teacher,
 * a book sale joins its book and the book's teacher. The columns line up so one WHERE, one ORDER BY and one
 * total cover both kinds: the admin sees the platform's money as one ledger, not two.
 *
 * A book sale has no course to show; `courseTitle` stays empty for it and `bookTitle` carries its name.
 */
const TRANSFER_ROWS = `
  SELECT 'course'::text AS kind, p.id AS id, p.status::text AS status, p.amount AS amount,
         p."paymentMethod"::text AS "paymentMethod", p."transactionId" AS "transactionId",
         p.thumbnail AS "proofUrl", p."submittedAt" AS "submittedAt",
         p.suspicious AS suspicious, p."suspiciousReason" AS "suspiciousReason", p."rejectionReason" AS "rejectionReason",
         p."reviewedById" AS "reviewedById",
         s.id AS "studentId", s."fullName" AS "studentName", s.email AS "studentEmail",
         c.id AS "courseId", c.title AS "courseTitle", NULL::int AS "bookId", NULL::text AS "bookTitle",
         (CASE WHEN c."discountPrice" IS NOT NULL THEN c."discountPrice" ELSE c.price END) AS "expectedAmount",
         t.id AS "teacherId", t."fullName" AS "teacherName"
    FROM purchase p
    JOIN users s ON s.id = p."userId"
    JOIN courses c ON c.id = p."courseId"
    JOIN users t ON t.id = c."instractorId"
  UNION ALL
  SELECT 'book'::text, bp.id, bp.status::text, bp.amount,
         bp."paymentMethod"::text, bp."transactionId",
         bp.thumbnail, bp."submittedAt",
         bp.suspicious, bp."suspiciousReason", bp."rejectionReason",
         bp."reviewedById",
         s.id, s."fullName", s.email,
         b."courseId", NULL::text, b.id, b.title,
         b.price,
         t.id, t."fullName"
    FROM book_purchase bp
    JOIN books b ON b.id = bp."bookId"
    LEFT JOIN users s ON s.id = bp."userId"
    LEFT JOIN users t ON t.id = b."teacherId"`;

@Injectable()
export class AdminService {
  constructor(
    private db: DataSource,
    @InjectRepository(UserEntity) private userRepo: Repository<UserEntity>,
    @InjectRepository(CourseEntity) private courseRepo: Repository<CourseEntity>,
    @InjectRepository(CategoryEntity) private catRepo: Repository<CategoryEntity>,
    @InjectRepository(ReviewEntity) private reviewRepo: Repository<ReviewEntity>,
    @InjectRepository(TeacherAssistantEntity) private linkRepo: Repository<TeacherAssistantEntity>,
    @InjectRepository(PurchaseEntity) private purchaseRepo: Repository<PurchaseEntity>,
    @InjectRepository(AdminLogEntity) private logRepo: Repository<AdminLogEntity>,
    private purchases: PurchaseService,
    private courses: CourseService,
    private users: UserService,
    private bookPurchases: BookPurchaseService,
  ) {}

  /** record what the admin did; a logging problem never undoes the action */
  private async log(adminId: number, action: string, targetType: string, targetId: number | null, details?: string) {
    try {
      await this.logRepo.save(this.logRepo.create({ adminId, action, targetType, targetId, details: details ? details.slice(0, 500) : null }));
    } catch (e) {
      console.error('admin log failed', e);
    }
  }

  // ---------------------------------------------------------------- stats
  public async stats() {
    const [row] = await this.db.query(`
      SELECT
        (SELECT count(*) FROM users)::int AS "users",
        (SELECT count(*) FROM users WHERE role = 'student')::int AS "students",
        (SELECT count(*) FROM users WHERE role = 'Instructor')::int AS "teachers",
        (SELECT count(*) FROM users WHERE suspended)::int AS "suspendedUsers",
        (SELECT count(*) FROM courses)::int AS "courses",
        (SELECT count(*) FROM courses WHERE "isPublished")::int AS "publishedCourses",
        (SELECT count(*) FROM courses WHERE "adminHiddenReason" IS NOT NULL)::int AS "hiddenByAdmin",
        (SELECT count(*) FROM enrollments)::int AS "enrollments",
        -- every transfer the platform took, course or book, so the dashboard shows the whole picture
        ((SELECT count(*) FROM purchase WHERE status = 'WAITING_APPROVAL')
          + (SELECT count(*) FROM book_purchase WHERE status = 'WAITING_APPROVAL'))::int AS "pendingTransfers",
        ((SELECT count(*) FROM purchase WHERE status = 'WAITING_APPROVAL' AND suspicious)
          + (SELECT count(*) FROM book_purchase WHERE status = 'WAITING_APPROVAL' AND suspicious))::int AS "suspiciousPending",
        ((SELECT count(*) FROM purchase WHERE "submittedAt" IS NOT NULL
            AND ("submittedAt" AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date)
          + (SELECT count(*) FROM book_purchase WHERE "submittedAt" IS NOT NULL
            AND ("submittedAt" AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date))::int AS "todayTransfers",
        ((SELECT COALESCE(sum(amount), 0) FROM purchase WHERE "submittedAt" IS NOT NULL
            AND ("submittedAt" AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date)
          + (SELECT COALESCE(sum(amount), 0) FROM book_purchase WHERE "submittedAt" IS NOT NULL
            AND ("submittedAt" AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date))::float AS "todayAmount",
        ((SELECT COALESCE(sum(amount), 0) FROM purchase WHERE status = 'PAID')
          + (SELECT COALESCE(sum(amount), 0) FROM book_purchase WHERE status = 'PAID'))::float AS "paidTotal"
    `);
    return row;
  }

  // ---------------------------------------------------------------- transfers
  /** Every transfer from every teacher, course sales and book sales in one list. */
  public async listTransfers(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit);
    const where: string[] = [];
    const args: any[] = [];
    const add = (sql: string, value: any) => { args.push(value); where.push(sql.replace('?', `$${args.length}`)); };

    if (q.status) {
      if (!Object.values(StatusEnum).includes(q.status as StatusEnum)) throw new BadRequestException('Invalid status');
      add('u.status = ?', q.status);
    } else {
      // requests where the student never sent a proof are not transfers yet
      where.push(`u.status <> 'PENDING'`);
    }
    const teacher = intParam(q.teacherId); if (teacher) add('u."teacherId" = ?', teacher);
    // a course: its own transfers, plus the books sold to its students
    const course = intParam(q.courseId); if (course) add('u."courseId" = ?', course);
    if (q.suspicious === 'true') where.push('u.suspicious = true');
    const from = dateParam(q.from); if (from) add(`(u."submittedAt" AT TIME ZONE 'Africa/Cairo')::date >= ?::date`, from);
    const to = dateParam(q.to); if (to) add(`(u."submittedAt" AT TIME ZONE 'Africa/Cairo')::date <= ?::date`, to);
    const term = likeTerm(q.search);
    if (term) {
      args.push(term);
      const n = `$${args.length}`;
      where.push(`(u."studentName" ILIKE ${n} OR u."studentEmail" ILIKE ${n} OR u."transactionId" ILIKE ${n}
        OR u."courseTitle" ILIKE ${n} OR u."bookTitle" ILIKE ${n})`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const from_ = `FROM (${TRANSFER_ROWS}) u`;

    const [{ count, sum }] = await this.db.query(`SELECT count(*)::int AS count, COALESCE(sum(u.amount), 0)::float AS sum ${from_} ${clause}`, args);
    const rows = await this.db.query(
      `SELECT u.*, rv."fullName" AS "reviewedByName"
       ${from_} LEFT JOIN users rv ON rv.id = u."reviewedById"
       ${clause}
       ORDER BY u."submittedAt" DESC NULLS LAST, u.kind ASC, u.id DESC
       LIMIT ${paging.limit} OFFSET ${paging.skip}`, args);
    const items = rows.map((r: any) => {
      const isBook = r.kind === 'book';
      const expected = r.expectedAmount != null ? Number(r.expectedAmount) : null;
      return {
        // a book sale carries "book-" in front of its number: the two tables number their rows separately
        id: isBook ? `book-${r.id}` : Number(r.id),
        kind: isBook ? 'book' : 'course',
        status: r.status, amount: Number(r.amount), expectedAmount: expected,
        amountMismatch: expected != null && Number(r.amount) !== expected,
        paymentMethod: r.paymentMethod, transactionId: r.transactionId, proofUrl: r.proofUrl, submittedAt: r.submittedAt,
        suspicious: r.suspicious === true, suspiciousReason: r.suspiciousReason, rejectionReason: r.rejectionReason,
        reviewedById: r.reviewedById, reviewedByName: r.reviewedByName,
        // a student who deleted his account keeps his payment row: show it as such instead of a blank name
        student: r.studentId != null
          ? { id: r.studentId, name: r.studentName, email: r.studentEmail }
          : { id: null, name: 'حساب محذوف', email: '' },
        // older admin pages read course.title only, so a book row still fills it with the book's name
        course: isBook ? { id: null, title: r.bookTitle } : { id: r.courseId, title: r.courseTitle },
        book: isBook ? { id: r.bookId, title: r.bookTitle } : null,
        teacher: { id: r.teacherId, name: r.teacherName },
      };
    });
    return { ...pageResult(items, count, paging.page, paging.limit), totalAmount: Number(sum) };
  }

  /**
   * The admin accepts or rejects a transfer; it runs the same checks and transaction as a teacher's decision.
   * A book sale is decided by the same code the teacher's own book-sales page uses, with the book's teacher.
   */
  public async decideTransfer(transferId: string | number, status: StatusEnum, adminId: number, reason?: string) {
    if (status !== StatusEnum.PAID && status !== StatusEnum.FAILED) throw new BadRequestException('Status must be PAID or FAILED');
    const ref = parseTransferRef(transferId);
    if (ref.kind === 'book') {
      const rows: any[] = await this.db.query(
        `SELECT b."teacherId" FROM book_purchase bp JOIN books b ON b.id = bp."bookId" WHERE bp.id = $1`,
        [ref.id],
      );
      if (!rows.length) throw new NotFoundException('Transfer not found');
      const teacherId = Number(rows[0].teacherId);
      const result = await this.bookPurchases.decide(ref.id, status, teacherId, adminId, reason);
      await this.log(adminId, status === StatusEnum.PAID ? 'book-transfer.accept' : 'book-transfer.reject', 'book_purchase', ref.id, `book sale, teacher ${teacherId}`);
      return result;
    }
    const purchase = await this.purchaseRepo.findOne({
      where: { id: ref.id }, relations: { course: { Instractor: true } },
      select: { id: true, course: { id: true, Instractor: { id: true } } },
    });
    if (!purchase) throw new NotFoundException('Transfer not found');
    const result = await this.purchases.updatPurchaseStatus(ref.id, status, purchase.course.Instractor.id, adminId, reason);
    await this.log(adminId, status === StatusEnum.PAID ? 'transfer.accept' : 'transfer.reject', 'purchase', ref.id, `course ${purchase.course.id}`);
    return result;
  }

  // ---------------------------------------------------------------- users
  public async listUsers(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit);
    const where: string[] = [];
    const args: any[] = [];
    if (q.role) {
      if (!Object.values(UserRoles).includes(q.role as UserRoles)) throw new BadRequestException('Invalid role');
      args.push(q.role); where.push(`u.role = $${args.length}`);
    }
    if (q.suspended === 'true') where.push('u.suspended = true');
    const term = likeTerm(q.search);
    if (term) { args.push(term); where.push(`(u."fullName" ILIKE $${args.length} OR u.email ILIKE $${args.length})`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count FROM users u ${clause}`, args);
    const items = await this.db.query(
      `SELECT u.id, u."fullName", u.email, u.role, u.avatar, u."isVerified", u.suspended, u."createdAt",
              (SELECT count(*) FROM enrollments e WHERE e."userId" = u.id)::int AS "enrollments",
              (SELECT count(*) FROM courses c WHERE c."instractorId" = u.id)::int AS "courses"
       FROM users u ${clause} ORDER BY u.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`, args);
    return pageResult(items, count, paging.page, paging.limit);
  }

  public async setRole(userId: number, role: UserRoles, adminId: number) {
    if (role === UserRoles.ASSISTANT) throw new BadRequestException('An assistant is a student linked to a teacher, not a separate role');
    if (userId === adminId) throw new ConflictException('You cannot change your own role');
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === role) return { message: 'Role is already ' + role };
    if (user.role === UserRoles.INSTRACTOR && role !== UserRoles.INSTRACTOR) {
      const owned = await this.courseRepo.count({ where: { Instractor: { id: userId } } });
      if (owned > 0) throw new ConflictException('This teacher still has courses, so his role cannot change');
    }
    const from = user.role;
    await this.userRepo.update(userId, { role });
    await this.log(adminId, 'user.role', 'user', userId, `${from} -> ${role}`);
    return { message: 'Role updated (it applies at his next login)' };
  }

  /**
   * Suspend / unsuspend an account. A suspended teacher's published courses are hidden
   * (students who already enrolled keep access, like any hidden course); unsuspending shows
   * back only the courses that the suspension hid.
   */
  public async setSuspended(userId: number, suspended: boolean, adminId: number) {
    if (userId === adminId) throw new ConflictException('You cannot suspend your own account');
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === UserRoles.ADMIN) throw new ConflictException('An admin account cannot be suspended here');
    let affected = 0;
    await this.userRepo.manager.transaction(async (m) => {
      await m.update(UserEntity, userId, { suspended });
      if (user.role === UserRoles.INSTRACTOR) {
        if (suspended) {
          const r = await m.createQueryBuilder().update(CourseEntity)
            .set({ isPublished: false, adminHiddenReason: 'teacher_suspended' })
            .where(`"instractorId" = :userId AND "isPublished" = true`, { userId }).execute();
          affected = r.affected ?? 0;
        } else {
          const r = await m.createQueryBuilder().update(CourseEntity)
            .set({ isPublished: true, adminHiddenReason: null })
            .where(`"instractorId" = :userId AND "adminHiddenReason" = 'teacher_suspended'`, { userId }).execute();
          affected = r.affected ?? 0;
        }
      }
    });
    await this.log(adminId, suspended ? 'user.suspend' : 'user.unsuspend', 'user', userId, affected ? `${affected} course(s) ${suspended ? 'hidden' : 'shown again'}` : undefined);
    return { message: suspended ? 'Account suspended' : 'Account active again', coursesChanged: affected };
  }

  public async deleteUser(userId: number, adminId: number) {
    if (userId === adminId) throw new ConflictException('You cannot delete your own account here');
    const user = await this.userRepo.findOne({ where: { id: userId }, select: { id: true, role: true, email: true } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === UserRoles.ADMIN) throw new ConflictException('An admin account cannot be deleted here');
    const result = await this.users.deleteUser(userId);
    await this.log(adminId, 'user.delete', 'user', userId, user.email ?? undefined);
    return result;
  }

  // ---------------------------------------------------------------- teachers
  public async listTeachers(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit);
    const args: any[] = [];
    let extra = '';
    const term = likeTerm(q.search);
    if (term) { args.push(term); extra = `AND (u."fullName" ILIKE $1 OR u.email ILIKE $1)`; }
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count FROM users u WHERE u.role = 'Instructor' ${extra}`, args);
    const items = await this.db.query(
      `SELECT u.id, u."fullName", u.email, u.avatar, u.suspended, u.verified, u."createdAt",
         (SELECT count(*) FROM courses c WHERE c."instractorId" = u.id)::int AS "courses",
         (SELECT count(*) FROM courses c WHERE c."instractorId" = u.id AND c."isPublished")::int AS "publishedCourses",
         (SELECT count(DISTINCT e."userId") FROM enrollments e JOIN courses c ON c.id = e."courseId" WHERE c."instractorId" = u.id)::int AS "students",
         ((SELECT COALESCE(sum(p.amount), 0) FROM purchase p JOIN courses c ON c.id = p."courseId" WHERE c."instractorId" = u.id AND p.status = 'PAID')
          + (SELECT COALESCE(sum(bp.amount), 0) FROM book_purchase bp JOIN books b ON b.id = bp."bookId" WHERE b."teacherId" = u.id AND bp.status = 'PAID'))::float AS "earnings",
         ((SELECT count(*) FROM purchase p JOIN courses c ON c.id = p."courseId" WHERE c."instractorId" = u.id AND p.status = 'WAITING_APPROVAL')
          + (SELECT count(*) FROM book_purchase bp JOIN books b ON b.id = bp."bookId" WHERE b."teacherId" = u.id AND bp.status = 'WAITING_APPROVAL'))::int AS "pendingTransfers",
         (SELECT count(*) FROM teacher_assistants a WHERE a."teacherId" = u.id)::int AS "assistants"
       FROM users u WHERE u.role = 'Instructor' ${extra}
       ORDER BY u.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`, args);
    return pageResult(items, count, paging.page, paging.limit);
  }

  /**
   * The "موثّق" mark: it says the platform checked this teacher, so only an admin grants it.
   * Nothing else changes; it shows on his public page and on the teachers list.
   */
  public async setTeacherVerified(userId: number, verified: boolean, adminId: number) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role !== UserRoles.INSTRACTOR) throw new BadRequestException('Only a teacher can be verified');
    await this.userRepo.update(userId, { verified });
    await this.log(adminId, verified ? 'teacher.verify' : 'teacher.unverify', 'user', userId);
    return { message: verified ? 'Teacher verified' : 'Verification removed', verified };
  }

  // ---------------------------------------------------------------- courses
  public async listCourses(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit);
    const where: string[] = [];
    const args: any[] = [];
    const teacher = intParam(q.teacherId);
    if (teacher) { args.push(teacher); where.push(`c."instractorId" = $${args.length}`); }
    if (q.status === 'published') where.push(`c."isPublished" = true`);
    else if (q.status === 'draft') where.push(`c."isPublished" = false AND c."adminHiddenReason" IS NULL`);
    else if (q.status === 'hidden') where.push(`c."adminHiddenReason" IS NOT NULL`);
    else if (q.status) throw new BadRequestException('status must be published, draft or hidden');
    const term = likeTerm(q.search);
    if (term) { args.push(term); where.push(`(c.title ILIKE $${args.length} OR t."fullName" ILIKE $${args.length})`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const from_ = `FROM courses c JOIN users t ON t.id = c."instractorId" LEFT JOIN categorise k ON k.id = c."categoryId"`;
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count ${from_} ${clause}`, args);
    const items = await this.db.query(
      `SELECT c.id, c.title, c.price, c."discountPrice", c.thumbnail, c.level, c."isPublished", c."adminHiddenReason", c."createdAt",
              t.id AS "teacherId", t."fullName" AS "teacherName", t.suspended AS "teacherSuspended", k.name AS "categoryName",
              (SELECT count(*) FROM enrollments e WHERE e."courseId" = c.id)::int AS "students"
       ${from_} ${clause} ORDER BY c.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`, args);
    return pageResult(items, count, paging.page, paging.limit);
  }

  public async setCourseHidden(courseId: number, hidden: boolean, adminId: number) {
    const course = await this.courseRepo.findOne({ where: { id: courseId }, relations: { Instractor: true }, select: { id: true, isPublished: true, adminHiddenReason: true, Instractor: { id: true, suspended: true } } });
    if (!course) throw new NotFoundException('Course not found');
    if (hidden) {
      await this.courseRepo.update(courseId, { isPublished: false, adminHiddenReason: 'admin' });
    } else {
      if (course.Instractor.suspended) throw new ConflictException('The teacher is suspended, so his courses stay hidden');
      await this.courseRepo.update(courseId, { isPublished: true, adminHiddenReason: null });
    }
    await this.log(adminId, hidden ? 'course.hide' : 'course.show', 'course', courseId);
    return { message: hidden ? 'Course hidden' : 'Course visible again' };
  }

  public async deleteCourse(courseId: number, adminId: number) {
    const result = await this.courses.deleteCourse(courseId, adminId, UserRoles.ADMIN);
    await this.log(adminId, result.deleted ? 'course.delete' : 'course.hide', 'course', courseId, result.deleted ? undefined : 'has students, hidden instead');
    if (!result.deleted) await this.courseRepo.update(courseId, { adminHiddenReason: 'admin' });
    return result;
  }

  // ---------------------------------------------------------------- categories
  public async listCategories() {
    return this.db.query(
      `SELECT k.id, k.name, k."createdAt", (SELECT count(*) FROM courses c WHERE c."categoryId" = k.id)::int AS "courses"
       FROM categorise k ORDER BY k.id ASC`);
  }

  public async addCategory(name: string, adminId: number) {
    const clean = name.trim();
    if (await this.catRepo.findOne({ where: { name: clean } })) throw new ConflictException('Category already exists');
    const cat = await this.catRepo.save(this.catRepo.create({ name: clean }));
    await this.log(adminId, 'category.add', 'category', cat.id, clean);
    return { message: 'Category added', cat };
  }

  public async renameCategory(id: number, name: string, adminId: number) {
    const clean = name.trim();
    const cat = await this.catRepo.findOne({ where: { id } });
    if (!cat) throw new NotFoundException('Category not found');
    const same = await this.catRepo.findOne({ where: { name: clean } });
    if (same && same.id !== id) throw new ConflictException('Category already exists');
    const old = cat.name;
    cat.name = clean;
    await this.catRepo.save(cat);
    await this.log(adminId, 'category.rename', 'category', id, `${old} -> ${clean}`);
    return { message: 'Category renamed' };
  }

  public async deleteCategory(id: number, adminId: number) {
    const cat = await this.catRepo.findOne({ where: { id } });
    if (!cat) throw new NotFoundException('Category not found');
    const used = await this.courseRepo.count({ where: { category: { id } } });
    if (used > 0) throw new ConflictException('Courses still use this category, so it cannot be deleted');
    await this.catRepo.delete(id);
    await this.log(adminId, 'category.delete', 'category', id, cat.name);
    return { message: 'Category deleted' };
  }

  // ---------------------------------------------------------------- reviews
  public async listReviews(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit);
    const where: string[] = [];
    const args: any[] = [];
    const course = intParam(q.courseId); if (course) { args.push(course); where.push(`r."courseId" = $${args.length}`); }
    const rating = intParam(q.rating); if (rating) { args.push(rating); where.push(`r.rateing = $${args.length}`); }
    const term = likeTerm(q.search);
    if (term) { args.push(term); where.push(`(r.comment ILIKE $${args.length} OR u."fullName" ILIKE $${args.length})`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const from_ = `FROM reviews r LEFT JOIN users u ON u.id = r."userId" LEFT JOIN courses c ON c.id = r."courseId"`;
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count ${from_} ${clause}`, args);
    const items = await this.db.query(
      `SELECT r.id, r.comment, r.rateing AS rating, r."createdAt", u.id AS "studentId", u."fullName" AS "studentName",
              c.id AS "courseId", c.title AS "courseTitle"
       ${from_} ${clause} ORDER BY r.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`, args);
    return pageResult(items, count, paging.page, paging.limit);
  }

  public async deleteReview(id: number, adminId: number) {
    const review = await this.reviewRepo.findOne({ where: { id } });
    if (!review) throw new NotFoundException('Review not found');
    await this.reviewRepo.delete(id);
    await this.log(adminId, 'review.delete', 'review', id, review.comment);
    return { message: 'Review deleted' };
  }

  // ---------------------------------------------------------------- assistants
  public async listAssistants() {
    return this.db.query(
      `SELECT a.id, a."createdAt",
              t.id AS "teacherId", t."fullName" AS "teacherName", t.email AS "teacherEmail",
              s.id AS "assistantId", s."fullName" AS "assistantName", s.email AS "assistantEmail"
       FROM teacher_assistants a JOIN users t ON t.id = a."teacherId" JOIN users s ON s.id = a."assistantId"
       ORDER BY a.id DESC`);
  }

  public async removeAssistant(id: number, adminId: number) {
    const link = await this.linkRepo.findOne({ where: { id }, relations: { teacher: true, assistant: true }, select: { id: true, teacher: { id: true }, assistant: { id: true } } });
    if (!link) throw new NotFoundException('Assistant link not found');
    await this.linkRepo.delete(id);
    await this.log(adminId, 'assistant.remove', 'assistant', id, `teacher ${link.teacher.id}, assistant ${link.assistant.id}`);
    return { message: 'Assistant removed' };
  }

  // ---------------------------------------------------------------- log
  public async listLogs(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit, 20);
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count FROM admin_logs`);
    const items = await this.db.query(
      `SELECT l.id, l.action, l."targetType", l."targetId", l.details, l."createdAt", l."adminId", u."fullName" AS "adminName"
       FROM admin_logs l LEFT JOIN users u ON u.id = l."adminId" ORDER BY l.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`);
    return pageResult(items, count, paging.page, paging.limit);
  }

  // ---------------------------------------------------------------- teachers (admin-created accounts)
  /**
   * A teacher account is opened here, never by public sign-up. The teacher sets his own password through
   * the one-use link the answer carries (a week); until he does, the account cannot be signed into.
   */
  public async createTeacher(dto: CreateTeacherDto, adminId: number) {
    const created = await this.users.createTeacherAccount(dto);
    await this.log(adminId, 'teacher.create', 'user', created.id, `${created.fullName} ${created.phone}`);
    return created;
  }

  /** A fresh setup link for a teacher who never set a password, or whose link expired. */
  public async teacherSetupLink(id: number, adminId: number) {
    const link = await this.users.teacherSetupLink(id);
    await this.log(adminId, 'teacher.setup-link', 'user', id, link.fullName);
    return link;
  }

  // ---------------------------------------------------------------- passwords
  /** A new password for a student who cannot reset one himself. Returned once, never stored in clear. */
  public async resetPassword(id: number, adminId: number) {
    const result = await this.users.resetPasswordByAdmin(id);
    await this.log(adminId, 'user.password-reset', 'user', id);
    return result;
  }

}
