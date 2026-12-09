import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Web push: the devices that agreed to receive notifications (src/push).
 *
 * One row per browser/phone: the endpoint its push service gave us and the two keys that encrypt the
 * payload. The endpoint is unique because it identifies the device; a device that signs in with
 * another account takes its row over instead of adding a second one.
 *
 * Safe to run twice. Nothing existing is read or changed.
 */
export class WebPushSubscriptions1764000000032 implements MigrationInterface {
  name = 'WebPushSubscriptions1764000000032';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "push_subscriptions" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "endpoint" text NOT NULL,
        "p256dh" character varying(255) NOT NULL,
        "auth" character varying(64) NOT NULL,
        "userAgent" character varying(255),
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "lastSentAt" timestamptz,
        CONSTRAINT "FK_push_subscriptions_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_push_subscriptions_endpoint" ON "push_subscriptions" ("endpoint")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_push_subscriptions_user" ON "push_subscriptions" ("userId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "push_subscriptions"`);
  }
}
