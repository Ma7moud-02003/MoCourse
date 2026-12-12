import webpush from 'web-push';
import { PushService } from './push.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

// A real key pair, made once for the tests: web-push refuses keys that are not a valid VAPID pair.
const KEYS = webpush.generateVAPIDKeys();

const make = () => {
  const subs: any = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => x),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const users: any = { findOne: jest.fn().mockResolvedValue({ id: 5, role: UserRoles.STUDENT }) };
  return { service: new PushService(subs, users), subs, users };
};

const device = (id = 1, userId = 5) => ({
  id,
  userId,
  endpoint: `https://fcm.googleapis.com/wp/${id}`,
  p256dh: 'BPublicKeyOfTheBrowser',
  auth: 'authsecret',
  userAgent: null,
  lastSentAt: null,
});

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = KEYS.publicKey;
  process.env.VAPID_PRIVATE_KEY = KEYS.privateKey;
  process.env.VAPID_SUBJECT = 'mailto:test@example.com';
  jest.restoreAllMocks();
});

afterAll(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
});

describe('PushService', () => {
  it('is switched off, not broken, when the VAPID keys are missing', () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const { service } = make();
    expect(service.publicKey()).toEqual({ enabled: false, publicKey: null });
  });

  it('gives the browser the public key when the keys are set', () => {
    const { service } = make();
    expect(service.publicKey()).toEqual({ enabled: true, publicKey: KEYS.publicKey });
  });

  it('stores a new device for the caller', async () => {
    const { service, subs } = make();
    await service.subscribe(5, { endpoint: 'https://fcm.googleapis.com/wp/9', keys: { p256dh: 'k', auth: 'a' } }, 'Mozilla');
    expect(subs.create).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://fcm.googleapis.com/wp/9' }));
    expect(subs.save).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 5, p256dh: 'k', auth: 'a', userAgent: 'Mozilla' }),
    );
  });

  it('lets a device that another account used follow the account using it now', async () => {
    const { service, subs } = make();
    subs.findOne.mockResolvedValue(device(3, 99));
    await service.subscribe(5, { endpoint: 'https://fcm.googleapis.com/wp/3', keys: { p256dh: 'k2', auth: 'a2' } });
    expect(subs.save).toHaveBeenCalledWith(expect.objectContaining({ id: 3, userId: 5, p256dh: 'k2', auth: 'a2' }));
  });

  it('deletes only the caller\'s own device', async () => {
    const { service, subs } = make();
    await service.unsubscribe(5, ' https://fcm.googleapis.com/wp/3 ');
    expect(subs.delete).toHaveBeenCalledWith({ userId: 5, endpoint: 'https://fcm.googleapis.com/wp/3' });
  });

  it('sends to every device of the user and counts the accepted ones', async () => {
    const { service, subs } = make();
    subs.find.mockResolvedValue([device(1), device(2)]);
    const send = jest.spyOn(webpush, 'sendNotification').mockResolvedValue({} as any);
    const result = await service.sendToUser(5, { title: 't', body: 'b', type: 'course', resourceId: 7 });
    expect(result).toEqual({ sent: 2, removed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    const payload = JSON.parse((send.mock.calls[0] as any[])[1]);
    expect(payload).toMatchObject({ title: 't', body: 'b', url: '/courses/7' });
  });

  it('forgets a device the push service says is gone (410) and keeps the rest', async () => {
    const { service, subs } = make();
    subs.find.mockResolvedValue([device(1), device(2)]);
    jest
      .spyOn(webpush, 'sendNotification')
      .mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }))
      .mockResolvedValueOnce({} as any);
    const result = await service.sendToUser(5, { title: 't', body: 'b' });
    expect(result).toEqual({ sent: 1, removed: 1 });
    expect(subs.delete).toHaveBeenCalledWith({ id: 1 });
  });

  it('never throws at the action that caused the notification', async () => {
    const { service, subs } = make();
    subs.find.mockRejectedValue(new Error('database is down'));
    await expect(service.sendToUser(5, { title: 't', body: 'b' })).resolves.toEqual({ sent: 0, removed: 0 });
  });

  it('sends nothing, and says why, when there are no keys', async () => {
    const { service, subs } = make();
    subs.find.mockResolvedValue([device(1)]);
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    const send = jest.spyOn(webpush, 'sendNotification');
    expect(await service.sendToUser(5, { title: 't', body: 'b' })).toEqual({ sent: 0, removed: 0, skipped: 'no-keys' });
    expect(send).not.toHaveBeenCalled();
  });

  it('opens the page that explains the notification, by type and role', async () => {
    const { service, users } = make();
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'certificate', resourceId: 4 })).toBe('/certificates/4');
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'message', resourceId: 9 })).toBe('/messages/9');
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'purchase', resourceId: 2 })).toBe('/courses/2');
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'homework', resourceId: 3 })).toBe('/notifications');
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'commission', resourceId: 4 })).toBe('/teacher/commission');
    users.findOne.mockResolvedValue({ id: 5, role: UserRoles.INSTRACTOR });
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'purchase', resourceId: 2 })).toBe('/teacher');
    expect(await service.urlFor(5, { title: 't', body: 'b', type: 'system', resourceId: 1 })).toBe('/teacher/feedback');
  });
});
