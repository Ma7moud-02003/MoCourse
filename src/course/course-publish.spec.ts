import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CourseService, parsePublished } from './course.service';
import { LessonService } from 'src/lesson/lesson.service';
import { PurchaseService } from 'src/Purchase/purchase.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const OWNER = 3, ENROLLED = 7, STRANGER = 8;

function build(published: boolean, hasContent = true) {
  const course: any = { id: 5, title: 'T', isPublished: published, level: 'prep_1', Instractor: { id: OWNER }, quizzes: [], category: { id: 1 } };
  const courseRepo: any = {
    findOne: jest.fn(async () => course),
    find: jest.fn(async () => []),
    findAndCount: jest.fn(async () => [[], 0]),
    save: jest.fn(async (c: any) => c),
    manager: { query: jest.fn(async () => [{ ok: hasContent }]) },
  };
  const enroll: any = { verifyStudentEnrollment: jest.fn(async (u: number) => u === ENROLLED), verifyStudentSectionAccess: jest.fn(async (u: number) => u === ENROLLED), verifyStudentQuizAccess: jest.fn(async (u: number) => u === ENROLLED) };
  const service = new CourseService(courseRepo, {} as any, enroll, {} as any, { assertCanAddContent: async () => undefined } as any, { findOne: async () => ({ instapay: '01000000000', ownerName: 'Owner' }) } as any);
  return { service, courseRepo, course };
}

describe('parsePublished', () => {
  it('leaves the state unchanged when nothing is sent', () => {
    expect(parsePublished(undefined)).toBeUndefined();
    expect(parsePublished(null)).toBeUndefined();
    expect(parsePublished('')).toBeUndefined();
  });
  it('reads booleans and form strings', () => {
    expect(parsePublished(true)).toBe(true);
    expect(parsePublished(false)).toBe(false);
    expect(parsePublished('true')).toBe(true);
    expect(parsePublished('false')).toBe(false);
  });
  it('rejects nonsense', () => {
    expect(() => parsePublished('maybe')).toThrow();
  });
});

