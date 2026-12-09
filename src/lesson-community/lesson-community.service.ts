import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { LessonQuestionEntity } from './lesson-question.entity';

/** a student writes at most this many questions on one lesson */
export const MAX_QUESTIONS_PER_LESSON = 20;
/** and a question takes at most this many answers */
export const MAX_ANSWERS_PER_QUESTION = 100;
/** the whole thread of one lesson we send at once */
const THREAD_LIMIT = 400;

export type CommunityAuthor = 'teacher' | 'assistant' | 'student';

export interface CommunityMessage {
  id: number;
  body: string;
  createdAt: string;
  authorName: string;
  authorRole: CommunityAuthor;
  mine: boolean;
}

export interface CommunityQuestion extends CommunityMessage {
  answers: CommunityMessage[];
}

/**
 * The name a classmate sees. The teacher and his assistant appear in full (the students know who
 * teaches them); a student appears as his first name and the first letter of the rest, so the
 * community does not publish every student's full name.
 */
export function displayName(fullName: string | null | undefined, staff: boolean): string {
  const words = String(fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return staff ? 'المدرّس' : 'طالب';
  if (staff) return words.join(' ');
  // first name, then the first letter of the family name: "منى إ."
  const family = words[1] ? `${words[1].charAt(0)}.` : '';
  return family ? `${words[0]} ${family}` : words[0];
}

/** the message without the spaces around it; a message of only spaces is refused */
export function cleanBody(text: string): string {
  const body = String(text ?? '').trim();
  if (!body) throw new BadRequestException('اكتب السؤال الأول');
  return body;
}

@Injectable()
export class LessonCommunityService {
  constructor(
    @InjectRepository(LessonQuestionEntity) private readonly rows: Repository<LessonQuestionEntity>,
    private readonly db: DataSource,
  ) {}

  /**
   * Who is asking: the course's own teacher, one of his assistants, or a student in the course
   * (not a suspended one). Anyone else gets the same "not found" the lesson itself gives.
   */
  private async access(lessonId: number, userId: number, role?: UserRoles) {
    const found: {
      courseId: number;
      teacherId: number;
      enrolled: boolean;
      assistant: boolean;
    }[] = await this.db.query(
      `SELECT c.id AS "courseId", c."instractorId" AS "teacherId",
              EXISTS (SELECT 1 FROM enrollments e
                       WHERE e."courseId" = c.id AND e."userId" = $2 AND e."suspendedAt" IS NULL) AS "enrolled",
              EXISTS (SELECT 1 FROM teacher_assistants a
                       WHERE a."teacherId" = c."instractorId" AND a."assistantId" = $2) AS "assistant"
         FROM lessons l
         JOIN sections s ON s.id = l."sectionId"
         JOIN courses c ON c.id = s."courseId"
        WHERE l.id = $1 AND s."deletedAt" IS NULL
        LIMIT 1`,
      [lessonId, userId],
    );
    const row = found[0];
    if (!row) throw new NotFoundException('الدرس مش موجود');
    const staff = role === UserRoles.ADMIN || Number(row.teacherId) === userId || row.assistant;
    if (!staff && !row.enrolled) throw new ForbiddenException('الأسئلة دي للمشتركين في الكورس');
    return { courseId: Number(row.courseId), teacherId: Number(row.teacherId), staff };
  }

  /** The whole thread of one lesson: the questions in the order they were asked, each with its answers. */
  async forLesson(lessonId: number, userId: number, role?: UserRoles) {
    const { teacherId, staff } = await this.access(lessonId, userId, role);
    const rows: {
      id: number;
      body: string;
      parentId: number | null;
      createdAt: Date;
      userId: number;
      fullName: string | null;
      isAssistant: boolean;
    }[] = await this.db.query(
      `SELECT q.id, q.body, q."parentId", q."createdAt", q."userId", u."fullName",
              EXISTS (SELECT 1 FROM teacher_assistants a
                       WHERE a."assistantId" = q."userId" AND a."teacherId" = $2) AS "isAssistant"
         FROM lesson_questions q
         JOIN users u ON u.id = q."userId"
        WHERE q."lessonId" = $1
        ORDER BY q."createdAt" ASC
        LIMIT ${THREAD_LIMIT}`,
      [lessonId, teacherId],
    );

    const toMessage = (r: (typeof rows)[number]): CommunityMessage => {
      const isTeacher = Number(r.userId) === teacherId;
      const isStaff = isTeacher || r.isAssistant;
      return {
        id: Number(r.id),
        body: r.body,
        createdAt: new Date(r.createdAt).toISOString(),
        authorName: displayName(r.fullName, isStaff),
        authorRole: isTeacher ? 'teacher' : r.isAssistant ? 'assistant' : 'student',
        mine: Number(r.userId) === userId,
      };
    };

    const questions: CommunityQuestion[] = [];
    const byId = new Map<number, CommunityQuestion>();
    for (const r of rows.filter((x) => x.parentId === null)) {
      const q = { ...toMessage(r), answers: [] };
      byId.set(q.id, q);
      questions.push(q);
    }
    for (const r of rows.filter((x) => x.parentId !== null)) {
      const parent = byId.get(Number(r.parentId));
      // an answer whose question fell outside the limit is left out, never shown loose
      if (parent) parent.answers.push(toMessage(r));
    }
    return { canModerate: staff, questions };
  }

  async ask(lessonId: number, userId: number, role: UserRoles | undefined, body: string) {
    const { courseId } = await this.access(lessonId, userId, role);
    const text = cleanBody(body);
    const mine = await this.rows.count({ where: { lessonId, userId, parentId: IsNull() } });
    if (mine >= MAX_QUESTIONS_PER_LESSON) {
      throw new BadRequestException('وصلت لأقصى عدد أسئلة على الدرس ده، كمّل مع مدرّسك في الرسائل');
    }
    const saved = await this.rows.save(this.rows.create({ lessonId, courseId, userId, parentId: null, body: text }));
    return { id: saved.id, body: saved.body, createdAt: new Date(saved.createdAt).toISOString() };
  }

  async answer(questionId: number, userId: number, role: UserRoles | undefined, body: string) {
    const question = await this.rows.findOne({ where: { id: questionId, parentId: IsNull() } });
    if (!question) throw new NotFoundException('السؤال مش موجود');
    const { courseId } = await this.access(question.lessonId, userId, role);
    const text = cleanBody(body);
    const answers = await this.rows.count({ where: { parentId: question.id } });
    if (answers >= MAX_ANSWERS_PER_QUESTION) {
      throw new BadRequestException('السؤال ده خد ردود كتير، اكتب سؤال جديد');
    }
    const saved = await this.rows.save(
      this.rows.create({ lessonId: question.lessonId, courseId, userId, parentId: question.id, body: text }),
    );
    return { id: saved.id, body: saved.body, createdAt: new Date(saved.createdAt).toISOString() };
  }

  /** His own message, or any message on his course when he teaches it. */
  async remove(id: number, userId: number, role: UserRoles | undefined) {
    const row = await this.rows.findOne({ where: { id } });
    if (!row) throw new NotFoundException('الرسالة مش موجودة');
    const { staff } = await this.access(row.lessonId, userId, role);
    if (row.userId !== userId && !staff) throw new ForbiddenException('مش رسالتك');
    await this.rows.manager.transaction(async (m) => {
      await m.delete(LessonQuestionEntity, { parentId: row.id });
      await m.delete(LessonQuestionEntity, { id: row.id });
    });
    return { deleted: true };
  }

  /** The teacher's own view: the newest questions on every course he teaches (or assists on). */
  async mine(userId: number, role?: UserRoles) {
    const rows: {
      id: number;
      body: string;
      createdAt: Date;
      lessonId: number;
      lessonTitle: string;
      courseId: number;
      courseTitle: string;
      authorName: string | null;
      answers: number;
    }[] = await this.db.query(
      `SELECT q.id, q.body, q."createdAt", q."lessonId", l.title AS "lessonTitle",
              c.id AS "courseId", c.title AS "courseTitle", u."fullName" AS "authorName",
              (SELECT count(*)::int FROM lesson_questions a WHERE a."parentId" = q.id) AS answers
         FROM lesson_questions q
         JOIN users u ON u.id = q."userId"
         JOIN lessons l ON l.id = q."lessonId"
         JOIN courses c ON c.id = q."courseId"
        WHERE q."parentId" IS NULL
          AND ($2::boolean
               OR c."instractorId" = $1
               OR EXISTS (SELECT 1 FROM teacher_assistants ta
                           WHERE ta."teacherId" = c."instractorId" AND ta."assistantId" = $1))
        ORDER BY q."createdAt" DESC
        LIMIT 100`,
      [userId, role === UserRoles.ADMIN],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      body: r.body,
      createdAt: new Date(r.createdAt).toISOString(),
      lessonId: Number(r.lessonId),
      lessonTitle: r.lessonTitle,
      courseId: Number(r.courseId),
      courseTitle: r.courseTitle,
      authorName: displayName(r.authorName, false),
      answers: Number(r.answers),
    }));
  }
}
