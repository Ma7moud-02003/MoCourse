import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, ILike, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { MailService } from 'src/common/mail.service';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { NotificationsService } from 'src/notifications/notifications.service';
import { UserEntity } from 'src/User/user.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { frontendBaseUrl } from 'src/User/user/password-reset';
import { CourseInviteEntity, INVITE_ACCEPTED, INVITE_PENDING, INVITE_REVOKED } from './course-invite.entity';
import { InviteStudentDto } from './course-invite.dto';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** What the teacher is told after he adds an email. */
export type InviteResult = {
  message: string;
  enrolled: boolean;
  invited: boolean;
  email: string;
  courseTitle: string;
  /** true when the invite email could not be sent, so the teacher knows to share the link himself */
  mailFailed?: boolean;
};

/**
 * Free enrolment by email.
 *
 * The teacher types a student's email on one of his courses. With an account behind that email the
 * student joins immediately; without one the invite is stored and the course opens by itself the
 * moment that email gets a confirmed account.
 *
 * No money is involved, so no purchase row is written: the monthly commission counts money the
 * teacher took, and he took nothing here.
 */
@Injectable()
export class CourseInviteService {
  constructor(
    @InjectRepository(CourseInviteEntity) private readonly invites: Repository<CourseInviteEntity>,
    @InjectRepository(CourseEntity) private readonly courses: Repository<CourseEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(EnrollmentEntity) private readonly enrollments: Repository<EnrollmentEntity>,
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
    private readonly mail?: MailService,
  ) {}

  private async ownedCourse(courseId: number, userId: number, role?: UserRoles): Promise<CourseEntity> {
    const course = await this.courses.findOne({
      where: { id: courseId },
      relations: { Instractor: true },
      select: { id: true, title: true, Instractor: { id: true, fullName: true } },
    });
    if (!course) throw new NotFoundException('Course not found');
    if (role !== UserRoles.ADMIN && course.Instractor?.id !== userId) {
      throw new NotFoundException('Course not found');
    }
    return course;
  }

