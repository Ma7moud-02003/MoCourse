import { NotFoundException } from '@nestjs/common';
import webpush from 'web-push';
import { NotificationsService } from './notifications.service';
import { PushService } from 'src/push/push.service';
import { NotificationType } from 'src/utils/enums/notification.enum';

const make = () => {
  const qb: any = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({ affected: 3 }) };
  const repo: any = { findAndCount: jest.fn(), count: jest.fn(), findOne: jest.fn(), save: jest.fn(async (x) => x), create: jest.fn((x) => x), createQueryBuilder: jest.fn(() => qb) };
  const push: any = { sendToUser: jest.fn().mockResolvedValue({ sent: 0, removed: 0 }) };
  return { service: new NotificationsService(repo, push), repo, qb, push };
};

describe('NotificationsService', () => {
  it('lists only the caller rows, newest first, with pagination and no user data', async () => {
    const { service, repo } = make();
    repo.findAndCount.mockResolvedValue([[{ id: 2, title: 't', message: 'm', type: 'system', isRead: false, resourceId: null, createdAt: new Date(), user: { id: 5, email: 'a@b.c' } }], 45]);
    const res: any = await service.getMyNotitfications(5, 2, 20);
    expect(repo.findAndCount.mock.calls[0][0]).toMatchObject({ where: { user: { id: 5 } }, order: { createdAt: 'DESC', id: 'DESC' }, take: 20, skip: 20 });
    expect(res).toMatchObject({ page: 2, limit: 20, total: 45, totalPages: 3 });
    expect(JSON.stringify(res)).not.toMatch(/a@b\.c|"user"/);
  });
  it('caps page size at 50 and fixes bad page numbers', async () => {
    const { service, repo } = make();
    repo.findAndCount.mockResolvedValue([[], 0]);
    await service.getMyNotitfications(5, -4, 9999);
    expect(repo.findAndCount.mock.calls[0][0]).toMatchObject({ take: 50, skip: 0 });
  });
  it('counts unread for the caller only', async () => {
    const { service, repo } = make();
    repo.count.mockResolvedValue(4);
    expect(await service.getUnreadCount(5)).toEqual({ unreadCount: 4 });
    expect(repo.count.mock.calls[0][0]).toEqual({ where: { user: { id: 5 }, isRead: false } });
  });
  it('marks one read only when it belongs to the caller', async () => {
    const { service, repo } = make();
    repo.findOne.mockResolvedValue(null);
    await expect(service.markAsRead(9, 5)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne.mock.calls[0][0]).toEqual({ where: { id: 9, user: { id: 5 } } });
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('mark all read is scoped to the caller id', async () => {
    const { service, qb } = make();
    expect(await service.markAllAsRead(5)).toEqual({ updated: 3 });
    expect(qb.where.mock.calls[0][1]).toEqual({ userId: 5 });
  });
});

describe('NotificationsService device preview', () => {
  const text = 'سلمت الواجب؟ أنا مستنيك تسلم بكرة الصبح قبل الحصة';
  const sender = 'أحمد';

  it('keeps the full text in the bell and sends the phone a generic message line', async () => {
    const { service, repo, push } = make();
    await service.creatNotification(7, 5, `رسالة جديدة من ${sender}`, text, NotificationType.MESSAGE);
    // the bell: exactly what the conversation said
    expect(repo.save.mock.calls[0][0]).toMatchObject({ title: `رسالة جديدة من ${sender}`, message: text });
    // the phone: neither the text nor the sender name
    expect(push.sendToUser).toHaveBeenCalledWith(5, {
      title: 'MoCourse',
      body: 'عندك رسالة جديدة على MoCourse. افتح التطبيق تقرأها.',
      type: NotificationType.MESSAGE,
      resourceId: 7,
    });
    const sent = JSON.stringify(push.sendToUser.mock.calls[0][1]);
    expect(sent).not.toContain(text);
    expect(sent).not.toContain(sender);
  });

  it('sends the phone a generic line for a feedback message and for the platform money notices', async () => {
    const { service, push } = make();
    await service.creatNotification(3, 5, 'شكوى جديدة من طالب', 'المدرس بيتأخر في الرد', NotificationType.SYSTEM);
    await service.creatNotification(4, 5, 'مستحقات المنصة', 'عليك 850 جنيه مستحقات المنصة عن شهر نوفمبر', NotificationType.COMMISSION);
    expect(push.sendToUser.mock.calls[0][1]).toMatchObject({ title: 'MoCourse', type: NotificationType.SYSTEM });
    expect(JSON.stringify(push.sendToUser.mock.calls[0][1])).not.toContain('المدرس بيتأخر في الرد');
    expect(push.sendToUser.mock.calls[1][1]).toMatchObject({ title: 'مستحقات المنصة', type: NotificationType.COMMISSION });
    expect(JSON.stringify(push.sendToUser.mock.calls[1][1])).not.toContain('850');
  });

  it('still sends the real words for the kinds that are not private', async () => {
    const { service, push } = make();
    await service.creatNotification(2, 5, 'واجب جديد', 'المدرّس نزّل واجب «الوحدة التانية» في الكورس.', NotificationType.HOMEWORK);
    await service.creatNotification(9, 5, 'إعلان', 'المنصة هتقف للصيانة يوم الجمعة.', NotificationType.ANNOUNCEMENT);
    expect(push.sendToUser.mock.calls[0][1]).toMatchObject({ title: 'واجب جديد', body: 'المدرّس نزّل واجب «الوحدة التانية» في الكورس.' });
    expect(push.sendToUser.mock.calls[1][1]).toMatchObject({ title: 'إعلان', body: 'المنصة هتقف للصيانة يوم الجمعة.' });
  });

  it('the payload that leaves the server carries no message text and opens the thread', async () => {
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@example.com';
    // the real push service, with the network call spied: this is the bytes a phone receives
    const subs: any = {
      find: jest.fn().mockResolvedValue([
        { id: 1, userId: 5, endpoint: 'https://fcm.googleapis.com/wp/1', p256dh: 'k', auth: 'a' },
      ]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const users: any = { findOne: jest.fn().mockResolvedValue({ id: 5, role: 'student' }) };
    const push = new PushService(subs, users);
    const send = jest.spyOn(webpush, 'sendNotification').mockResolvedValue({} as any);
    const repo: any = { save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
    const service = new NotificationsService(repo, push);
    await service.creatNotification(11, 5, `رسالة جديدة من ${sender}`, text, NotificationType.MESSAGE);
    const payload = JSON.parse((send.mock.calls[0] as any[])[1]);
    expect(payload).toMatchObject({ type: 'message', resourceId: 11, url: '/messages/11' });
    expect(JSON.stringify(payload)).not.toContain(text);
    expect(JSON.stringify(payload)).not.toContain(sender);
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  });
});
