import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TeacherAssistantEntity } from './teacher-assistant.entity';
import { UserEntity } from 'src/User/user.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { PayloadType } from 'src/utils/types/paylod.type';

@Injectable()
export class TeacherAssistantService {
  constructor(
    @InjectRepository(TeacherAssistantEntity) private linkRepo: Repository<TeacherAssistantEntity>,
    @InjectRepository(UserEntity) private userRepo: Repository<UserEntity>,
    @InjectRepository(PurchaseEntity) private purchaseRepo: Repository<PurchaseEntity>,
    @InjectRepository(EnrollmentEntity) private enrollRepo: Repository<EnrollmentEntity>,
  ) {}

  /**
   * The teacher whose data this caller may work on.
   * A teacher works on his own data. An assistant is a normal student who has a link row to a teacher:
   * he works on the data of that teacher. The link row in the database decides, never the token
   * (the token can be old) and never the request. A student with no link gets nothing.
   */
  public async resolveTeacherId(payload: PayloadType): Promise<number> {
    if (payload.role === UserRoles.INSTRACTOR) return payload.id;
    if (payload.role === UserRoles.STUDENT || payload.role === UserRoles.ASSISTANT) {
      const link = await this.linkRepo.findOne({
        where: { assistant: { id: payload.id } },
        relations: { teacher: true },
        select: { id: true, teacher: { id: true } },
      });
      if (!link) throw new ForbiddenException('You are not an assistant of any teacher');
      return link.teacher.id;
    }
    throw new ForbiddenException();
  }

  /** The teacher adds an assistant by the email of an existing account. */
  public async add(teacherId: number, email: string) {
    const clean = (email || '').trim().toLowerCase();
    if (!clean) throw new BadRequestException('Email is required');
    const user = await this.userRepo
      .createQueryBuilder('u')
      .where('LOWER(u.email) = :clean', { clean })
      .getOne();
    if (!user) throw new NotFoundException('مفيش حساب بالإيميل ده');
    if (user.id === teacherId) throw new BadRequestException('لا يمكنك إضافة نفسك كمساعد');
    const existing = await this.linkRepo.findOne({ where: { assistant: { id: user.id } }, relations: { teacher: true } });
    if (existing) {
      if (existing.teacher.id === teacherId) throw new BadRequestException('هذا الحساب مساعد عندك بالفعل');
      throw new BadRequestException('هذا الحساب مساعد لمدرس آخر');
    }
    // only a plain student account can become an assistant (never a teacher or an admin). His role stays student.
    if (user.role !== UserRoles.STUDENT) throw new BadRequestException('لا يمكن تحويل هذا الحساب إلى مساعد');
    if (!user.isVerified) throw new BadRequestException('الحساب لم يؤكد الإيميل بعد');

    await this.linkRepo.save(this.linkRepo.create({ teacher: { id: teacherId }, assistant: { id: user.id } }));
    return { message: 'تمت إضافة المساعد. هيفضل طالب عادي وكل كورساته زي ما هي', assistant: { id: user.id, fullName: user.fullName, email: user.email } };
  }

  public async list(teacherId: number) {
    const links = await this.linkRepo.find({
      where: { teacher: { id: teacherId } },
      relations: { assistant: true },
      select: { id: true, createdAt: true, assistant: { id: true, fullName: true, email: true, avatar: true } },
      order: { id: 'DESC' },
    });
    return links.map((l) => ({ id: l.id, addedAt: l.createdAt, assistant: l.assistant }));
  }

  /** The teacher removes his assistant: the link goes away. The account stays a normal student. */
  public async remove(teacherId: number, assistantId: number) {
    const link = await this.linkRepo.findOne({ where: { assistant: { id: assistantId }, teacher: { id: teacherId } } });
    if (!link) throw new NotFoundException('Assistant not found');
    await this.linkRepo.delete(link.id);
    return { message: 'تم حذف المساعد' };
  }

  /** For the assistant: who is my teacher. */
  public async myTeacher(assistantId: number) {
    const link = await this.linkRepo.findOne({
      where: { assistant: { id: assistantId } },
      relations: { teacher: true },
      select: { id: true, teacher: { id: true, fullName: true, avatar: true } },
    });
    if (!link) throw new ForbiddenException('You are not an assistant of any teacher');
    return { teacher: link.teacher };
  }

  /** Students of the teacher: everyone who is enrolled in, or sent a request for, one of his courses. */
  public async listStudents(teacherId: number) {
    return await this.userRepo
      .createQueryBuilder('s')
      .select(['s.id AS "id"', 's."fullName" AS "fullName"', 's.email AS "email"', 's.avatar AS "avatar"'])
      .where(
        `s.id IN (SELECT e."userId" FROM enrollments e INNER JOIN courses c ON c.id = e."courseId" WHERE c."instractorId" = :teacherId)
         OR s.id IN (SELECT p."userId" FROM purchase p INNER JOIN courses c ON c.id = p."courseId" WHERE c."instractorId" = :teacherId)`,
        { teacherId },
      )
      .orderBy('s."fullName"', 'ASC')
      .getRawMany();
  }

  /**
   * One student's account as the assistant needs it for review (only data about this teacher's courses).
   * No password, no tokens, no data about other teachers' courses, no money totals.
   */
  public async reviewStudent(teacherId: number, studentId: number) {
    const students = await this.listStudents(teacherId);
    const student = students.find((s) => s.id === studentId);
    if (!student) throw new NotFoundException('Student not found');
    const account = await this.userRepo.findOne({
      where: { id: studentId },
      select: { id: true, createdAt: true, isVerified: true },
    });
    const purchases = await this.purchaseRepo.find({
      where: { user: { id: studentId }, course: { Instractor: { id: teacherId } } },
      relations: { course: true },
      select: {
        id: true, status: true, amount: true, transactionId: true, paymentMethod: true,
        suspicious: true, suspiciousReason: true, submittedAt: true, thumbnail: true,
        course: { id: true, title: true },
      },
      order: { id: 'DESC' },
    });
    const enrollments = await this.enrollRepo.find({
      where: { user: { id: studentId }, course: { Instractor: { id: teacherId } } },
      relations: { course: true },
      select: { id: true, status: true, enrolledAt: true, completedAt: true, course: { id: true, title: true } },
      order: { id: 'DESC' },
    });
    return {
      student: { ...student, joinedAt: account?.createdAt, emailVerified: account?.isVerified === true },
      enrollments: enrollments.map((e) => ({ enrollmentId: e.id, status: e.status, enrolledAt: e.enrolledAt, completedAt: e.completedAt, course: e.course })),
      purchases: purchases.map((p) => ({
        purchaseId: p.id, status: p.status, amount: p.amount, transactionId: p.transactionId,
        paymentMethod: p.paymentMethod, proofUrl: p.thumbnail, suspicious: p.suspicious === true,
        suspiciousReason: p.suspiciousReason, submittedAt: p.submittedAt, course: p.course,
      })),
    };
  }
}