describe('updateCourse keeps publish state', () => {
  it('a title-only edit does not unpublish', async () => {
    const { service, course } = build(true);
    await service.updateCourse({ title: 'New' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(true);
    expect(course.title).toBe('New');
  });
  it('a title-only edit does not publish a draft', async () => {
    const { service, course } = build(false);
    await service.updateCourse({ title: 'New' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(false);
  });
  it('the string "false" unpublishes and "true" publishes', async () => {
    const a = build(true);
    await a.service.updateCourse({ isPublished: 'false' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(a.course.isPublished).toBe(false);
    const b = build(false);
    await b.service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(b.course.isPublished).toBe(true);
  });
});

describe('draft visibility', () => {
  it('public list filters to published, admin sees all', async () => {
    const { service, courseRepo } = build(true);
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.STUDENT);
    expect(courseRepo.findAndCount.mock.calls[0][0].where.isPublished).toBe(true);
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.ADMIN);
    expect('isPublished' in courseRepo.findAndCount.mock.calls[1][0].where).toBe(false);
  });
  it('suggested courses are published only', async () => {
    const { service, courseRepo } = build(true);
    await service.getSuggestedCourses(1);
    expect(courseRepo.find.mock.calls[0][0].where.isPublished).toBe(true);
  });
  it('details of a draft: hidden from a stranger, shown to owner, admin and enrolled student', async () => {
    const { service } = build(false);
    await expect(service.getCourseDetails(5, STRANGER, UserRoles.STUDENT, true)).rejects.toThrow(NotFoundException);
    await expect(service.getCourseDetails(5, undefined, undefined, true)).rejects.toThrow(NotFoundException);
    await expect(service.getCourseDetails(5, OWNER, UserRoles.INSTRACTOR, true)).resolves.toBeTruthy();
    await expect(service.getCourseDetails(5, 99, UserRoles.ADMIN, true)).resolves.toBeTruthy();
    await expect(service.getCourseDetails(5, ENROLLED, UserRoles.STUDENT, true)).resolves.toBeTruthy();
  });
  it('internal callers without the flag still read a draft (exam creation)', async () => {
    const { service } = build(false);
    await expect(service.getCourseDetails(5)).resolves.toBeTruthy();
  });
  it('a published course is visible to everyone', async () => {
    const { service } = build(true);
    await expect(service.getCourseDetails(5, STRANGER, UserRoles.STUDENT, true)).resolves.toBeTruthy();
  });
  it('canViewCourse: draft only for owner, admin, enrolled', async () => {
    const { service } = build(false);
    expect(await service.canViewCourse(5, STRANGER)).toBe(false);
    expect(await service.canViewCourse(5)).toBe(false);
    expect(await service.canViewCourse(5, OWNER)).toBe(true);
    expect(await service.canViewCourse(5, ENROLLED)).toBe(true);
    expect(await service.canViewCourse(5, 99, UserRoles.ADMIN)).toBe(true);
  });
});

describe('purchase and lessons on a draft course', () => {
  it('cannot buy a draft course', async () => {
    const { service } = build(false);
    const repo: any = { findOne: jest.fn(), create: jest.fn(), save: jest.fn() };
    const p = new PurchaseService(repo, service, {} as any, {} as any, {} as any);
    await expect(p.buyCourse(STRANGER, 5)).rejects.toThrow(NotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  function lessons(published: boolean, lesson: any) {
    const { service } = build(published);
    const lessonRepo: any = { findOne: jest.fn(async () => lesson), find: jest.fn(async () => []) };
    const sectionService: any = { getSection: jest.fn(async () => ({ id: 2, course: { id: 5, Instractor: { id: OWNER } } })) };
    const enroll: any = { verifyStudentEnrollment: jest.fn(async (u: number) => u === ENROLLED), verifyStudentSectionAccess: jest.fn(async (u: number) => u === ENROLLED), verifyStudentQuizAccess: jest.fn(async (u: number) => u === ENROLLED) };
    return new LessonService(lessonRepo, sectionService, service as any, { videoPlaybackUrl: (u: any) => u } as any, enroll, { assertCanAddContent: async () => undefined } as any, { findOne: async () => ({ instapay: '01000000000', ownerName: 'Owner' }) } as any);
  }
  const base = { id: 1, section: { id: 2 } };

  it('draft course: a preview lesson is hidden from a stranger, kept for an enrolled student', async () => {
    const s = lessons(false, { ...base, isPreview: true });
    await expect(s.getLesson(1, STRANGER)).rejects.toThrow(NotFoundException);
    await expect(s.getLesson(1, ENROLLED)).resolves.toBeTruthy();
  });
  it('draft course: lesson list hidden from a stranger, shown to enrolled student', async () => {
    const s = lessons(false, base);
    await expect(s.getSectiionLessons(2, STRANGER)).rejects.toThrow(NotFoundException);
    await expect(s.getSectiionLessons(2, ENROLLED)).resolves.toEqual([]);
  });
  it('draft course: admin can list lessons and open a preview, still not paid content', async () => {
    const s = lessons(false, { ...base, isPreview: true });
    await expect(s.getSectiionLessons(2, 99, UserRoles.ADMIN)).resolves.toEqual([]);
    await expect(s.getLesson(1, 99, UserRoles.ADMIN)).resolves.toBeTruthy();
    const t = lessons(false, { ...base, isPreview: false });
    await expect(t.getLesson(1, 99, UserRoles.ADMIN)).rejects.toThrow();
  });
  it('published course: preview open to anyone, non-preview needs enrollment', async () => {
    const s = lessons(true, { ...base, isPreview: true });
    await expect(s.getLesson(1, STRANGER)).resolves.toBeTruthy();
    const t = lessons(true, { ...base, isPreview: false });
    await expect(t.getLesson(1, STRANGER)).rejects.toThrow();
    await expect(t.getLesson(1, ENROLLED)).resolves.toBeTruthy();
  });
});

describe('addNewCourse draft default', () => {
  const file: any = { mimetype: 'image/png', size: 10, buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), originalname: 'a.png' };
  function make() {
    const courseRepo: any = { create: jest.fn((c: any) => c), save: jest.fn(async (c: any) => c),
      // the category a new course is filed under has to be a real one
      manager: { query: jest.fn(async () => [{ one: 1 }]) } };
    const cloud: any = { uploadFile: jest.fn(async () => ({ secure_url: 'u', public_id: 'p' })) };
    return { service: new CourseService(courseRepo, cloud, {} as any, {} as any, { assertCanAddContent: async () => undefined } as any, { findOne: async () => ({ instapay: '01000000000', ownerName: 'Owner' }) } as any), courseRepo };
  }
  it('creates a draft when isPublished is not sent', async () => {
    const { service, courseRepo } = make();
    await service.addNewCourse({ title: 'Title1', categoryId: 1 } as any, file, 3);
    expect(courseRepo.create.mock.calls[0][0].isPublished).toBe(false);
  });
  it('a new course cannot start published (it has no lessons yet), a draft or "false" is fine', async () => {
    const a = make(); await expect(a.service.addNewCourse({ isPublished: true } as any, file, 3)).rejects.toThrow(BadRequestException);
    const b = make(); await expect(b.service.addNewCourse({ isPublished: 'true' } as any, file, 3)).rejects.toThrow(BadRequestException);
    expect(a.courseRepo.save).not.toHaveBeenCalled();
    const c = make(); await c.service.addNewCourse({ isPublished: 'false' } as any, file, 3);
    expect(c.courseRepo.create.mock.calls[0][0].isPublished).toBe(false);
  });
});

describe('discount removal', () => {
  const { parseDiscount } = require('./course.service');
  it('keeps, removes or sets the discount', () => {
    expect(parseDiscount(undefined)).toBeUndefined();
    for (const v of [null, '', 'null', 0, '0']) expect(parseDiscount(v)).toBeNull();
    expect(parseDiscount('150')).toBe(150);
    expect(() => parseDiscount('abc')).toThrow();
  });
  it('updateCourse clears and keeps the discount', async () => {
    const a = build(true); a.course.discountPrice = 200;
    await a.service.updateCourse({ discountPrice: null } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(a.course.discountPrice).toBeNull();
    const b = build(true); b.course.discountPrice = 200;
    await b.service.updateCourse({ title: 'New title' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(b.course.discountPrice).toBe(200);
  });
  it('DTO accepts null/0 to clear and rejects 50', async () => {
    const { validate } = require('class-validator'); const { plainToInstance } = require('class-transformer');
    const { UpdateCouurseDto } = require('./dtos/updateCourse.dto');
    for (const v of [null, 0, '', 'null', 150]) expect((await validate(plainToInstance(UpdateCouurseDto, { discountPrice: v }))).length).toBe(0);
    expect((await validate(plainToInstance(UpdateCouurseDto, { discountPrice: 50 }))).length).toBe(1);
  });
});

describe('course list sort', () => {
  it('defaults to newest and supports the listed sorts', async () => {
    const { service, courseRepo } = build(true);
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.STUDENT);
    expect(courseRepo.findAndCount.mock.calls[0][0].order).toEqual({ createdAt: 'DESC', id: 'DESC' });
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.STUDENT, 1, 10, 'price_asc');
    expect(courseRepo.findAndCount.mock.calls[1][0].order).toEqual({ price: 'ASC', id: 'ASC' });
  });
  it('rejects an unknown sort', async () => {
    const { service } = build(true);
    await expect(service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.STUDENT, 1, 10, 'x; drop')).rejects.toThrow();
  });
});

describe('empty courses (no real lesson)', () => {
  it('publishing an empty course is refused by the server and nothing is saved', async () => {
    const { service, courseRepo, course } = build(false, false);
    await expect(service.updateCourse({ isPublished: true } as any, 5, OWNER, UserRoles.INSTRACTOR)).rejects.toThrow(BadRequestException);
    expect(courseRepo.save).not.toHaveBeenCalled();
    expect(course.isPublished).toBe(false);
  });
  it('publishing works once there is content; the check asks for a live unit with a real lesson', async () => {
    const { service, courseRepo, course } = build(false, true);
    await service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(true);
    const sql = courseRepo.manager.query.mock.calls[0][0];
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(sql).toContain('"videoUrl"');
    expect(sql).toContain('"pdfUrl"');
  });
  it('editing or unpublishing a course with no content is never blocked', async () => {
    const a = build(true, false);
    await a.service.updateCourse({ title: 'x' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    await a.service.updateCourse({ isPublished: false } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(a.course.isPublished).toBe(false);
  });
  it('the student list hides courses without content; admin sees everything', async () => {
    const { service, courseRepo } = build(true);
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.STUDENT);
    const where = courseRepo.findAndCount.mock.calls[0][0].where;
    expect(where.id).toBeDefined();
    expect(where.id.getSql ? where.id.getSql('"c"."id"') : '').toContain('"c"."id"');
    await service.getAllCourses('' as any, undefined, undefined, undefined, undefined, UserRoles.ADMIN);
    expect('id' in courseRepo.findAndCount.mock.calls[1][0].where).toBe(false);
  });
  it('a published course with no content is a 404 for a stranger, still open to owner, admin and enrolled student', async () => {
    const { service } = build(true, false);
    await expect(service.getCourseDetails(5, STRANGER, UserRoles.STUDENT, true)).rejects.toThrow(NotFoundException);
    await expect(service.getCourseDetails(5, undefined, undefined, true)).rejects.toThrow(NotFoundException);
    await expect(service.getCourseDetails(5, OWNER, UserRoles.INSTRACTOR, true)).resolves.toBeTruthy();
    await expect(service.getCourseDetails(5, 99, UserRoles.ADMIN, true)).resolves.toBeTruthy();
    await expect(service.getCourseDetails(5, ENROLLED, UserRoles.STUDENT, true)).resolves.toBeTruthy();
  });
  it('cannot buy a published course that has no content', async () => {
    const { service } = build(true, false);
    const repo: any = { findOne: jest.fn(), create: jest.fn(), save: jest.fn() };
    const p = new PurchaseService(repo, service, {} as any, {} as any, {} as any);
    await expect(p.buyCourse(STRANGER, 5)).rejects.toThrow(NotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
