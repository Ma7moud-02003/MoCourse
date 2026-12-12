import { getMetadataArgsStorage } from 'typeorm';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { PurchaseUserSetNull1764000000039 } from './1764000000039-PurchaseUserSetNull';

describe('purchase rows outlive a deleted account', () => {
  it('sets the user link to null instead of blocking the delete', async () => {
    const run = jest.fn().mockResolvedValue([{ conname: 'FK_33520b6c46e1b3971c0a649d38b', confdeltype: 'n' }]);
    await new PurchaseUserSetNull1764000000039().up({ query: run } as any);
    const sql = run.mock.calls.map(([s]) => String(s));
    expect(sql.some((s) => /ALTER TABLE "purchase" ALTER COLUMN "userId" DROP NOT NULL/.test(s))).toBe(true);
    expect(sql.some((s) => /ON DELETE SET NULL/.test(s))).toBe(true);
    // the key is found by its exact column pair, and anything unexpected stops the migration
    expect(sql[0]).toMatch(/pg_constraint/);
    expect(sql[0]).toMatch(/refusing to change/);
  });

  it('refuses to finish when the table does not end with exactly one key on the pair', async () => {
    const run = jest.fn().mockResolvedValue([]);
    await expect(new PurchaseUserSetNull1764000000039().up({ query: run } as any)).rejects.toThrow(
      /expected exactly one/,
    );
  });

  it('keeps the entity and the migration saying the same thing', () => {
    const rel = getMetadataArgsStorage().relations.find(
      (r) => r.target === PurchaseEntity && r.propertyName === 'user',
    );
    expect(rel?.options.onDelete).toBe('SET NULL');
    expect(rel?.options.nullable).toBe(true);
  });

  it('never makes the column required again on a rollback', async () => {
    const run = jest.fn().mockResolvedValue([{ conname: 'FK_33520b6c46e1b3971c0a649d38b', confdeltype: 'a' }]);
    await new PurchaseUserSetNull1764000000039().down({ query: run } as any);
    const sql = run.mock.calls.map(([s]) => String(s));
    expect(sql.some((s) => /SET NOT NULL/.test(s))).toBe(false);
    expect(sql.some((s) => /ON DELETE NO ACTION/.test(s))).toBe(true);
  });
});