  /** Enrols one student in one course, for the whole course, and tells him. */
  private async enrol(courseId: number, studentId: number) {
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .insert()
        .into(EnrollmentEntity)
        .values({ course: { id: courseId }, user: { id: studentId } })
        .onConflict('ON CONSTRAINT "UQ_enrollments_user_course" DO NOTHING')
        .execute();
      await manager
        .getRepository(EnrollmentEntity)
        .update({ course: { id: courseId }, user: { id: studentId } }, { wholeCourseAccess: true });
    });
  }

  private inviteEmail(courseTitle: string, teacherName: string, link: string, note?: string): { subject: string; text: string } {
    const line = note?.trim() ? `\nرسالة من المدرّس: ${note.trim()}\n` : '';
    return {
      subject: `دعوة للانضمام لكورس ${courseTitle} على MoCourse`,
      text:
        `المدرّس ${teacherName} ضافك مجاناً لكورس "${courseTitle}" على MoCourse.\n` +
        line +
        `\nافتح اللينك ده واعمل حساب بنفس الإيميل ده، والكورس هيتفتح لك لوحده:\n${link}\n\n` +
        `لو عندك حساب بالفعل، سجّل الدخول بنفس الإيميل والكورس هيظهر في "كورساتي".\n\n` +
        `MoCourse`,
    };
  }

  /** The teacher adds one email to one of his courses. */
  public async invite(userId: number, role: UserRoles | undefined, dto: InviteStudentDto): Promise<InviteResult> {
    const course = await this.ownedCourse(dto.courseId, userId, role);
    const email = String(dto.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw new BadRequestException('اكتب إيميل صح، مثلاً name@gmail.com');

    const student = await this.users.findOne({
      where: { email: ILike(email.replace(/[\\%_]/g, '\\$&')) },
      select: { id: true, email: true, role: true, fullName: true },
    });

    if (student) {
      if (student.role !== UserRoles.STUDENT) {
        throw new BadRequestException('الإيميل ده لحساب مدرّس، والاشتراك المجاني للطلبة بس.');
      }
      const already = await this.enrollments.findOne({ where: { user: { id: student.id }, course: { id: course.id } } });
      if (already) throw new BadRequestException('الطالب ده مشترك في الكورس بالفعل.');
      await this.enrol(course.id, student.id);
      await this.invites.save(
        this.invites.create({
          courseId: course.id,
          teacherId: course.Instractor?.id ?? userId,
          email,
          userId: student.id,
          status: INVITE_ACCEPTED,
          acceptedAt: new Date(),
        }),
      );
      try {
        await this.notifications.creatNotification(
          course.id,
          student.id,
          'كورس جديد',
          `المدرّس ضافك مجاناً لكورس ${course.title}. تقدر تبدأ الدروس دلوقتي.`,
          NotificationType.ENROLLMENT,
        );
      } catch (error) {
        console.error('invite notification failed', error);
      }
      return {
        message: `${student.fullName} اتضاف للكورس، وهتلاقيه في قائمة طلابه.`,
        enrolled: true,
        invited: false,
        email,
        courseTitle: course.title,
      };
    }

    // no account yet: keep the invite and ask the person to sign up with this email
    const pending = await this.invites.findOne({
      where: { courseId: course.id, email, status: INVITE_PENDING },
    });
    const token = pending?.token ?? randomBytes(24).toString('hex');
    if (pending) {
      await this.invites.update(pending.id, { token, revokedAt: null });
    } else {
      await this.invites.save(
        this.invites.create({
          courseId: course.id,
          teacherId: course.Instractor?.id ?? userId,
          email,
          token,
          status: INVITE_PENDING,
        }),
      );
    }

    const link = `${frontendBaseUrl()}/register?email=${encodeURIComponent(email)}&invite=${token}`;
    const mail = this.inviteEmail(course.title, course.Instractor?.fullName ?? 'مدرّسك', link, dto.note);
    let mailFailed = false;
    try {
      if (!this.mail?.isConfigured()) throw new Error('mail is not configured');
      await this.mail.send(email, mail.subject, mail.text);
    } catch (error) {
      mailFailed = true;
      console.error('invite email failed', error);
    }

    return {
      message: mailFailed
        ? `الإيميل مش بيتبعت دلوقتي، ابعت اللينك ده للطالب بنفسك: ${link}`
        : `بعتناله دعوة على ${email}. أول ما يعمل حساب بنفس الإيميل، الكورس هيتفتح له لوحده.`,
      enrolled: false,
      invited: true,
      email,
      courseTitle: course.title,
      mailFailed,
    };
  }

  /** The invites of one course that are still waiting for the person to sign up. */
  public async listForCourse(userId: number, role: UserRoles | undefined, courseId: number) {
    const course = await this.ownedCourse(courseId, userId, role);
    const rows = await this.invites.find({
      where: { courseId: course.id, status: INVITE_PENDING },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return {
      courseId: course.id,
      courseTitle: course.title,
      count: rows.length,
      invites: rows.map((row) => ({
        id: row.id,
        email: row.email,
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
      })),
    };
  }

  /** The teacher takes back an invite nobody used yet. */
  public async revoke(userId: number, role: UserRoles | undefined, inviteId: number) {
    const invite = await this.invites.findOne({ where: { id: inviteId } });
    if (!invite) throw new NotFoundException('Invite not found');
    await this.ownedCourse(invite.courseId, userId, role);
    if (invite.status === INVITE_ACCEPTED) {
      throw new BadRequestException('الدعوة دي اتقبلت والطالب بقى في الكورس. لو عايز تشيله، استخدم "إلغاء الاشتراك".');
    }
    await this.invites.update(invite.id, { status: INVITE_REVOKED, revokedAt: new Date() });
    return { message: 'الدعوة اتلغت', status: INVITE_REVOKED };
  }

  /**
   * Called when an account gets a confirmed email: every invite waiting for that address opens its
   * course. Safe to call more than once: an invite is claimed once.
   */
  public async claimForUser(user: { id: number; email?: string | null }): Promise<number> {
    const email = String(user?.email ?? '').trim().toLowerCase();
    if (!user?.id || !email) return 0;
    const waiting = await this.invites.find({ where: { email, status: INVITE_PENDING } });
    let claimed = 0;
    for (const invite of waiting) {
      try {
        await this.enrol(invite.courseId, user.id);
        await this.invites.update(invite.id, {
          status: INVITE_ACCEPTED,
          userId: user.id,
          acceptedAt: new Date(),
        });
        claimed++;
        await this.notifications.creatNotification(
          invite.courseId,
          user.id,
          'كورس جديد',
          'المدرّس كان ضافك لكورس، واتفتح لك دلوقتي. تقدر تبدأ الدروس.',
          NotificationType.ENROLLMENT,
        );
      } catch (error) {
        // one bad invite must not stop the others
        console.error('claiming a course invite failed', error);
      }
    }
    return claimed;
  }
}
