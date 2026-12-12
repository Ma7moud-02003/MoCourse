import { getMetadataArgsStorage } from 'typeorm';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { PurchaseUserSetNull1764000000022 } from './1764000000022-PurchaseUserSetNull';

describe('purchase rows outlive a deleted account', () => {
  it('sets the user link to null instead of blocking the delete', async () => {
    const run = jest.fn().mockResolvedValue([]);
    await new PurchaseUserSetNull1764000000022().up({ query: run } as any);
    const sql = run.mock.calls.map(([s]) => String(s));
    expect(sql.some((s) => /ALTER TABLE "purchase" ALTER COLUMN "userId" DROP NOT NULL/.test(s))).toBe(true);
    expect(sql.some((s) => /ON DELETE SET NULL/.test(s))).toBe(true);
    // the old rule has to go first, or the new one cannot be added under the same name
    expect(sql[0]).toMatch(/DROP CONSTRAINT IF EXISTS/);
  });

  it('keeps the entity and the migration saying the same thing', () => {
    const rel = getMetadataArgsStorage().relations.find(
      (r) => r.target === PurchaseEntity && r.propertyName === 'user',
    );
    expect(rel?.options.onDelete).toBe('SET NULL');
    expect(rel?.options.nullable).toBe(true);
  });

  it('never makes the column required again on a rollback', async () => {
    const run = jest.fn().mockResolvedValue([]);
    await new PurchaseUserSetNull1764000000022().down({ query: run } as any);
    const sql = run.mock.calls.map(([s]) => String(s));
    expect(sql.some((s) => /SET NOT NULL/.test(s))).toBe(false);
    expect(sql.some((s) => /ON DELETE NO ACTION/.test(s))).toBe(true);
  });
});
