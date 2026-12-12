require('/tmp/be/node_modules/reflect-metadata');
const { execSync } = require('child_process');
const { DataSource } = require('/tmp/be/node_modules/typeorm');
const files = execSync("find /tmp/be/dist/src -name '*.entity.js'").toString().trim().split('\n');
const entities = [];
for (const f of files) {
  for (const v of Object.values(require(f))) if (typeof v === 'function' && /Entity$/.test(v.name)) entities.push(v);
}
console.log('entities loaded:', entities.length);
const ds = new DataSource({ type: 'postgres', host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  ssl: { rejectUnauthorized: false }, synchronize: false, entities });
(async () => {
  await ds.initialize();
  const { BookPurchaseEntity } = require('/tmp/be/dist/src/books/book-purchase.entity.js');
  try {
    const rows = await ds.getRepository(BookPurchaseEntity).find({
      where: { book: { teacherId: 999999 }, status: 'WAITING_APPROVAL' },
      relations: { book: true, user: true }, order: { id: 'DESC' } });
    console.log('FIND OK rows', rows.length);
  } catch (e) { console.log('FIND ERROR', e.constructor.name, String(e.message).slice(0, 500)); }
  await ds.destroy();
})().catch((e) => { console.log('INIT', String(e.message).slice(0, 300)); process.exit(1); });
