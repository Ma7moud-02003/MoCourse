# Web push notifications (and the teacher's monthly reminder)

The phone notification that arrives while the site is closed: a student hears that his transfer was
accepted, a teacher hears that a solution was handed in, and a teacher is reminded a few days before
his monthly platform invoice is due.

There is **no student renewal reminder**: a student buys a course or a unit once and keeps it
(`enrollments` has no end date). The only monthly cycle on the platform is what a teacher owes the
platform, so that is the only thing that reminds.

## How it works

1. The browser subscribes at its own push service and gives us an endpoint plus two keys.
2. The keys that sign our side (VAPID) live in the environment, never in the repo.
3. Every in-app notification (`NotificationsService.creatNotification`) is also pushed to that user's
   devices. The bell keeps the full text; the phone gets `devicePreview(type, title, message)` instead
   (see the next section).
4. The service worker `public/sw.js` in the frontend shows it and opens the right page when tapped.

## What the phone is allowed to show

A push notification is drawn on a locked phone and on shared screens, so the private kinds never carry
their text there (`src/notifications/device-preview.ts`):

| type | bell (in the app, behind the login) | phone |
| --- | --- | --- |
| `message` | `رسالة جديدة من <name>` + the message text | `MoCourse` / `عندك رسالة جديدة على MoCourse. افتح التطبيق تقرأها.` |
| `system` | the complaint or the admin's answer, with its text | `MoCourse` / `عندك تحديث في MoCourse. افتح التطبيق تشوف التفاصيل.` |
| `commission` | the amount and the due date | `مستحقات المنصة` / `المستحقات قرّبت. افتح صفحة "مستحقات المنصة" تشوف التفاصيل.` |
| everything else | course titles, homework titles, announcements | sent as written |

The tap still opens the same page: a message opens `/messages/<conversationId>` (the authenticated
thread), a commission reminder opens `/teacher/commission`.

## Endpoints (`/api/push`, logged in, own devices only)

| Route | What it does |
| --- | --- |
| `GET /api/push/key` | `{ enabled, publicKey }`. `enabled=false` means push is off on this server. |
| `POST /api/push/subscribe` | `{ endpoint, keys: { p256dh, auth } }` from the browser after the user allowed notifications |
| `DELETE /api/push/subscribe` | `{ endpoint }`, the user turned them off on that device |
| `POST /api/push/test` | one notification to the caller's own devices ("جرّب إشعار") |

No route takes a user id: the id always comes from the token, so nobody can subscribe or unsubscribe
a device of another account. A browser that signs in with another account takes its row over
(`push_subscriptions.endpoint` is unique).

## Environment

| Variable | What it is |
| --- | --- |
| `VAPID_PUBLIC_KEY` | the public half of the key pair; also handed to the browser |
| `VAPID_PRIVATE_KEY` | the private half; never leaves the server |
| `VAPID_SUBJECT` | `mailto:` of the platform account (defaults to mocourseplatform@gmail.com) |
| `CRON_SECRET` | the shared secret Vercel sends to the daily cron job |

With the two keys missing, everything answers `enabled: false` and the app behaves exactly as before.
Generate a pair once with `npx web-push generate-vapid-keys`; changing the pair invalidates every
device that already subscribed (they resubscribe the next time the user opens the page).

## The daily reminder (teacher's monthly dues)

`GET /api/cron/invoice-reminder`, scheduled in `vercel.json` at `0 6 * * *` (Vercel runs cron in UTC,
so ~8am Cairo). Vercel sends `Authorization: Bearer $CRON_SECRET`; with `CRON_SECRET` missing the route
answers 503 instead of running unauthenticated.

- Does nothing while `COMMISSION_ENABLED` is not `true`.
- Never creates or recalculates an invoice: the month-end run is still the admin's
  (`POST /api/admin/commission/run`). No invoice, no reminder.
- Reminds about invoices that are still `PENDING` and fall due within `COMMISSION_REMINDER_DAYS` (3).
- Writes `commission_invoices.remindedAt`, and skips anything reminded in the last
  `COMMISSION_REMINDER_QUIET_HOURS` (20), so a re-run never repeats itself.

Vercel Hobby limits: 100 cron jobs per project, minimum interval once a day, and the run can start up
to 59 minutes late. That is enough for a daily reminder; a minute-accurate schedule needs Pro.

## The iPhone rule (the UI says it in Arabic)

Safari delivers web push **only after the site is added to the home screen** (iOS 16.4+). In a normal
Safari tab `PushManager` does not exist at all. So the notifications page shows the steps
(share → إضافة إلى الشاشة الرئيسية → open from the icon → enable) instead of an enable button.

## Deploy

Migration `1764000000033-WebPushSubscriptions` creates `push_subscriptions`.
Migration `1764000000034-CommissionReminder` adds the `commission` value to
`notification_entity_type_enum` and `commission_invoices.remindedAt`. Run `npm run migration:run`
before the new code starts (production does not sync).
