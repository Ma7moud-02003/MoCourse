import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service';

function make(teachers: { id: number }[], one: { id: number } | null = null) {
  const saved: any[] = [];
  const repo: any = {
    create: (x: any) => ({ id: 1, createdAt: new Date(), ...x }),
    save: jest.fn(async (x: any) => {
      saved.push(x);
      return x;
    }),
    find: jest.fn(async () => []),
  };
  const db: any = {
    query: jest.fn(async (sql: string) => (/"role" = \$2|role = \$2/.test(sql) ? (one ? [one] : []) : teachers)),
  };
  const notifications: any = { creatNotification: jest.fn(async () => undefined) };
  return { svc: new AnnouncementsService(repo, db, notifications), repo, db, notifications, saved };
}

describe('AnnouncementsService', () => {
  it('sends to every teacher when no teacher is named', async () => {
    const { svc, notifications, saved } = make([{ id: 2 }, { id: 3 }]);
    const out = await svc.send(1, { title: 'صيانة', body: 'المنصة هتتقفل بكرة ساعة' });
    expect(notifications.creatNotification).toHaveBeenCalledTimes(2);
    expect(saved[0]).toMatchObject({ audience: 'all', teacherId: null, recipients: 2, sentById: 1 });
    expect(out.delivered).toBe(2);
    expect(notifications.creatNotification.mock.calls[0]).toEqual([
      1,
      2,
      'صيانة',
      'المنصة هتتقفل بكرة ساعة',
      'announcement',
    ]);
  });

  it('sends to one teacher when he is named', async () => {
    const { svc, notifications, saved } = make([], { id: 7 });
    await svc.send(1, { title: 'ملاحظة', body: 'شكرا على شغلك', teacherId: 7 });
    expect(notifications.creatNotification).toHaveBeenCalledWith(
      1,
      7,
      'ملاحظة',
      'شكرا على شغلك',
      'announcement',
    );
    expect(saved[0]).toMatchObject({ audience: 'one', teacherId: 7, recipients: 1 });
  });

  it('refuses a teacher id that is not a teacher', async () => {
    const { svc } = make([], null);
    await expect(svc.send(1, { title: 'ملاحظة', body: 'شكرا على شغلك', teacherId: 7 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses to send to nobody when there is no teacher yet', async () => {
    const { svc } = make([]);
    await expect(svc.send(1, { title: 'صيانة', body: 'المنصة هتتقفل بكرة' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('keeps sending when one notification fails', async () => {
    const { svc, notifications } = make([{ id: 2 }, { id: 3 }]);
    notifications.creatNotification.mockRejectedValueOnce(new Error('boom'));
    const out = await svc.send(1, { title: 'صيانة', body: 'المنصة هتتقفل بكرة' });
    expect(out.delivered).toBe(1);
  });

  it('refuses a title or body that is only spaces', async () => {
    const { svc } = make([{ id: 2 }]);
    await expect(svc.send(1, { title: '   ', body: '   ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists what was sent, newest first', async () => {
    const { svc, repo } = make([{ id: 2 }]);
    await svc.list();
    expect(repo.find).toHaveBeenCalledWith({ order: { createdAt: 'DESC', id: 'DESC' }, take: 50 });
  });
});
