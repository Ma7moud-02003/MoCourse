import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { FeedbackService, FEEDBACK_PER_HOUR } from './feedback.service';

function make(opts: { recent?: number; found?: any } = {}) {
  const saved: any[] = [];
  const repo: any = {
    create: (x: any) => ({ id: 7, createdAt: new Date(), adminReply: null, repliedAt: null, repliedById: null, ...x }),
    save: jest.fn(async (x: any) => { saved.push(x); return x; }),
    findOne: jest.fn(async () => opts.found ?? null),
    findAndCount: jest.fn(async () => [[], 0]),
  };
  const db: any = { query: jest.fn(async (sql: string) => (/count\(\*\)/.test(sql) ? [{ count: opts.recent ?? 0 }] : [])) };
  const notifications: any = { creatNotification: jest.fn(async () => undefined) };
  return { svc: new FeedbackService(repo, db, notifications), repo, db, notifications, saved };
}

describe('FeedbackService', () => {
  it('saves a new message as "new" for the teacher', async () => {
    const { svc, saved } = make();
    const out = await svc.send(5, 'teacher', { type: 'complaint', subject: '  Video problem ', body: 'The video does not play at all' });
    expect(saved[0]).toMatchObject({ teacherId: 5, type: 'complaint', subject: 'Video problem', status: 'new' });
    expect(out.status).toBe('new');
  });

  it('notifies every admin when a teacher sends a message, and still saves if that fails', async () => {
    const { svc, db, notifications } = make();
    db.query.mockImplementation(async (sql: string) => (/count\(\*\)/.test(sql) ? [{ count: 0 }] : /role = 'admin'/.test(sql) ? [{ id: 1 }, { id: 2 }] : []));
    await svc.send(5, 'teacher', { type: 'complaint', subject: 'Video problem', body: 'The video does not play at all' });
    expect(notifications.creatNotification).toHaveBeenCalledTimes(2);
    expect(notifications.creatNotification).toHaveBeenCalledWith(7, 1, expect.any(String), 'Video problem', 'system');
    notifications.creatNotification.mockRejectedValue(new Error('boom'));
    const out = await svc.send(5, 'teacher', { type: 'suggestion', subject: 'An idea', body: 'Please add a dark mode' });
    expect(out.status).toBe('new');
  });

  it('a student can send too, and the admin is told it came from a student', async () => {
    const { svc, db, notifications, saved } = make();
    db.query.mockImplementation(async (sql: string) =>
      /count\(\*\)/.test(sql) ? [{ count: 0 }] : /role = 'admin'/.test(sql) ? [{ id: 1 }] : [],
    );
    const out = await svc.send(12, 'student', { type: 'suggestion', subject: 'Dark mode', body: 'Please add a dark mode' });
    expect(saved[0]).toMatchObject({ teacherId: 12, senderRole: 'student' });
    expect(out.senderRole).toBe('student');
    expect(notifications.creatNotification).toHaveBeenCalledWith(7, 1, 'اقتراح جديد من طالب', 'Dark mode', 'system');
  });

  it('an unknown sender role is stored as a teacher', async () => {
    const { svc, saved } = make();
    await svc.send(5, 'admin', { type: 'complaint', subject: 'Hello', body: 'A long enough message' });
    expect(saved[0].senderRole).toBe('teacher');
  });

  it('the admin can ask for only teachers or only students', async () => {
    const { svc, db } = make();
    await svc.adminList({ role: 'student' });
    const [sql, args] = db.query.mock.calls.at(-1);
    expect(sql).toContain('f."senderRole" = $1');
    expect(args).toEqual(['student']);
  });

  it('refuses a message that is only spaces', async () => {
    const { svc } = make();
    await expect(svc.send(5, 'teacher', { type: 'suggestion', subject: '   ', body: '          ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stops a teacher who sent too many in the last hour', async () => {
    const { svc } = make({ recent: FEEDBACK_PER_HOUR });
    await expect(svc.send(5, 'teacher', { type: 'complaint', subject: 'Hello', body: 'A long enough message' })).rejects.toBeInstanceOf(HttpException);
  });

  it('reply saves the answer, marks a new message read and notifies the teacher', async () => {
    const found = { id: 3, teacherId: 9, subject: 'Subj', status: 'new', adminReply: null };
    const { svc, notifications } = make({ found });
    const out = await svc.reply(3, ' Thanks ', 1);
    expect(out.adminReply).toBe('Thanks');
    expect(out.status).toBe('read');
    expect(notifications.creatNotification).toHaveBeenCalledWith(3, 9, expect.any(String), expect.stringContaining('Thanks'), 'system');
  });

  it('reply keeps a resolved message resolved', async () => {
    const { svc } = make({ found: { id: 3, teacherId: 9, subject: 'S', status: 'resolved', adminReply: null } });
    expect((await svc.reply(3, 'ok', 1)).status).toBe('resolved');
  });

  it('a missing message gives 404', async () => {
    const { svc } = make();
    await expect(svc.setStatus(99, 'resolved', 1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('admin list only accepts known status and type filters', async () => {
    const { svc, db } = make();
    await svc.adminList({ status: 'bogus; DROP', type: 'x', search: '50%' });
    const [sql, args] = db.query.mock.calls.at(-1);
    expect(sql).not.toMatch(/bogus/);
    expect(args).toEqual(['%50\\%%']);
  });
});
