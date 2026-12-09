import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { NotificationsService } from 'src/notifications/notifications.service';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { UserEntity } from 'src/User/user.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { zonedTime } from 'src/commission/commission-period';
import {
  CODE_STATE_LABELS_AR,
  MAX_CODES_PER_REQUEST,
  MAX_FAILED_REDEMPTIONS_PER_HOUR,
  checkRedemption,
  codeState,
  countsAsFailedAttempt,
  isCodeShape,
  newCode,
  normalizeCode,
} from './code-rules';
import { SubscriptionCodeAttemptEntity } from './code-attempt.entity';
import { SubscriptionCodeEntity } from './subscription-code.entity';
import { GenerateCodesDto } from './subscription-code.dto';

/** One code as the teacher sees it in his list. */
export type CodeView = {
  id: number;
  code: string;
  state: 'available' | 'used' | 'revoked' | 'expired';
  stateLabel: string;
  studentEmail: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  usedAt: string | null;
  usedBy: { id: number; fullName: string; email: string } | null;
  createdAt: string;
};

/**
 * Per-student subscription codes, and what happens when a student uses one.
 *
 * The money never moves through the platform, so a code does not charge anybody: it records the
 * course price as a PAID subscription of that teacher, which is exactly what the monthly
 * commission counts. Nothing is taken from a teacher's balance automatically.
 */
@Injectable()
export class SubscriptionCodeService {
  constructor(
    @InjectRepository(SubscriptionCodeEntity) private readonly codes: Repository<SubscriptionCodeEntity>,
    @InjectRepository(SubscriptionCodeAttemptEntity) private readonly attempts: Repository<SubscriptionCodeAttemptEntity>,
    @InjectRepository(CourseEntity) private readonly courses: Repository<CourseEntity>,
    @InjectRepository(EnrollmentEntity) private readonly enrollments: Repository<EnrollmentEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  /** The course, once we know this user may hand out its codes (its teacher, or an admin). */
  private async ownedCourse(courseId: number, userId: number, role?: UserRoles): Promise<CourseEntity> {
    const course = await this.courses.findOne({
      where: { id: courseId },
      relations: { Instractor: true },
      select: { id: true, title: true, price: true, discountPrice: true, isPublished: true, sellMode: true, Instractor: { id: true } },
    });
    if (!course) throw new NotFoundException('Course not found');
    if (role !== UserRoles.ADMIN && course.Instractor?.id !== userId) {
      throw new NotFoundException('Course not found');
    }
    return course;
  }

  /** A code gives the whole course away, so a course sold section by section has nothing to give. */
  private assertSellsWholeCourse(course: CourseEntity) {
    if (course.sellMode === CourseSellMode.SECTION) {
      throw new BadRequestException(
        'الكورس ده بيتباع بالقسم، والكود بيدّي الكورس كله. حوّل طريقة البيع لكورس كامل الأول.',
      );
    }
  }

  /** The end of the chosen day in the platform timezone: "expires on the 20th" includes the 20th. */
  private endOfDay(dateText: string): Date {
    const [year, month, day] = dateText.split('-').map((part) => Number(part));
    const start = zonedTime(year, month, day, 0, 0);
    const next = zonedTime(year, month, day + 1, 0, 0);
    return new Date(next.getTime() - 1);
  }

  private view(code: SubscriptionCodeEntity, now = new Date()): CodeView {
    const state = codeState(code, now);
    return {
      id: code.id,
      code: code.code,
      state,
      stateLabel: CODE_STATE_LABELS_AR[state],
      studentEmail: code.studentEmail ?? null,
      expiresAt: code.expiresAt ? code.expiresAt.toISOString() : null,
      revokedAt: code.revokedAt ? code.revokedAt.toISOString() : null,
      usedAt: code.usedAt ? code.usedAt.toISOString() : null,
      usedBy: code.usedBy
        ? { id: code.usedBy.id, fullName: code.usedBy.fullName, email: code.usedBy.email }
        : null,
      createdAt: code.createdAt ? new Date(code.createdAt).toISOString() : new Date().toISOString(),
    };
  }

  /** Make one or more codes for a course. Every code is random and unique. */
  public async generate(userId: number, role: UserRoles | undefined, dto: GenerateCodesDto) {
    const course = await this.ownedCourse(dto.courseId, userId, role);
    this.assertSellsWholeCourse(course);
    const count = Math.min(Math.max(Number(dto.count ?? 1), 1), MAX_CODES_PER_REQUEST);
    const expiresAt = dto.expiresOn ? this.endOfDay(dto.expiresOn) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('التاريخ اللي اخترته عدّى، اختار يوم جاي.');
    }
    const email = dto.email?.trim().toLowerCase() || null;

    const made: SubscriptionCodeEntity[] = [];
    for (let i = 0; i < count; i++) {
      let code = newCode();
      // a clash is very unlikely, but a code is the student's only key: never save a duplicate
      for (let tries = 0; tries < 5; tries++) {
        const taken = await this.codes.findOne({ where: { code } });
        if (!taken) break;
        code = newCode();
      }
      made.push(
        await this.codes.save(
          this.codes.create({
            code,
            courseId: course.id,
            teacherId: course.Instractor?.id ?? userId,
            studentEmail: email,
            expiresAt,
          }),
        ),
      );
    }
    return { created: made.length, codes: made.map((code) => this.view(code)) };
  }

