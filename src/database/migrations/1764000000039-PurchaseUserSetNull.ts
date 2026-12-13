import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Drops the foreign key from purchase."userId" to users."id" - and only that one.
 *
 * The live key may carry a name other than the one TypeORM generates today, and a key left behind would
 * still block deleting an account, so the key is found in the catalog by its exact column pair. Anything
 * else on purchase."userId" (another table, another target column, a composite key) stops the migration
 * with an error instead of being dropped: this migration knows one relation, and a surprise there means
 * someone should look before the payment link is touched.
 */
const DROP_USER_FK = `
  DO $$
  DECLARE
    src_att smallint;
    tgt_att smallint;
    unexpected int;
    c record;
  BEGIN
    SELECT attnum INTO src_att FROM pg_attribute
     WHERE attrelid = 'purchase'::regclass AND attname = 'userId' AND NOT attisdropped;
    IF src_att IS NULL THEN
      RAISE EXCEPTION 'purchase."userId" is missing: refusing to change the payment link';
    END IF;

    SELECT attnum INTO tgt_att FROM pg_attribute
     WHERE attrelid = 'users'::regclass AND attname = 'id' AND NOT attisdropped;
    IF tgt_att IS NULL THEN
      RAISE EXCEPTION 'users.id is missing: refusing to change the payment link';
    END IF;

    SELECT count(*) INTO unexpected
      FROM pg_constraint con
     WHERE con.contype = 'f'
       AND con.conrelid = 'purchase'::regclass
       AND src_att = ANY (con.conkey)
       AND NOT (con.confrelid = 'users'::regclass
                AND con.conkey = ARRAY[src_att]::smallint[]
                AND con.confkey = ARRAY[tgt_att]::smallint[]);
    IF unexpected > 0 THEN
      RAISE EXCEPTION 'purchase."userId" carries % foreign key(s) that are not purchase."userId" -> users."id": refusing to change anything', unexpected;
    END IF;

    FOR c IN
      SELECT con.conname FROM pg_constraint con
       WHERE con.contype = 'f'
         AND con.conrelid = 'purchase'::regclass
         AND con.conkey = ARRAY[src_att]::smallint[]
         AND con.confrelid = 'users'::regclass
         AND con.confkey = ARRAY[tgt_att]::smallint[]
    LOOP
      EXECUTE format('ALTER TABLE "purchase" DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END $$;
`;

/** exactly one key from purchase."userId" to users."id", with the delete rule this migration wants */
const COUNT_USER_FKS = `
  SELECT con.conname, con.confdeltype
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
   WHERE con.contype = 'f'
     AND con.conrelid = 'purchase'::regclass
     AND con.confrelid = 'users'::regclass
     AND att.attname = 'userId'
`;

/**
 * A payment record outlives the account it belongs to: accounting keeps it for 5 years, so deleting a
 * student must not be stopped by his payment rows. The row stays (amount, transfer number, dates,
 * status) and loses only the link to the person, which is what ON DELETE SET NULL does.
 *
 * Safe to run twice: the key is dropped first and the column is set nullable in place.
 */
export class PurchaseUserSetNull1764000000039 implements MigrationInterface {
  name = 'PurchaseUserSetNull1764000000039';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(DROP_USER_FK);
    await q.query(`ALTER TABLE "purchase" ALTER COLUMN "userId" DROP NOT NULL`);
    await q.query(
      `ALTER TABLE "purchase" ADD CONSTRAINT "FK_33520b6c46e1b3971c0a649d38b" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await this.expectOneKey(q, 'n');
  }

  public async down(q: QueryRunner): Promise<void> {
    // a row whose student is gone cannot get its link back, and deleting a financial record is worse than
    // keeping it unlinked: the column stays nullable, only the old delete rule comes back
    await q.query(DROP_USER_FK);
    await q.query(
      `ALTER TABLE "purchase" ADD CONSTRAINT "FK_33520b6c46e1b3971c0a649d38b" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await this.expectOneKey(q, 'a');
  }

  /** after the change the table must carry exactly one key on the pair, with the expected delete rule */
  private async expectOneKey(q: QueryRunner, deleteRule: 'n' | 'a'): Promise<void> {
    const rows: { conname: string; confdeltype: string }[] = await q.query(COUNT_USER_FKS);
    if (rows.length !== 1 || rows[0].confdeltype !== deleteRule) {
      throw new Error(
        `purchase."userId" -> users."id" ended with ${rows.length} foreign key(s) (${rows
          .map((r) => `${r.conname}:${r.confdeltype}`)
          .join(', ')}), expected exactly one with delete rule "${deleteRule}"`,
      );
    }
  }
}
