import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';
import { HomeworkEntity } from './homework.entity';
import { HomeworkSubmissionEntity } from './homework-submission.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { verifyHomeworkImage } from './homework-image';
import {
  CreateHomeworkDto,
  ReviewSubmissionDto,
  SubmitHomeworkDto,
  UpdateHomeworkDto,
} from './dtos/homework.dto';

/**
 * الواجب: the teacher writes it on a lesson, the student photographs his solution and hands it in,
 * the teacher corrects it.
 *
 * Who may do what:
 * - only the course's own teacher (or an admin) writes, changes, deletes or corrects. Anyone else
 *   gets the same "not found" as for a homework that does not exist, so a stranger cannot even learn
 *   that it is there.
 * - only a student who is in the course (and not suspended) sees the homework of a lesson or hands
 *   in a solution. A student only ever sees his own solution, never another student's.
 */
@Injectable()
export class HomeworkService {
  constructor(
    @InjectRepository(HomeworkEntity)
    private readonly homework: Repository<HomeworkEntity>,
    @InjectRepository(HomeworkSubmissionEntity)
    private readonly submissions: Repository<HomeworkSubmissionEntity>,
    @InjectRepository(LessonsEntity)
    private readonly lessons: Repository<LessonsEntity>,
    @InjectRepository(CourseEntity)
    private readonly courses: Repository<CourseEntity>,
    @InjectRepository(EnrollmentEntity)
    private readonly enrollments: Repository<EnrollmentEntity>,
    private readonly notifications: NotificationsService,
    @Optional() private readonly cloud?: CloudinaryService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // the teacher
  // ---------------------------------------------------------------------------------------------

  /** Hang a new homework on one of his lessons. The students of the course hear about it. */
  public async create(teacherId: number, role: UserRoles | undefined, dto: CreateHomeworkDto) {
    const lesson = await this.lessons.findOne({
      where: { id: dto.lessonId },
      relations: { section: { course: { Instractor: true } } },
    });
    const section = lesson?.section;
    const course = section?.course;
    // a unit the teacher deleted is hidden from the students, so no homework goes on its lessons
    if (!lesson || !section || !course || section.deletedAt) throw new NotFoundException('Lesson not found');
    if (role !== UserRoles.ADMIN && course.Instractor?.id !== teacherId) throw new NotFoundException('Lesson not found');

    const saved = await this.homework.save(
      this.homework.create({
        teacherId,
        courseId: course.id,
        lessonId: lesson.id,
        title: dto.title.trim(),
        instructions: dto.instructions.trim(),
        dueAt: this.dueDate(dto.dueAt),
        maxMark: dto.maxMark ?? null,
      }),
    );
    await this.tellStudents(saved, course.title);

    return {
      ...saved,
      lessonTitle: lesson.title,
      submitted: 0,
      pending: 0,
      students: await this.studentCount(course.id),
    };
  }

  /** Change a homework: its words, its deadline, its total mark. */
  public async update(teacherId: number, role: UserRoles | undefined, id: number, dto: UpdateHomeworkDto) {
    const row = await this.findOwned(id, teacherId, role);
    if (dto.title !== undefined) row.title = dto.title.trim();
    if (dto.instructions !== undefined) row.instructions = dto.instructions.trim();
    if (dto.dueAt !== undefined) row.dueAt = this.dueDate(dto.dueAt);
    if (dto.maxMark !== undefined) {
      // a mark already written above the new total would be a mark out of nothing
      if (dto.maxMark !== null) {
        const above = await this.submissions.count({ where: { homeworkId: id, mark: MoreThan(dto.maxMark) } });
        if (above > 0) throw new BadRequestException(`A student already has more than ${dto.maxMark}`);
      }
      row.maxMark = dto.maxMark;
    }
    return this.homework.save(row);
  }

  /** Delete a homework with the solutions handed in for it, and their photos at Cloudinary. */
  public async remove(teacherId: number, role: UserRoles | undefined, id: number) {
    await this.findOwned(id, teacherId, role);
    const handedIn = await this.submissions.find({ where: { homeworkId: id } });
    await this.homework.delete({ id });
    await this.destroyPhotos(handedIn);
    return { deleted: true };
  }

  /** Every homework of one of his courses, with how many handed in and how many wait for him. */
  public async listForCourse(teacherId: number, role: UserRoles | undefined, courseId: number) {
    const course = await this.courses.findOne({ where: { id: courseId }, relations: { Instractor: true } });
    if (!course || (role !== UserRoles.ADMIN && course.Instractor?.id !== teacherId)) {
      throw new NotFoundException('Course not found');
    }
    const rows = await this.homework.find({ where: { courseId }, order: { createdAt: 'DESC' } });
    const counts = await this.counts(rows.map((row) => row.id));
    const titles = await this.lessonTitles(rows.map((row) => row.lessonId));

    return {
      courseId,
      courseTitle: course.title,
      students: await this.studentCount(courseId),
      homework: rows.map((row) => ({
        ...row,
        lessonTitle: titles.get(row.lessonId) ?? '',
        submitted: counts.get(row.id)?.submitted ?? 0,
        pending: counts.get(row.id)?.pending ?? 0,
      })),
    };
  }

  /** One homework and the whole roster: who handed in, who did not, and every correction. */
  public async getForTeacher(teacherId: number, role: UserRoles | undefined, id: number) {
    const row = await this.findOwned(id, teacherId, role);
    const lesson = await this.lessons.findOne({ where: { id: row.lessonId }, select: { id: true, title: true } });
    const roster = await this.enrollments.find({
      where: { course: { id: row.courseId } },
      relations: { user: true },
      order: { id: 'ASC' },
    });
    const handedIn = await this.submissions.find({ where: { homeworkId: id } });
    const byStudent = new Map(handedIn.map((row) => [row.studentId, row]));

    return {
      ...row,
      lessonTitle: lesson?.title ?? '',
      submitted: handedIn.length,
      pending: handedIn.filter((row) => !row.reviewedAt).length,
      students: roster
        .filter((row) => row.user)
        .map((row) => ({
          studentId: row.user.id,
          fullName: row.user.fullName,
          email: row.user.email,
          suspended: !!row.suspendedAt,
          submission: byStudent.get(row.user.id) ?? null,
        })),
    };
  }

  /** Correct one student's solution: the words, a mark, or both. */
  public async review(teacherId: number, role: UserRoles | undefined, id: number, dto: ReviewSubmissionDto) {
    const row = await this.findOwned(id, teacherId, role);
    const submission = await this.submissions.findOne({ where: { homeworkId: id, studentId: dto.studentId } });
    if (!submission) throw new NotFoundException('This student has not handed in the homework');

    const mark = dto.mark ?? null;
    const feedback = dto.feedback?.trim() || null;
    if (mark === null && !feedback) throw new BadRequestException('Write the correction or give a mark');
    if (mark !== null) {
      if (row.maxMark === null) throw new BadRequestException('This homework has no marks; write the correction only');
      if (mark > row.maxMark) throw new BadRequestException(`The mark is out of ${row.maxMark}`);
    }

    submission.mark = mark;
    submission.feedback = feedback;
    submission.reviewedAt = new Date();
    const saved = await this.submissions.save(submission);
    await this.tellStudentReviewed(row, saved.studentId);
    return saved;
  }

  // ---------------------------------------------------------------------------------------------
  // the student
  // ---------------------------------------------------------------------------------------------

  /** The homework of one lesson, with his own solution for each (and the teacher's correction). */
  public async listForLesson(studentId: number, lessonId: number) {
    const lesson = await this.lessons.findOne({
      where: { id: lessonId },
      relations: { section: { course: true } },
    });
    const section = lesson?.section;
    const course = section?.course;
    if (!lesson || !section || !course || section.deletedAt) throw new NotFoundException('Lesson not found');
    await this.assertStudent(studentId, course.id);

    const rows = await this.homework.find({ where: { lessonId }, order: { createdAt: 'ASC' } });
    const mine = rows.length
      ? await this.submissions.find({ where: { homeworkId: In(rows.map((row) => row.id)), studentId } })
      : [];
    const byHomework = new Map(mine.map((row) => [row.homeworkId, row]));

    return {
      lessonId,
      lessonTitle: lesson.title,
      homework: rows.map((row) => ({ ...row, submission: byHomework.get(row.id) ?? null })),
    };
  }

  /** One homework as the student sees it, with his own solution and the teacher's correction. */
  public async getForStudent(studentId: number, id: number) {
    const row = await this.homework.findOne({ where: { id }, relations: { lesson: { section: true } } });
    if (!row || !row.lesson || row.lesson.section?.deletedAt) throw new NotFoundException('Homework not found');
    await this.assertStudent(studentId, row.courseId);
    const submission = await this.submissions.findOne({ where: { homeworkId: id, studentId } });
    return { ...row, lessonTitle: row.lesson.title, submission };
  }

  /**
   * "واجباتي": every homework in the courses he is in, newest first, with where he stands on each:
   * not handed in yet, handed in and waiting for the teacher, or corrected with its mark.
   */
  public async listForStudent(studentId: number) {
    const enrolled = await this.enrollments.find({
      where: { user: { id: studentId } },
      relations: { course: true },
    });
    // a course he was suspended from is not his any more, so its homework is not in his list
    const courses = new Map<number, string>();
    for (const row of enrolled) {
      if (row.suspendedAt || !row.course) continue;
      courses.set(row.course.id, row.course.title);
    }
    if (courses.size === 0) return { homework: [] };

    const rows = await this.homework.find({
      where: { courseId: In([...courses.keys()]) },
      relations: { lesson: { section: true } },
      order: { createdAt: 'DESC' },
    });
    // the homework of a lesson inside a unit the teacher deleted is not his to see either
    const visible = rows.filter((row) => row.lesson && !row.lesson.section?.deletedAt);
    const mine = visible.length
      ? await this.submissions.find({
          where: { studentId, homeworkId: In(visible.map((row) => row.id)) },
        })
      : [];
    const byHomework = new Map(mine.map((row) => [row.homeworkId, row]));

    return {
      homework: visible.map((row) => {
        const submission = byHomework.get(row.id) ?? null;
        return {
          id: row.id,
          courseId: row.courseId,
          courseTitle: courses.get(row.courseId) ?? '',
          lessonId: row.lessonId,
          lessonTitle: row.lesson?.title ?? '',
          title: row.title,
          dueAt: row.dueAt,
          maxMark: row.maxMark,
          createdAt: row.createdAt,
          state: submission ? (submission.reviewedAt ? 'reviewed' : 'pending') : 'new',
          mark: submission?.mark ?? null,
          submittedAt: submission?.submittedAt ?? null,
          reviewedAt: submission?.reviewedAt ?? null,
        };
      }),
    };
  }

  /**
   * Hand in a solution: one to four photos of his work. Handing in again replaces the photos until
   * the teacher corrects it; after the correction the solution is closed.
   */
  public async submit(studentId: number, id: number, dto: SubmitHomeworkDto) {
    const row = await this.homework.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Homework not found');
    await this.assertStudent(studentId, row.courseId);

    const existing = await this.submissions.findOne({ where: { homeworkId: id, studentId } });
    if (existing?.reviewedAt) throw new BadRequestException('The teacher already corrected this homework');

    const images = await Promise.all(dto.images.map((photo) => verifyHomeworkImage(this.cloud, photo)));

    const submission = existing ?? this.submissions.create({ homeworkId: id, studentId });
    // a photo he replaced is not needed any more: it goes from Cloudinary (best effort)
    const keep = new Set(images.map((photo) => photo.publicId));
    for (const old of submission.images ?? []) {
      if (!keep.has(old.publicId)) await this.cloud?.destroyAsset(old.publicId).catch(() => undefined);
    }
    submission.images = images;
    submission.note = dto.note?.trim() || null;
    submission.submittedAt = new Date();
    return this.submissions.save(submission);
  }

  // ---------------------------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------------------------

  /** The homework, if it is his (or he is an admin). Anything else is the same "not found". */
  private async findOwned(id: number, teacherId: number, role: UserRoles | undefined) {
    const row = await this.homework.findOne({ where: { id }, relations: { course: { Instractor: true } } });
    if (!row) throw new NotFoundException('Homework not found');
    if (role !== UserRoles.ADMIN && row.course?.Instractor?.id !== teacherId) {
      throw new NotFoundException('Homework not found');
    }
    return row;
  }

  /** A student of the course, and not suspended from it. */
  private async assertStudent(studentId: number, courseId: number) {
    const enroll = await this.enrollments.findOne({
      where: { user: { id: studentId }, course: { id: courseId } },
      select: { id: true, suspendedAt: true },
    });
    if (!enroll || enroll.suspendedAt) throw new NotFoundException('Homework not found');
  }

  private dueDate(value: string | null | undefined): Date | null {
    if (value === undefined || value === null || value === '') return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('The deadline is not a real date');
    return date;
  }

  private async studentCount(courseId: number) {
    return this.enrollments.count({ where: { course: { id: courseId } } });
  }

  /** how many handed in, and how many still wait for a correction, for a list of homework ids */
  private async counts(ids: number[]) {
    const map = new Map<number, { submitted: number; pending: number }>();
    if (ids.length === 0) return map;
    const rows = await this.submissions
      .createQueryBuilder('s')
      .select('s."homeworkId"', 'homeworkId')
      .addSelect('COUNT(*)::int', 'submitted')
      .addSelect('COUNT(*) FILTER (WHERE s."reviewedAt" IS NULL)::int', 'pending')
      .where('s."homeworkId" IN (:...ids)', { ids })
      .groupBy('s."homeworkId"')
      .getRawMany<{ homeworkId: number; submitted: number; pending: number }>();
    for (const row of rows) {
      map.set(Number(row.homeworkId), { submitted: Number(row.submitted), pending: Number(row.pending) });
    }
    return map;
  }

  private async lessonTitles(ids: number[]) {
    const map = new Map<number, string>();
    const unique = [...new Set(ids)];
    if (unique.length === 0) return map;
    const rows = await this.lessons.find({ where: { id: In(unique) }, select: { id: true, title: true } });
    for (const row of rows) map.set(row.id, row.title);
    return map;
  }

  /** A new homework reaches every student of the course (a suspended student hears nothing). */
  private async tellStudents(homework: HomeworkEntity, courseTitle: string) {
    try {
      const roster = await this.enrollments.find({ where: { course: { id: homework.courseId } }, relations: { user: true } });
      for (const row of roster) {
        if (!row.user || row.suspendedAt) continue;
        await this.notifications.creatNotification(
          homework.id,
          row.user.id,
          'واجب جديد',
          `المدرّس نزّل واجب «${homework.title}» في ${courseTitle}.`,
          NotificationType.HOMEWORK,
        );
      }
    } catch {
      // a notification never blocks the homework itself
    }
  }

  /** The correction reaches the student who handed in. */
  private async tellStudentReviewed(homework: HomeworkEntity, studentId: number) {
    try {
      await this.notifications.creatNotification(
        homework.id,
        studentId,
        'واجبك اتصحح',
        `المدرّس صحّح واجب «${homework.title}». افتح الواجب تشوف التصحيح.`,
        NotificationType.HOMEWORK,
      );
    } catch {
      // same: the correction is saved either way
    }
  }

  private async destroyPhotos(handedIn: HomeworkSubmissionEntity[]) {
    for (const row of handedIn) {
      for (const photo of row.images ?? []) {
        await this.cloud?.destroyAsset(photo.publicId).catch(() => undefined);
      }
    }
  }
}