  /** Every code of one course with its state, newest first. */
  public async listForCourse(userId: number, role: UserRoles | undefined, courseId: number) {
    const course = await this.ownedCourse(courseId, userId, role);
    const rows = await this.codes.find({
      where: { courseId: course.id },
      relations: { usedBy: true },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const now = new Date();
    const list = rows.map((row) => this.view(row, now));
    return {
      courseId: course.id,
      courseTitle: course.title,
      total: list.length,
      counts: {
        available: list.filter((c) => c.state === 'available').length,
        used: list.filter((c) => c.state === 'used').length,
        revoked: list.filter((c) => c.state === 'revoked').length,
        expired: list.filter((c) => c.state === 'expired').length,
      },
      codes: list,
    };
  }

  /** Cancel a code nobody used yet. A used code is a student's access: it is not revoked here. */
  public async revoke(userId: number, role: UserRoles | undefined, codeId: number) {
    const code = await this.codes.findOne({ where: { id: codeId } });
    if (!code) throw new NotFoundException('Code not found');
    await this.ownedCourse(code.courseId, userId, role);
    if (code.usedAt) {
      throw new BadRequestException('الكود ده اتستخدم، مش هينفع يتلغي. لو عايز توقف الطالب، استخدم "وقّفه".');
    }
    if (code.revokedAt) return { message: 'الكود ملغي خلاص', state: 'revoked' };
    await this.codes.update(code.id, { revokedAt: new Date() });
    return { message: 'الكود اتلغى', state: 'revoked' };
  }

  /** How many wrong codes this student typed in the last hour. */
  private async failedLastHour(userId: number): Promise<number> {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    return this.attempts
      .createQueryBuilder('attempt')
      .where('attempt.userId = :userId', { userId })
      .andWhere('attempt.attemptedAt >= :since', { since })
      .getCount();
  }

  /**
   * A student uses a code: he joins the course, and the price of the course at this moment is
   * recorded as a PAID subscription so the teacher's monthly commission counts it.
   */
  public async redeem(studentId: number, rawCode: string) {
    const student = await this.users.findOne({ where: { id: studentId }, select: { id: true, email: true, fullName: true } });
    if (!student) throw new NotFoundException('Student not found');
    const studentEmail = String(student.email ?? '');
    const typed = normalizeCode(rawCode);
    const failed = await this.failedLastHour(studentId);
    if (failed >= MAX_FAILED_REDEMPTIONS_PER_HOUR) {
      const blocked = checkRedemption({
        code: null,
        userEmail: studentEmail,
        alreadyEnrolled: false,
        courseOpen: true,
        failedAttemptsLastHour: failed,
      });
      throw new BadRequestException((blocked as any).message);
    }
    const code = isCodeShape(typed)
      ? await this.codes.findOne({ where: { code: typed }, relations: { course: true } })
      : null;
    const enrolled = code
      ? await this.enrollments.findOne({ where: { user: { id: studentId }, course: { id: code.courseId } } })
      : null;
    const course = code?.course ?? null;
    const courseOpen = !!course && course.isPublished && !course.isFinished;
    const outcome = checkRedemption({
      code: code ? { usedAt: code.usedAt, revokedAt: code.revokedAt, expiresAt: code.expiresAt, studentEmail: code.studentEmail } : null,
      userEmail: studentEmail,
      alreadyEnrolled: !!enrolled && (enrolled.wholeCourseAccess || enrolled.status === 'completed'),
      courseOpen,
      failedAttemptsLastHour: failed,
    });
    if (!outcome.ok) {
      if (countsAsFailedAttempt(outcome)) {
        await this.attempts.save(this.attempts.create({ userId: studentId, attemptedAt: new Date() }));
      }
      throw new BadRequestException(outcome.message);
    }

    const now = new Date();
    const result = await this.dataSource.transaction(async (manager) => {
      const codeRepo = manager.getRepository(SubscriptionCodeEntity);
      // lock the row: two students typing the same code at once run one after the other
      const locked = await codeRepo.findOne({ where: { id: code!.id }, lock: { mode: 'pessimistic_write' } });
      if (!locked || codeState(locked, now) !== 'available') {
        throw new BadRequestException('الكود ده اتستخدم قبل كده.');
      }
      const courseRow = await manager.getRepository(CourseEntity).findOne({ where: { id: locked.courseId } });
      if (!courseRow) throw new NotFoundException('Course not found');
      // the price the student would have paid right now, which is what the teacher earns
      const amount = Number(courseRow.discountPrice ?? courseRow.price) || 0;
      const purchaseRepo = manager.getRepository(PurchaseEntity);
      const existing = await purchaseRepo.findOne({
        where: { user: { id: studentId }, course: { id: courseRow.id }, section: IsNull() },
      });
      let purchaseId: number;
      if (existing) {
        // an older refused request for the same course: the same row becomes the accepted one
        await purchaseRepo.update(existing.id, {
          status: StatusEnum.PAID,
          amount,
          paidAt: now,
          source: 'code',
          subscriptionCodeId: locked.id,
          rejectionReason: null,
          reviewedById: null,
        });
        purchaseId = existing.id;
      } else {
        const saved = await purchaseRepo.save(
          purchaseRepo.create({
            status: StatusEnum.PAID,
            amount,
            paidAt: now,
            source: 'code',
            subscriptionCodeId: locked.id,
            user: { id: studentId } as UserEntity,
            course: { id: courseRow.id } as CourseEntity,
          }),
        );
        purchaseId = saved.id;
      }
      await manager
        .createQueryBuilder()
        .insert()
        .into(EnrollmentEntity)
        .values({ course: { id: courseRow.id }, user: { id: studentId } })
        .onConflict('ON CONSTRAINT "UQ_enrollments_user_course" DO NOTHING')
        .execute();
      await manager
        .getRepository(EnrollmentEntity)
        .update({ course: { id: courseRow.id }, user: { id: studentId } }, { wholeCourseAccess: true });
      await codeRepo.update(locked.id, { usedAt: now, usedById: studentId, purchaseId });
      return { courseId: courseRow.id, courseTitle: courseRow.title, teacherId: locked.teacherId, amount, purchaseId };
    });

    // notifications run after the commit: a notification problem must not undo the enrolment
    try {
      await this.notifications.creatNotification(
        result.courseId,
        studentId,
        'اشتراك ناجح',
        `اتفعّل كود الاشتراك، وبقيت مشترك في كورس ${result.courseTitle}. تقدر تبدأ الدروس دلوقتي.`,
        NotificationType.ENROLLMENT,
      );
      await this.notifications.creatNotification(
        result.courseId,
        result.teacherId,
        'كود اشتراك اتستخدم',
        `طالب استخدم كود اشتراك في كورس ${result.courseTitle}. المبلغ ${result.amount} جنيه اتسجل ضمن أرباح الشهر، وهيتحسب عليه نسبة المنصة في مستحقات الشهر.`,
        NotificationType.ENROLLMENT,
      );
    } catch (error) {
      console.error('subscription code notifications failed', error);
    }

    return {
      message: `تم تفعيل الكود، وإنت دلوقتي مشترك في ${result.courseTitle}`,
      courseId: result.courseId,
      courseTitle: result.courseTitle,
      amount: result.amount,
    };
  }
}
