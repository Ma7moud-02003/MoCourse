import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';

// These tests write fixtures. Run against a fresh, migrated, local test database only.
describe('Account deletion (PostgreSQL)', () => {
  let app: INestApplication | undefined;
  let db: DataSource;
  const password = 'disposable-test-password';
  const oldEnv = process.env.NODE_ENV;

  beforeAll(async () => {
    const host = process.env.DB_HOST;
    if (
      process.env.DB_DATABASE !== 'mocourse_account_delete_test' ||
      !host ||
      !(host === '127.0.0.1' || host.startsWith('/'))
    ) {
      throw new Error(
        'Use a local, migrated mocourse_account_delete_test database.',
      );
    }
    // Use the same schema mode as Vercel. Do not let TypeORM create or repair the test schema.
    process.env.NODE_ENV = 'production';
    const { AppModule } = require('../dist/src/app.module');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    db = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
    process.env.NODE_ENV = oldEnv;
  });

  async function student() {
    const phone = `015${randomInt(10_000_000, 100_000_000)}`;
    const response = await request(app!.getHttpServer())
      .post('/api/user/auth/register')
      .send({
        firstName: 'Account',
        secondName: 'Deletion',
        thirdName: 'Test',
        fourthName: 'Student',
        phone,
        guardianPhone: '01500000001',
        password,
      })
      .expect(201);
    expect(response.body.token).toEqual(expect.any(String));
    const [{ id }] = await db.query('SELECT id FROM users WHERE phone = $1', [
      `+20${phone.slice(1)}`,
    ]);
    return { id, phone, token: response.body.token as string };
  }

  function remove(token: string) {
    return request(app!.getHttpServer())
      .delete('/api/user/delete')
      .auth(token, { type: 'bearer' })
      .send({ password });
  }

  function login(phone: string) {
    return request(app!.getHttpServer())
      .post('/api/user/auth/login')
      .send({ identifier: phone, password });
  }

  it('deletes a fresh student and rejects a subsequent login with the same password', async () => {
    const { id, phone, token } = await student();
    await login(phone).expect(200);
    await remove(token).expect(200, { message: 'User Deleted Successfully' });
    expect(await db.query('SELECT id FROM users WHERE id = $1', [id])).toEqual(
      [],
    );
    const response = await login(phone).expect(400);
    expect(response.body).not.toHaveProperty('token');
  });

  it('detaches course and book transfers, preserves their proofs, and removes notifications', async () => {
    const { id, token } = await student();
    const [{ id: courseId }] = await db.query(`
      INSERT INTO courses (title, price, covers, "publicId")
      VALUES ('Deletion fixture', 125, '{}', 'deletion-fixture') RETURNING id
    `);
    const [{ id: teacherId }] = await db.query(`
      INSERT INTO users ("fullName", password, role) VALUES ('Fixture Teacher', 'unused', 'Instructor') RETURNING id
    `);
    const [{ id: bookId }] = await db.query(
      `
      INSERT INTO books (title, "pdfUrl", "pdfPublicId", "teacherId")
      VALUES ('Deletion fixture book', 'fixture.pdf', $2, $1) RETURNING id
    `,
      [teacherId, `deletion-fixture-book-${id}`],
    );
    const [{ id: purchaseId }] = await db.query(
      `
      INSERT INTO purchase ("userId", "courseId", amount, status, "transactionId", thumbnail, "publicId")
      VALUES ($1, $2, 125, 'WAITING_APPROVAL', 'course-reference', 'course-image', 'course-proof') RETURNING id
    `,
      [id, courseId],
    );
    const [{ id: bookPurchaseId }] = await db.query(
      `
      INSERT INTO book_purchase ("userId", "bookId", amount, status, "transactionId", thumbnail, "publicId")
      VALUES ($1, $2, 75, 'PAID', 'book-reference', 'book-image', 'book-proof') RETURNING id
    `,
      [id, bookId],
    );
    const [{ id: notificationId }] = await db.query(
      `
      INSERT INTO notification_entity ("userId", title, message, type)
      VALUES ($1, 'Fixture', 'Fixture', 'system') RETURNING id
    `,
      [id],
    );

    await remove(token).expect(200);
    expect(await db.query('SELECT id FROM users WHERE id = $1', [id])).toEqual(
      [],
    );
    expect(
      await db.query('SELECT id FROM notification_entity WHERE id = $1', [
        notificationId,
      ]),
    ).toEqual([]);
    const [purchase] = await db.query('SELECT * FROM purchase WHERE id = $1', [
      purchaseId,
    ]);
    expect(purchase).toMatchObject({
      userId: null,
      status: 'FAILED',
      amount: 125,
      transactionId: 'course-reference',
      thumbnail: 'course-image',
      publicId: 'course-proof',
    });
    const [bookPurchase] = await db.query(
      'SELECT * FROM book_purchase WHERE id = $1',
      [bookPurchaseId],
    );
    expect(bookPurchase).toMatchObject({
      userId: null,
      status: 'PAID',
      amount: 75,
      transactionId: 'book-reference',
      thumbnail: 'book-image',
      publicId: 'book-proof',
    });
  });

  it('returns a conflict for an enrollment and rolls back changes to pending transfers', async () => {
    const { id, phone, token } = await student();
    const [{ id: courseId }] = await db.query(`
      INSERT INTO courses (title, price, covers, "publicId")
      VALUES ('Enrollment fixture', 50, '{}', 'enrollment-fixture') RETURNING id
    `);
    await db.query(
      'INSERT INTO enrollments ("userId", "courseId") VALUES ($1, $2)',
      [id, courseId],
    );
    const [{ id: purchaseId }] = await db.query(
      `
      INSERT INTO purchase ("userId", "courseId", amount, status)
      VALUES ($1, $2, 50, 'WAITING_APPROVAL') RETURNING id
    `,
      [id, courseId],
    );

    await remove(token).expect(409);
    await login(phone).expect(200);
    expect(
      await db.query('SELECT "userId", status FROM purchase WHERE id = $1', [
        purchaseId,
      ]),
    ).toEqual([{ userId: id, status: 'WAITING_APPROVAL' }]);
  });
});
