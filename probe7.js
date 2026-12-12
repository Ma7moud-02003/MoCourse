require('/tmp/be/node_modules/reflect-metadata');
const { DataSource, EntitySchema } = require('/tmp/be/node_modules/typeorm');
const book = new EntitySchema({ name: 'Bk', tableName: 'books', columns: { id: { type: Number, primary: true }, teacherId: { type: Number }, title: { type: String } } });
const user = new EntitySchema({ name: 'Us', tableName: 'users', columns: { id: { type: Number, primary: true }, fullName: { type: String, nullable: true }, email: { type: String, nullable: true } } });
const bp = new EntitySchema({ name: 'Bp', tableName: 'book_purchase', columns: {
  id: { type: Number, primary: true }, amount: { type: Number }, status: { type: String }, bookId: { type: Number }, userId: { type: Number, nullable: true } },
  relations: {
    book: { type: 'many-to-one', target: 'Bk', joinColumn: { name: 'bookId' } },
    user: { type: 'many-to-one', target: 'Us', joinColumn: { name: 'userId' }, nullable: true },
  } });
const ds = new DataSource({ type: 'postgres', host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  ssl: { rejectUnauthorized: false }, synchronize: false, entities: [book, user, bp] });
(async () => {
  await ds.initialize();
  for (const [label, opts] of [
    ['findOne book+user', { where: { book: { id: 9 }, user: { id: 20 } } }],
    ['findOne book+status', { where: { book: { id: 9 }, status: 'WAITING_APPROVAL' } }],
  ]) {
    try { const r = await ds.getRepository('Bp').findOne(opts); console.log(label, 'OK', r === null ? 'null' : 'row'); }
    catch (e) { console.log(label, 'ERROR', e.constructor.name, String(e.message).slice(0, 250)); }
  }
  await ds.destroy();
})().catch((e) => { console.log('INIT', String(e.message).slice(0, 250)); process.exit(1); });
