import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MESSAGE_MAX_LENGTH, MessagesService } from './messages.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const TEACHER = { id: 20, fullName: 'أ. محمد' };
const STUDENT = { id: 10, fullName: 'سارة' };

function make(query: (sql: string, args: any[]) => any = () => []) {
  const saved: any[] = [];
  const conversations: any = { create: (x: any) => x, save: jest.fn(async (x: any) => x) };
  const messages: any = {
    create: (x: any) => ({ id: 3, createdAt: new Date(), readAt: null, ...x }),
    save: jest.fn(async (x: any) => {
      saved.push(x);
      return x;
    }),
  };
  const calls: { sql: string; args: any[] }[] = [];
  const db: any = {
    query: jest.fn(async (sql: string, args: any[]) => {
      calls.push({ sql, args });
      return query(sql, args);
    }),
  };
  const notifications: any = { creatNotification: jest.fn(async () => undefined) };
  return {
    svc: new MessagesService(conversations, messages, db, notifications),
    db,
    notifications,
    saved,
    calls,
  };
}

describe('MessagesService', () => {
  describe('start', () => {
    it('refuses an id that is not a teacher', async () => {
      const { svc } = make(() => []);
      await expect(svc.start(10, 20)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a teacher the student has no course with', async () => {
      const { svc } = make((sql) => (/FROM users/.test(sql) ? [TEACHER] : []));
      await expect(svc.start(10, 20)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('opens one conversation and reuses it when the student asks again', async () => {
      const { svc, calls } = make((sql) => {
        if (/FROM users/.test(sql)) return [TEACHER];
        if (/FROM enrollments/.test(sql)) return [{ '?column?': 1 }];
        if (/INSERT INTO conversations/.test(sql)) return [];
        if (/SELECT id FROM conversations/.test(sql)) return [{ id: 9 }];
        return [];
      });
      const out = await svc.start(10, 20);
      expect(out).toEqual({ id: 9, studentId: 10, teacherId: 20, teacherName: 'أ. محمد' });
      const insert = calls.find((c) => /INSERT INTO conversations/.test(c.sql));
      expect(insert?.sql).toContain('ON CONFLICT ON CONSTRAINT "UQ_conversations_student_teacher" DO NOTHING');
    });

    it('refuses a student writing to himself', async () => {
      const { svc } = make();
      await expect(svc.start(10, 10)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('list', () => {
    it('a teacher sees the conversations he is the teacher of', async () => {
      const { svc, calls } = make(() => []);
      await svc.list(20, UserRoles.INSTRACTOR);
      const sql = calls.at(-1)!.sql;
      expect(sql).toContain('c."teacherId" = $1');
      expect(calls.at(-1)!.args[1]).toBe(true);
    });

    it('a student sees the conversations he is the student of', async () => {
      const { svc, calls } = make(() => []);
      await svc.list(10, UserRoles.STUDENT);
      expect(calls.at(-1)!.sql).toContain('c."studentId" = $1');
      expect(calls.at(-1)!.args[1]).toBe(false);
    });

    it('counts only the other side\'s messages as unread', async () => {
      const { svc, calls } = make(() => []);
      await svc.list(10, UserRoles.STUDENT);
      expect(calls.at(-1)!.sql).toContain('m."senderId" <> $1 AND m."readAt" IS NULL');
    });
  });

  describe('thread', () => {
    const row = { id: 5, studentId: 10, teacherId: 20, studentName: 'سارة', teacherName: 'أ. محمد' };

    it('is not readable by someone outside the conversation', async () => {
      const { svc } = make(() => []);
      await expect(svc.thread(5, 99)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('marks the other side\'s messages read and answers oldest first', async () => {
      const { svc, calls } = make((sql) => {
        if (/FROM conversations/.test(sql)) return [row];
        if (/count\(\*\)/.test(sql)) return [{ count: 2 }];
        if (/FROM messages/.test(sql)) return [
          { id: 2, senderId: 20, body: 'آخر رسالة', createdAt: new Date(), readAt: null },
          { id: 1, senderId: 10, body: 'أول رسالة', createdAt: new Date(), readAt: new Date() },
        ];
        return [];
      });
      const out = await svc.thread(5, 10);
      expect(out.items.map((m: any) => m.id)).toEqual([1, 2]);
      expect(out.conversation.iAmStudent).toBe(true);
      const mark = calls.find((c) => /UPDATE messages SET "readAt"/.test(c.sql));
      expect(mark?.args).toEqual([5, 10]);
    });
  });

  describe('send', () => {
    const row = { id: 5, studentId: 10, teacherId: 20, studentName: 'سارة', teacherName: 'أ. محمد' };

    it('refuses an empty message', async () => {
      const { svc } = make(() => [row]);
      await expect(svc.send(5, 10, '   ')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a message longer than the limit', async () => {
      const { svc } = make(() => [row]);
      await expect(svc.send(5, 10, 'x'.repeat(MESSAGE_MAX_LENGTH + 1))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('saves the trimmed text, moves the conversation up and notifies the other side', async () => {
      const { svc, saved, notifications, calls } = make((sql) => {
        if (/FROM conversations/.test(sql)) return [row];
        if (/SELECT "fullName" FROM users/.test(sql)) return [{ fullName: 'سارة' }];
        return [];
      });
      const out = await svc.send(5, 10, '  السلام عليكم  ');
      expect(out.body).toBe('السلام عليكم');
      expect(saved[0]).toMatchObject({ conversationId: 5, senderId: 10, body: 'السلام عليكم' });
      expect(calls.some((c) => /UPDATE conversations SET "lastMessageAt"/.test(c.sql))).toBe(true);
      expect(notifications.creatNotification).toHaveBeenCalledWith(
        5,
        20,
        'رسالة جديدة من سارة',
        'السلام عليكم',
        'message',
      );
    });

    it('a failing notification never loses the message', async () => {
      const { svc, notifications } = make((sql) => (/FROM conversations/.test(sql) ? [row] : []));
      notifications.creatNotification.mockRejectedValue(new Error('boom'));
      const out = await svc.send(5, 20, 'تمام');
      expect(out.body).toBe('تمام');
    });

    it('a teacher writing answers the student, not himself', async () => {
      const { svc, notifications } = make((sql) =>
        /FROM conversations/.test(sql) ? [row] : [{ fullName: 'أ. محمد' }],
      );
      await svc.send(5, 20, 'أهلا');
      expect(notifications.creatNotification.mock.calls[0][1]).toBe(10);
    });
  });

  describe('unreadCount', () => {
    it('counts every message from the other side he has not opened', async () => {
      const { svc } = make((sql) => (/count\(\*\)/.test(sql) ? [{ count: 4 }] : []));
      expect(await svc.unreadCount(10)).toEqual({ unreadCount: 4 });
    });
  });
});
