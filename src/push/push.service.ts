import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import webpush from 'web-push';
import { PushSubscriptionEntity } from './push-subscription.entity';
import { SubscribePushDto } from './push.dto';
import { UserEntity } from 'src/User/user.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';

/** What a phone shows when the notification arrives. */
export type PushPayload = {
  title: string;
  body: string;
  /** the in-app notification type, so the phone can open the right page */
  type?: string;
  resourceId?: number | null;
  /** set by the caller when it knows better than urlFor() */
  url?: string;
};

export type PushResult = { sent: number; removed: number; skipped?: string };

/**
 * Web push: the notification that reaches the student's or teacher's phone while the site is closed.
 *
 * How it works: the browser subscribes at its own push service (Chrome, Safari, ...) and gives us an
 * endpoint plus two keys. We encrypt the text with those keys and POST it to the endpoint; the push
 * service wakes that browser, the service worker in `public/sw.js` shows the notification.
 *
 * The keys that sign our side of this (VAPID) come from the environment:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (a mailto: or an https: address)
 * With no keys set, everything here answers "not configured" and the app keeps working as before.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private vapidReady = false;
  private vapidTried = false;

  constructor(
    @InjectRepository(PushSubscriptionEntity)
    private readonly subs: Repository<PushSubscriptionEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
  ) {}

  /** The public key the browser needs to subscribe, and whether push is switched on at all. */
  public publicKey(): { enabled: boolean; publicKey: string | null } {
    const enabled = this.configureVapid();
    return { enabled, publicKey: enabled ? String(process.env.VAPID_PUBLIC_KEY).trim() : null };
  }

  /** Stores (or refreshes) the subscription of one device for the logged-in user. */
  public async subscribe(userId: number, dto: SubscribePushDto, userAgent?: string): Promise<{ ok: true }> {
    const endpoint = dto.endpoint.trim();
    const existing = await this.subs.findOne({ where: { endpoint } });
    const row = existing ?? this.subs.create({ endpoint });
    // the same browser signed in with another account: the row follows the account that is using it now
    row.userId = userId;
    row.p256dh = dto.keys.p256dh.trim();
    row.auth = dto.keys.auth.trim();
    row.userAgent = (userAgent ?? '').slice(0, 255) || null;
    await this.subs.save(row);
    return { ok: true };
  }

  /** Forgets one device of the logged-in user. A device of somebody else is simply not found. */
  public async unsubscribe(userId: number, endpoint: string): Promise<{ ok: true }> {
    await this.subs.delete({ userId, endpoint: endpoint.trim() });
    return { ok: true };
  }

  /** How many devices this user has (used by the app to say whether the phone is connected). */
  public async countFor(userId: number): Promise<number> {
    return this.subs.count({ where: { userId } });
  }

  /**
   * Sends one notification to every device of one user.
   * Never throws: a notification that cannot be delivered must not break the action that caused it.
   */
  public async sendToUser(userId: number, payload: PushPayload): Promise<PushResult> {
    if (!userId) return { sent: 0, removed: 0 };
    let rows: PushSubscriptionEntity[];
    try {
      rows = await this.subs.find({ where: { userId } });
    } catch (err) {
      this.logger.warn(`push: could not read subscriptions of user ${userId}: ${String(err)}`);
      return { sent: 0, removed: 0 };
    }
    if (!rows.length) return { sent: 0, removed: 0 };
    if (!this.configureVapid()) {
      this.logger.warn('push: VAPID keys are not set, nothing sent');
      return { sent: 0, removed: 0, skipped: 'no-keys' };
    }

    const url = payload.url ?? (await this.urlFor(userId, payload));
    const body = JSON.stringify({
      title: payload.title,
      body: payload.body,
      type: payload.type ?? 'system',
      resourceId: payload.resourceId ?? null,
      url,
    });

    let sent = 0;
    let removed = 0;
    for (const row of rows) {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          body,
          { TTL: 60 * 60 * 24 },
        );
        sent++;
        await this.subs.update({ id: row.id }, { lastSentAt: new Date() }).catch(() => undefined);
      } catch (err) {
        const status = Number((err as { statusCode?: number })?.statusCode ?? 0);
        // 404/410: that browser is gone (app uninstalled, notifications reset). Keep the table clean.
        if (status === 404 || status === 410) {
          await this.subs.delete({ id: row.id }).catch(() => undefined);
          removed++;
        } else {
          this.logger.warn(`push: device ${row.id} of user ${userId} failed (${status || 'no status'}): ${String(err)}`);
        }
      }
    }
    return { sent, removed };
  }

  /** The "جرّب إشعار" button: one notification to the caller's own devices only. */
  public async sendTest(userId: number): Promise<PushResult> {
    return this.sendToUser(userId, {
      title: 'MoCourse',
      body: 'الإشعارات شغالة على الجهاز ده. هنبعتلك هنا أول ما يحصل حاجة تخصك.',
      type: 'system',
      url: '/notifications',
    });
  }

  /**
   * Where the notification opens. The same rules as the bell's list (notifications.ts in the frontend),
   * so tapping the notification lands on the page that explains it. Unknown = the notifications page.
   */
  public async urlFor(userId: number, payload: PushPayload): Promise<string> {
    const type = payload.type ?? 'system';
    const id = payload.resourceId ?? null;
    const user = await this.users.findOne({ where: { id: userId }, select: ['id', 'role'] }).catch(() => null);
    const role = user?.role;
    if (type === 'certificate' && id) return `/certificates/${id}`;
    if (type === 'commission') return '/teacher/commission';
    if (type === 'message' && id) return `/messages/${id}`;
    if (type === 'system' && id) {
      if (role === UserRoles.INSTRACTOR) return '/teacher/feedback';
      if (role === UserRoles.ADMIN) return '/admin/feedback';
      return '/feedback';
    }
    if (type === 'purchase' && role !== UserRoles.STUDENT) return '/teacher';
    if ((type === 'purchase' || type === 'enrollment' || type === 'course') && id) return `/courses/${id}`;
    return '/notifications';
  }

  /** Sets the VAPID details once per process. False = push is not configured on this server. */
  private configureVapid(): boolean {
    if (this.vapidTried) return this.vapidReady;
    this.vapidTried = true;
    const publicKey = String(process.env.VAPID_PUBLIC_KEY ?? '').trim();
    const privateKey = String(process.env.VAPID_PRIVATE_KEY ?? '').trim();
    const subject = String(process.env.VAPID_SUBJECT ?? '').trim() || 'mailto:mocourseplatform@gmail.com';
    if (!publicKey || !privateKey) return false;
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.vapidReady = true;
    } catch (err) {
      this.logger.error(`push: VAPID keys are not valid: ${String(err)}`);
      this.vapidReady = false;
    }
    return this.vapidReady;
  }
}
