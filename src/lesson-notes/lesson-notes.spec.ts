import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LessonNotesService, MAX_NOTES_PER_LESSON, cleanBody } from './lesson-notes.service';
import { LessonNoteEntity } from './lesson-note.entity';

function makeRepo(rows: Partial<LessonNoteEntity>[] = []) {
  let id = 100;
  const store = [...rows] as LessonNoteEntity[];
  return {
    store,
    find: jest.fn(async ({ where }) => store.filter((n) => n.userId === where.userId && n.lessonId === where.lessonId)),
    count: jest.fn(async ({ where }) => store.filter((n) => n.userId === where.userId && n.lessonId === where.lessonId).length),
    findOne: jest.fn(async ({ where }) => store.find((n) => n.id === where.id && n.userId === where.userId) ?? null),
    create: jest.fn((v) => v),
    save: jest.fn(async (v) => {
      if (!v.id) {
        v.id = ++id;
        v.createdAt = new Date();
        store.push(v);
      }
      v.updatedAt = new Date();
      return v;
    }),
    delete: jest.fn(async ({ id: rid }) => {
      const i = store.findIndex((n) => n.id === rid);
      if (i >= 0) store.splice(i, 1);
    }),
  };
}

const note = (over: Partial<LessonNoteEntity>): Partial<LessonNoteEntity> => ({
  id: 1, userId: 5, lessonId: 10, body: 'x', second: null, createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-01T10:00:00Z'), ...over,
});

function service(repo: ReturnType<typeof makeRepo>, enrolled = true) {
  const progress = { verifyStudentEnrollment: jest.fn(async () => enrolled) };
  return { svc: new LessonNotesService(repo as never, progress as never, { query: jest.fn() } as never), progress };
}

describe('writing a note', () => {
  it('keeps the text without the spaces around it', async () => {
    const repo = makeRepo();
    const { svc } = service(repo);
    const saved = await svc.create(10, 5, '  مهم: القانون التاني  ', 75);
    expect(saved.body).toBe('مهم: القانون التاني');
    expect(saved.second).toBe(75);
    expect(saved.lessonId).toBe(10);
  });

  it('a note on a pdf has no second', async () => {
    const { svc } = service(makeRepo());
    expect((await svc.create(10, 5, 'ملاحظة')).second).toBeNull();
  });

  it('refuses a note of only spaces', () => {
    expect(() => cleanBody('   ')).toThrow(BadRequestException);
  });

  it('refuses a student who is not in the course', async () => {
    const repo = makeRepo();
    const { svc } = service(repo, false);
    await expect(svc.create(10, 5, 'x')).rejects.toThrow(ForbiddenException);
    await expect(svc.forLesson(10, 5)).rejects.toThrow(ForbiddenException);
    expect(repo.store).toHaveLength(0);
  });

  it('stops at the limit per lesson', async () => {
    const rows = Array.from({ length: MAX_NOTES_PER_LESSON }, (_, i) => note({ id: i + 1 }));
    const { svc } = service(makeRepo(rows));
    await expect(svc.create(10, 5, 'one more')).rejects.toThrow(BadRequestException);
  });
});

describe('reading notes', () => {
  it('timed notes come first in video order, then the plain ones in writing order', async () => {
    const repo = makeRepo([
      note({ id: 1, second: null, body: 'plain-1' }),
      note({ id: 2, second: 300, body: 'late' }),
      note({ id: 3, second: 20, body: 'early' }),
      note({ id: 4, second: null, body: 'plain-2' }),
    ]);
    const { svc } = service(repo);
    expect((await svc.forLesson(10, 5)).map((n) => n.body)).toEqual(['early', 'late', 'plain-1', 'plain-2']);
  });

  it('never returns another student\'s notes', async () => {
    const repo = makeRepo([note({ id: 1, userId: 6, body: 'his' }), note({ id: 2, userId: 5, body: 'mine' })]);
    const { svc } = service(repo);
    expect((await svc.forLesson(10, 5)).map((n) => n.body)).toEqual(['mine']);
  });
});

describe('editing and deleting', () => {
  it('the owner can edit and delete', async () => {
    const repo = makeRepo([note({ id: 1 })]);
    const { svc } = service(repo);
    expect((await svc.update(1, 5, ' جديد ')).body).toBe('جديد');
    expect(await svc.remove(1, 5)).toEqual({ deleted: true });
    expect(repo.store).toHaveLength(0);
  });

  it('someone else\'s note is reported as missing, and stays', async () => {
    const repo = makeRepo([note({ id: 1, userId: 6 })]);
    const { svc } = service(repo);
    await expect(svc.update(1, 5, 'x')).rejects.toThrow(NotFoundException);
    await expect(svc.remove(1, 5)).rejects.toThrow(NotFoundException);
    expect(repo.store).toHaveLength(1);
  });
});
