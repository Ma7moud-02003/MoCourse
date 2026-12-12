import { DataSource } from 'typeorm';
import base from './data-source';
import { PurchaseUserSetNull1764000000039 } from './migrations/1764000000039-PurchaseUserSetNull';

// npm run build && npx typeorm migration:run -d dist/src/database/one-off-purchase-fk.js
// The migrations list holds this one migration only, so the run cannot touch any other pending migration.
export default new DataSource({
  ...(base.options as any),
  migrations: [PurchaseUserSetNull1764000000039],
});
