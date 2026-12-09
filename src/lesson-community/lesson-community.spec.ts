import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { LessonCommunityService, displayName } from './lesson-community.service';

describe('displayName', () => {
  it('shows a student as a first name and an initial, and the staff in full', () => {
    expect(displayName('أحمد محمد سيد', false)).toBe('أحمد مس.');
    expect(displayName('منى', false)).toBe('منى');
    expect(displayName('أ. أحمد سمير', true)).toBe('أ. أحمد سمير');
    expect(displayName(null, false)).toBe('طالب');
    expect(displayName('', true)).toBe('المدرّس');
  });
});

// one course: teacher 5, assistant 6, enrolled student 7, a stranger 8
const accessRow = { courseId: 3, teacherId: 5, enrolled: true, assistant: false };

function setup(opts: { access?: any[]; rows?: any[]; mine?: any[]; count?: number; found?: any } = {}) {
  const db: any = {
    query: jest.fn(async (sql: string) => {
      if (/FROM lessons l/.test(sql)) return opts.access ?? [accessRow];
      if (/lesson_questions q/.test(sql)) return opts.rows ?? [];
      return opts.mine ?? [];
    }),
  };
  const repo: any = {
    count: jest.fn(async () => opts.count ?? 0),
    save: jest.fn(async (r: any) => ({ id: 11, createdAt: new Date(), ...r })),
    create: jest.fn((r: any) => r),
    findOne: jest.fn(async () => opts.found ?? null),
    manager: { transaction: jest.fn(async (fn: any) => fn({ delete: jest.fn(async () => undefined) })) },
  };
  return { svc: new LessonCommunityService(repo, db), repo, db };
}

describe('LessonCommunityService.forLesson', () => {
  it('puts every answer under its question, newest last', async () => {
    const at = (m: number) => new Date(2026, 11, 9, 20, m);
    const rows = [
      { id: 1, body: 'سؤال', parentId: null, createdAt: at(1), userId: 7, fullName: 'أحمد محمد', isAssistant: false },
      { id: 2, body: 'رد المدرس', parentId: 1, createdAt: at(2), userId: 5, fullName: 'أ. أحمد سمير', isAssistant: false },
      { id: 3, body: 'رد زميل', parentId: 1, createdAt: at(3), userId: 9, fullName: 'منى إبراهيم', isAssistant: false },
      { id: 4, body: 'سؤال تاني', parentId: null, createdAt: at(4), userId: 7, fullName: 'أحمد محمد', isAssistant: false },
      { id: 5, body: 'رد يتيم', parentId: 99, createdAt: at(5), userId: 7, fullName: 'أحمد محمد', isAssistant: false },
    ];
    const { svc } = setup({ rows });
    const r = await svc.forLesson(10, 7);
    expect(r.questions.map((q) => q.id)).toEqual([1, 4]);
    expect(r.questions[0].answers.map((a) => a.body)).toEqual(['رد المدرس', 'رد زميل']);
    expect(r.questions[0].answers[0].authorRole).toBe('teacher');
    expect(r.questions[0].answers[1].authorName).toBe('منى إ.');
    expect(r.questions[0].mine).toBe(true);
    expect(r.canModerate).toBe(false);
  });

  it('refuses a student who is not in the course, and a lesson that is not there', async () => {
    const outsider = setup({ access: [{ ...accessRow, enrolled: false }] });
    await expect(outsider.svc.forLesson(10, 8)).rejects.toBeInstanceOf(ForbiddenException);
    const missing = setup({ access: [] });
    await expect(missing.svc.forLesson(10, 7)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets the teacher moderate his course', async () => {
    const { svc } = setup({ access: [{ ...accessRow, enrolled: false }], rows: [] });
    const r = await svc.forLesson(10, 5);
    expect(r.canModerate).toBe(true);
  });
});

describe('LessonCommunityService.ask', () => {
  it('saves the question on the lesson and its course', async () => {
    const { svc, repo } = setup();
    const r: any = await svc.ask(10, 7, UserRoles.STUDENT, '  إزاي أحل السؤال ده؟  ');
    expect(r.body).toBe('إزاي أحل السؤال ده؟');
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ lessonId: 10, courseId: 3, userId: 7, parentId: null }));
  });

  it('refuses an empty question and one student asking too many', async () => {
    await expect(setup().svc.ask(10, 7, UserRoles.STUDENT, '   ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ count: 20 }).svc.ask(10, 7, UserRoles.STUDENT, 'سؤال')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('LessonCommunityService.answer', () => {
  it('refuses an answer to a question that does not exist', async () => {
    await expect(setup().svc.answer(99, 7, UserRoles.STUDENT, 'رد')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('LessonCommunityService.remove', () => {
  it('lets the writer delete his own message and refuses a stranger', async () => {
    const found = { id: 1, lessonId: 10, userId: 7 };
    await expect(setup({ found }).svc.remove(1, 8, UserRoles.STUDENT)).rejects.toBeInstanceOf(ForbiddenException);
    const ok = await setup({ found }).svc.remove(1, 7, UserRoles.STUDENT);
    expect(ok).toEqual({ deleted: true });
  });
});
