import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { pageResult, parsePaging } from 'src/utils/pagination';
import { FeedbackEntity } from './feedback.entity';
import { SendFeedbackDto } from './feedback.dto';

/** one person may send at most this many messages in one hour (stops spam) */
export const FEEDBACK_PER_HOUR = 5;

const STATUSES = ['new', 'read', 'resolved'];
const TYPES = ['complaint', 'suggestion'];
const SENDER_ROLES = ['teacher', 'student'];

// the text a search box sends, safe to put inside ILIKE '%...%'
function likeTerm(value: unknown): string | null {
  const text = String(value ?? '').trim().slice(0, 100);
  return text ? `%${text.replace(/[\\%_]/g, '\\$&')}%` : null;
}

/** "مدرس" or "طالب", for the admin's list */
function senderRoleText(role: string) {
  return role === 'student' ? 'طالب' : 'مدرس';
}

@Injectable()
export class FeedbackService {
  constructor(
    @InjectRepository(FeedbackEntity) private repo: Repository<FeedbackEntity>,
    private db: DataSource,
    private notifications: NotificationsService,
  ) {}

  private view(f: FeedbackEntity) {
    return {
      id: f.id,
      type: f.type,
      subject: f.subject,
      body: f.body,
      status: f.status,
      senderRole: f.senderRole,
      adminReply: f.adminReply,
      repliedAt: f.repliedAt,
      createdAt: f.createdAt,
    };
  }

  // ------------------------------------------------------------ teacher or student
  public async send(senderId: number, senderRole: string, dto: SendFeedbackDto) {
    const role = SENDER_ROLES.includes(senderRole) ? senderRole : 'teacher';
    const subject = dto.subject.trim();
    const body = dto.body.trim();
    if (subject.length < 3 || body.length < 10) throw new BadRequestException('Subject or message is too short');
    const [{ count }] = await this.db.query(
      `SELECT count(*)::int AS count FROM feedback_messages WHERE "teacherId" = $1 AND "createdAt" > now() - interval '1 hour'`,
      [senderId],
    );
    if (count >= FEEDBACK_PER_HOUR) {
      throw new HttpException('Too many messages, try again later', HttpStatus.TOO_MANY_REQUESTS);
    }
    // the sender's id lives in the "teacherId" column (it keeps its name from when only teachers could
    // write); senderRole says whether a teacher or a student sent it
    const saved = await this.repo.save(
      this.repo.create({ teacherId: senderId, senderRole: role, type: dto.type, subject, body, status: 'new' }),
    );
    await this.notifyAdmins(saved);
    return this.view(saved);
  }

  /** a bell notification for every admin; a failure here never fails the sender's message */
  private async notifyAdmins(f: FeedbackEntity) {
    try {
      const admins: { id: number }[] = await this.db.query(`SELECT id FROM users WHERE role = 'admin'`);
      const who = senderRoleText(f.senderRole);
      const title = f.type === 'complaint' ? `شكوى جديدة من ${who}` : `اقتراح جديد من ${who}`;
      for (const a of admins) {
        await this.notifications.creatNotification(f.id, a.id, title, f.subject, NotificationType.SYSTEM);
      }
    } catch (e) {
      console.error('feedback admin notification failed', e);
    }
  }

  /** the caller's own messages, newest first, with the admin's reply */
  public async mine(senderId: number, q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit, 10);
    const [items, total] = await this.repo.findAndCount({
      where: { teacherId: senderId },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: paging.limit,
      skip: paging.skip,
    });
    return pageResult(items.map((f) => this.view(f)), total, paging.page, paging.limit);
  }

  // ------------------------------------------------------------ admin
  public async newCount() {
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count FROM feedback_messages WHERE status = 'new'`);
    return { newCount: count };
  }

  public async adminList(q: Record<string, string>) {
    const paging = parsePaging(q.page, q.limit, 10);
    const where: string[] = [];
    const args: unknown[] = [];
    if (STATUSES.includes(q.status)) {
      args.push(q.status);
      where.push(`f.status = $${args.length}`);
    }
    if (TYPES.includes(q.type)) {
      args.push(q.type);
      where.push(`f.type = $${args.length}`);
    }
    // only a teacher's messages, or only a student's
    if (SENDER_ROLES.includes(q.role)) {
      args.push(q.role);
      where.push(`f."senderRole" = $${args.length}`);
    }
    const term = likeTerm(q.search);
    if (term) {
      args.push(term);
      const n = `$${args.length}`;
      where.push(`(f.subject ILIKE ${n} OR f.body ILIKE ${n} OR u."fullName" ILIKE ${n} OR u.email ILIKE ${n})`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const from = `FROM feedback_messages f LEFT JOIN users u ON u.id = f."teacherId" ${clause}`;
    const [{ count }] = await this.db.query(`SELECT count(*)::int AS count ${from}`, args);
    const items = await this.db.query(
      `SELECT f.id, f."teacherId" AS "senderId", u."fullName" AS "senderName", u.email AS "senderEmail",
              f."senderRole", f.type, f.subject, f.body, f.status, f."adminReply", f."repliedAt", f."createdAt"
       ${from} ORDER BY (f.status = 'new') DESC, f.id DESC LIMIT ${paging.limit} OFFSET ${paging.skip}`,
      args,
    );
    return pageResult(items, count, paging.page, paging.limit);
  }

  private async find(id: number) {
    const f = await this.repo.findOne({ where: { id } });
    if (!f) throw new NotFoundException('Message not found');
    return f;
  }

  private async log(adminId: number, action: string, id: number, details: string) {
    try {
      await this.db.query(
        `INSERT INTO admin_logs ("adminId", action, "targetType", "targetId", details) VALUES ($1, $2, 'feedback', $3, $4)`,
        [adminId, action, id, details.slice(0, 500)],
      );
    } catch (e) {
      console.error('admin log failed', e);
    }
  }

  /** read or resolved (resolved can be reopened as read); a message never goes back to "new" */
  public async setStatus(id: number, status: 'read' | 'resolved', adminId: number) {
    const f = await this.find(id);
    if (f.status === status) return this.view(f);
    f.status = status;
    const saved = await this.repo.save(f);
    if (status === 'resolved') await this.log(adminId, 'feedback.resolve', id, f.subject);
    return this.view(saved);
  }

  /** saves the admin's answer (a new answer replaces the old one) and tells the sender */
  public async reply(id: number, reply: string, adminId: number) {
    const text = reply.trim();
    if (!text) throw new BadRequestException('Reply is empty');
    const f = await this.find(id);
    f.adminReply = text;
    f.repliedAt = new Date();
    f.repliedById = adminId;
    if (f.status === 'new') f.status = 'read';
    const saved = await this.repo.save(f);
    try {
      await this.notifications.creatNotification(
        f.id,
        f.teacherId,
        'رد من الإدارة على رسالتك',
        `${f.subject}: ${text.length > 120 ? text.slice(0, 120) + '...' : text}`,
        NotificationType.SYSTEM,
      );
    } catch (e) {
      console.error('feedback notification failed', e);
    }
    await this.log(adminId, 'feedback.reply', id, f.subject);
    return this.view(saved);
  }
}
