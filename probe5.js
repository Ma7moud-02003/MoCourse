require('/tmp/be/node_modules/reflect-metadata');
const { execSync } = require('child_process');
const { DataSource } = require('/tmp/be/node_modules/typeorm');
const files = execSync("find /tmp/be/dist/src -name '*.entity.js'").toString().trim().split('\n');
const entities = [];
for (const f of files) for (const v of Object.values(require(f))) if (typeof v === 'function' && v.prototype) entities.push(v);
const ds = new DataSource({ type: 'postgres', host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  ssl: { rejectUnauthorized: false }, synchronize: false, entities });
(async () => {
  await ds.initialize();
  const { BookPurchaseEntity } = require('/tmp/be/dist/src/books/book-purchase.entity.js');
  for (const q of [
    ['find by book+user', { where: { book: { id: 9 }, user: { id: 20 } } }],
    ['find by book+status', { where: { book: { teacherId: 3 }, status: 'WAITING_APPROVAL' } }],
  ]) {
    try { const r = await ds.getRepository(BookPurchaseEntity).find(q[1]); console.log(q[0], 'OK', r.length); }
    catch (e) { console.log(q[0], 'ERROR', e.constructor.name, String(e.message).slice(0, 300)); }
  }
  await ds.destroy();
})().catch((e) => { console.log('INIT', String(e.message).slice(0, 250)); process.exit(1); });
