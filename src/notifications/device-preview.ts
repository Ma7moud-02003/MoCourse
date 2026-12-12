import { NotificationType } from 'src/utils/enums/notification.enum';

/** What the phone is allowed to show for one notification. */
export type DevicePreview = { title: string; body: string };

/**
 * The words a phone shows for a notification whose real text is private.
 *
 * The bell inside the app keeps the full text: it is behind the login, on the user's own screen. A push
 * notification is different: it is drawn on a locked phone, on a lock screen, on a shared tablet. So for
 * the kinds that carry somebody's private words or the teacher's money, the phone gets the kind of the
 * notification only, and the text waits behind the login when the notification is tapped.
 *
 * The url is untouched: a message still opens its own thread, a commission reminder still opens
 * "مستحقات المنصة".
 */
const PRIVATE: Partial<Record<NotificationType, DevicePreview>> = {
  // a teacher's or a student's own message: no message text, no sender name
  [NotificationType.MESSAGE]: {
    title: 'MoCourse',
    body: 'عندك رسالة جديدة على MoCourse. افتح التطبيق تقرأها.',
  },
  // a complaint, a suggestion, the admin's answer to one, and the platform's money notices
  [NotificationType.SYSTEM]: {
    title: 'MoCourse',
    body: 'عندك تحديث في MoCourse. افتح التطبيق تشوف التفاصيل.',
  },
  // what the teacher owes the platform: the amount stays in the app
  [NotificationType.COMMISSION]: {
    title: 'مستحقات المنصة',
    body: 'المستحقات قرّبت. افتح صفحة "مستحقات المنصة" تشوف التفاصيل.',
  },
};

/**
 * The title and body to put on the phone: the private kinds get the fixed words above, everything else
 * (a course title, a homework title, an admin's announcement) is sent as it is.
 */
export function devicePreview(type: NotificationType, title: string, body: string): DevicePreview {
  return PRIVATE[type] ?? { title, body };
}
