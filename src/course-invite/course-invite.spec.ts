import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CourseInviteService } from './course-invite.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function make(options: { course?: any; student?: any; enrolled?: any; waiting?: any[] } = {}) {
  const course = options.course ?? { id: 3, title: 'كورس', Instractor: { id: 7, fullName: 'مستر أحمد' } };
  const invites: any = {
    findOne: jest.fn(async () => null),
    find: jest.fn(async () => options.waiting ?? []),
    save: jest.fn(async (row: any) => ({ ...row, id: 9 })),
    create: jest.fn((row: any) => row),
    update: jest.fn(async () => ({})),
  };
  const courses: any = { findOne: jest.fn(async () => course) };
  const users: any = { findOne: jest.fn(async () => options.student ?? null) };
  const enrollments: any = { findOne: jest.fn(async () => options.enrolled ?? null) };
  const manager: any = {
    createQueryBuilder: () => ({ insert: () => ({ into: () => ({ values: () => ({ onConflict: () => ({ execute: async () => ({}) }) }) }) }) }),
    getRepository: () => ({ update: async () => ({}) }),
  };
  const dataSource: any = { transaction: async (run: any) => run(manager) };
  const notifications: any = { creatNotification: jest.fn(async () => ({})) };
  const mail: any = { isConfigured: () => true, send: jest.fn(async () => undefined) };
  const svc = new CourseInviteService(invites, courses, users, enrollments, dataSource, notifications, mail);
  return { svc, invites, users, mail, notifications };
}

describe('free enrolment by email', () => {
  it('enrols a student who already has an account, and emails nobody', async () => {
    const { svc, invites, mail } = make({ student: { id: 5, email: 's@example.com', role: UserRoles.STUDENT, fullName: 'طالب' } });
    const result = await svc.invite(7, UserRoles.INSTRACTOR, { courseId: 3, email: 'S@Example.com' } as any);
    expect(result.enrolled).toBe(true);
    expect(mail.send).not.toHaveBeenCalled();
    expect(invites.save.mock.calls[0][0]).toMatchObject({ email: 's@example.com', status: 'accepted', userId: 5 });
  });

  it('waits and sends an invitation when the email has no account yet', async () => {
    const { svc, invites, mail } = make();
    const result = await svc.invite(7, UserRoles.INSTRACTOR, { courseId: 3, email: 'new@example.com' } as any);
    expect(result.invited).toBe(true);
    expect(result.enrolled).toBe(false);
    expect(mail.send).toHaveBeenCalledTimes(1);
    const saved = invites.save.mock.calls[0][0];
    expect(saved).toMatchObject({ email: 'new@example.com', status: 'pending' });
    expect(saved.token).toHaveLength(48);
    // the link carries the address and the invite token, so sign-up arrives prefilled
    const text = (mail.send as jest.Mock).mock.calls[0][2] as string;
    expect(text).toContain('new%40example.com');
    expect(text).toContain(saved.token);
  });

  it('tells the teacher to share the link himself when the mail cannot be sent', async () => {
    const { svc, mail } = make();
    mail.send.mockRejectedValueOnce(new Error('smtp down'));
    const result = await svc.invite(7, UserRoles.INSTRACTOR, { courseId: 3, email: 'new@example.com' } as any);
    expect(result.mailFailed).toBe(true);
    expect(result.message).toContain('register?email=');
  });

  it('refuses a teacher account and a student who is already in the course', async () => {
    const teacher = make({ student: { id: 5, email: 't@example.com', role: UserRoles.INSTRACTOR } });
    await expect(teacher.svc.invite(7, UserRoles.INSTRACTOR, { courseId: 3, email: 't@example.com' } as any)).rejects.toBeInstanceOf(BadRequestException);
    const inside = make({ student: { id: 5, email: 's@example.com', role: UserRoles.STUDENT, fullName: 'طالب' }, enrolled: { id: 1 } });
    await expect(inside.svc.invite(7, UserRoles.INSTRACTOR, { courseId: 3, email: 's@example.com' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('another teacher\'s course is a 404', async () => {
    const { svc } = make();
    await expect(svc.invite(99, UserRoles.INSTRACTOR, { courseId: 3, email: 's@example.com' } as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a confirmed email claims every invite waiting for it', async () => {
    const waiting = [
      { id: 1, courseId: 3, status: 'pending' },
      { id: 2, courseId: 4, status: 'pending' },
    ];
    const { svc, invites, notifications } = make({ waiting });
    const claimed = await svc.claimForUser({ id: 5, email: 'New@Example.com' });
    expect(claimed).toBe(2);
    expect(invites.find.mock.calls[0][0].where.email).toBe('new@example.com');
    expect(invites.update).toHaveBeenCalledTimes(2);
    expect(notifications.creatNotification).toHaveBeenCalledTimes(2);
  });

  it('an accepted invite cannot be revoked with this button', async () => {
    const { svc, invites } = make();
    invites.findOne.mockResolvedValueOnce({ id: 1, courseId: 3, status: 'accepted' });
    await expect(svc.revoke(7, UserRoles.INSTRACTOR, 1)).rejects.toBeInstanceOf(BadRequestException);
  });
});
