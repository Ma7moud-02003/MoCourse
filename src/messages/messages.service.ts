import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { pageResult, parsePaging } from 'src/utils/pagination';
import { ConversationEntity } from './conversation.entity';
import { MessageEntity } from './message.entity';

/** the longest message a student or a teacher can send */
export const MESSAGE_MAX_LENGTH = 2000;
/** how many messages one page of a conversation holds */
export const MESSAGES_PAGE = 30;

// Who the caller is talking to, and which side of the conversation he is on.
type ConversationView = {
  id: number;
  studentId: number;
  teacherId: number;
  otherName: string | null;
  otherAvatar: string | null;
  iAmStudent: boolean;
};

/**
 * Messages between a student and a teacher, inside the platform: text only, no email, no files.
 * - a student may start a conversation only with a teacher he is enrolled with (one of that
 *   teacher's courses), and only one conversation can exist per pair;
 * - both sides see the same thread; the unread badge counts the other side's messages he has
 *   not opened yet;
 * - every new message leaves a notification for the other side.
 */
@Injectable()
export class MessagesService {
  constructor(
    @InjectRepository(ConversationEntity)
    private conversations: Repository<ConversationEntity>,
    @InjectRepository(MessageEntity)
    private messages: Repository<MessageEntity>,
    private db: DataSource,
    private notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------ student starts
  /** Opens (or finds) the conversation between this student and this teacher. */
  public async start(studentId: number, teacherId: number) {
    if (!teacherId || Number(teacherId) === studentId) throw new BadRequestException('Invalid teacher');
    const [teacher] = await this.db.query(
      `SELECT id, "fullName" FROM users WHERE id = $1 AND role = $2`,
      [teacherId, UserRoles.INSTRACTOR],
    );
    if (!teacher) throw new NotFoundException('Teacher not found');
    // he may write only to a teacher he already joined a course with
    const enrolled = await this.db.query(
      `SELECT 1 FROM enrollments e JOIN courses c ON c.id = e."courseId"
        WHERE e."userId" = $1 AND c."instractorId" = $2 LIMIT 1`,
      [studentId, teacherId],
    );
    if (!enrolled.length) {
      throw new ForbiddenException('You can message a teacher after joining one of his courses');
    }
    await this.db.query(
      `INSERT INTO conversations ("studentId", "teacherId") VALUES ($1, $2)
       ON CONFLICT ON CONSTRAINT "UQ_conversations_student_teacher" DO NOTHING`,
      [studentId, teacherId],
    );
    const [row] = await this.db.query(
      `SELECT id FROM conversations WHERE "studentId" = $1 AND "teacherId" = $2`,
      [studentId, teacherId],
    );
    return { id: row.id, studentId, teacherId, teacherName: teacher.fullName };
  }

  /** The teachers this student can write to: the ones he has a course with. */
  public async myTeachers(studentId: number) {
    const items = await this.db.query(
      `SELECT DISTINCT u.id, u."fullName", u.avatar, u.slug,
              (SELECT c2.id FROM conversations c2
                WHERE c2."studentId" = $1 AND c2."teacherId" = u.id LIMIT 1) AS "conversationId"
         FROM enrollments e
         JOIN courses c ON c.id = e."courseId"
         JOIN users u ON u.id = c."instractorId"
        WHERE e."userId" = $1
        ORDER BY u."fullName"`,
      [studentId],
    );
    return { items };
  }

  // ------------------------------------------------------------------ both sides
  /** Every conversation of the caller, newest activity first, with his unread count on each. */
  public async list(userId: number, role: UserRoles) {
    const isTeacher = role === UserRoles.INSTRACTOR;
    const items = await this.db.query(
      `SELECT c.id, c."studentId", c."teacherId", c."lastMessageAt",
              CASE WHEN $2 THEN s."fullName" ELSE t."fullName" END AS "otherName",
              CASE WHEN $2 THEN s.avatar ELSE t.avatar END AS "otherAvatar",
              (SELECT m.body FROM messages m WHERE m."conversationId" = c.id ORDER BY m.id DESC LIMIT 1) AS "lastMessage",
              (SELECT m."senderId" FROM messages m WHERE m."conversationId" = c.id ORDER BY m.id DESC LIMIT 1) AS "lastSenderId",
              (SELECT count(*)::int FROM messages m
                WHERE m."conversationId" = c.id AND m."senderId" <> $1 AND m."readAt" IS NULL) AS "unreadCount"
         FROM conversations c
         JOIN users s ON s.id = c."studentId"
         LEFT JOIN users t ON t.id = c."teacherId"
        WHERE ${isTeacher ? 'c."teacherId"' : 'c."studentId"'} = $1
        ORDER BY COALESCE(c."lastMessageAt", c."createdAt") DESC, c.id DESC`,
      [userId, isTeacher],
    );
    return { items, total: items.length };
  }

  /** One page of a conversation, oldest first. Opening it marks the other side's messages read. */
  public async thread(conversationId: number, userId: number, page = 1) {
    const conversation = await this.findFor(conversationId, userId);
    await this.db.query(
      `UPDATE messages SET "readAt" = now()
        WHERE "conversationId" = $1 AND "senderId" <> $2 AND "readAt" IS NULL`,
      [conversationId, userId],
    );
    const paging = parsePaging(page, MESSAGES_PAGE, MESSAGES_PAGE);
    const [{ count }] = await this.db.query(
      `SELECT count(*)::int AS count FROM messages WHERE "conversationId" = $1`,
      [conversationId],
    );
    const rows: { id: number; senderId: number; body: string; createdAt: Date; readAt: Date | null }[] =
      await this.db.query(
        `SELECT id, "senderId", body, "createdAt", "readAt" FROM messages
          WHERE "conversationId" = $1 ORDER BY id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`,
        [conversationId],
      );
    return { ...pageResult(rows.reverse(), count, paging.page, paging.limit), conversation };
  }

  /** Sends one message and leaves a notification for the other side. */
  public async send(conversationId: number, userId: number, body: string) {
    const text = String(body ?? '').trim();
    if (!text) throw new BadRequestException('Message is empty');
    if (text.length > MESSAGE_MAX_LENGTH) {
      throw new BadRequestException(`A message can be at most ${MESSAGE_MAX_LENGTH} characters`);
    }
    const conversation = await this.findFor(conversationId, userId);
    const saved = await this.messages.save(
      this.messages.create({ conversationId, senderId: userId, body: text }),
    );
    await this.db.query(`UPDATE conversations SET "lastMessageAt" = now() WHERE id = $1`, [conversationId]);
    // the notification must never turn a saved message into an error
    try {
      const otherId = conversation.iAmStudent ? conversation.teacherId : conversation.studentId;
      const [me] = await this.db.query(`SELECT "fullName" FROM users WHERE id = $1`, [userId]);
      const from = String(me?.fullName ?? '').trim();
      await this.notifications.creatNotification(
        conversationId,
        otherId,
        from ? `رسالة جديدة من ${from}` : 'رسالة جديدة',
        text.length > 140 ? `${text.slice(0, 140)}...` : text,
        NotificationType.MESSAGE,
      );
    } catch (e) {
      console.error('message notification failed', e);
    }
    return this.toView(saved);
  }

  /** How many messages from the other side the caller has not opened yet (the badge in the menu). */
  public async unreadCount(userId: number) {
    const [{ count }] = await this.db.query(
      `SELECT count(*)::int AS count FROM messages m
         JOIN conversations c ON c.id = m."conversationId"
        WHERE (c."studentId" = $1 OR c."teacherId" = $1)
          AND m."senderId" <> $1 AND m."readAt" IS NULL`,
      [userId],
    );
    return { unreadCount: count };
  }

  // ------------------------------------------------------------------ helpers
  /** The conversation, but only for the two people in it: anyone else gets 404. */
  private async findFor(conversationId: number, userId: number): Promise<ConversationView> {
    const [row] = await this.db.query(
      `SELECT c.id, c."studentId", c."teacherId",
              s."fullName" AS "studentName", s.avatar AS "studentAvatar",
              t."fullName" AS "teacherName", t.avatar AS "teacherAvatar"
         FROM conversations c
         JOIN users s ON s.id = c."studentId"
         LEFT JOIN users t ON t.id = c."teacherId"
        WHERE c.id = $1 AND (c."studentId" = $2 OR c."teacherId" = $2)`,
      [conversationId, userId],
    );
    if (!row) throw new NotFoundException('Conversation not found');
    const iAmStudent = row.studentId === userId;
    return {
      id: row.id,
      studentId: row.studentId,
      teacherId: row.teacherId,
      otherName: iAmStudent ? row.teacherName : row.studentName,
      otherAvatar: iAmStudent ? row.teacherAvatar : row.studentAvatar,
      iAmStudent,
    };
  }

  private toView(m: MessageEntity) {
    return { id: m.id, senderId: m.senderId, body: m.body, createdAt: m.createdAt, readAt: m.readAt };
  }
}
