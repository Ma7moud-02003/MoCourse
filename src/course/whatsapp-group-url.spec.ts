import { BadRequestException } from '@nestjs/common';
import { CourseService } from './course.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { normalizeWhatsappGroupUrl } from './whatsapp-group-url';

const CODE = 'Hq3k9ZxT2mPaL8vB1cD4eF';

describe('normalizeWhatsappGroupUrl', () => {
  it('leaves the saved link alone when nothing is sent, and clears it on empty text', () => {
    expect(normalizeWhatsappGroupUrl(undefined)).toBeUndefined();
    expect(normalizeWhatsappGroupUrl(null)).toBeNull();
    expect(normalizeWhatsappGroupUrl('')).toBeNull();
    expect(normalizeWhatsappGroupUrl('   ')).toBeNull();
    expect(normalizeWhatsappGroupUrl('null')).toBeNull();
  });

  it('accepts a real group invite, with or without https://, and drops the query string', () => {
    const ok = `https://chat.whatsapp.com/${CODE}`;
    expect(normalizeWhatsappGroupUrl(ok)).toBe(ok);
    expect(normalizeWhatsappGroupUrl(`chat.whatsapp.com/${CODE}`)).toBe(ok);
    expect(normalizeWhatsappGroupUrl(`  ${ok}?mode=r_c#x  `)).toBe(ok);
    expect(normalizeWhatsappGroupUrl(`HTTPS://CHAT.WHATSAPP.COM/${CODE}`)).toBe(ok);
  });

  it('accepts whatsapp.com channel and invite links', () => {
    expect(normalizeWhatsappGroupUrl(`https://whatsapp.com/channel/${CODE}`)).toBe(`https://whatsapp.com/channel/${CODE}`);
    expect(normalizeWhatsappGroupUrl(`https://www.whatsapp.com/invite/${CODE}`)).toBe(`https://www.whatsapp.com/invite/${CODE}`);
  });

  it.each([
    'https://example.com/' + CODE,
    `https://chat.whatsapp.com.evil.com/${CODE}`,
    `https://evilchat.whatsapp.com/${CODE}`,
    `https://whatsapp.com.evil.com/channel/${CODE}`,
    `https://notwhatsapp.com/channel/${CODE}`,
    `https://chat.whatsapp.com@evil.com/${CODE}`,
    `https://user:pw@chat.whatsapp.com/${CODE}`,
    `https://chat.whatsapp.com:8443/${CODE}`,
    `http://chat.whatsapp.com/${CODE}`,
    `javascript:alert(1)//chat.whatsapp.com/${CODE}`,
    'https://chat.whatsapp.com/',
    'https://chat.whatsapp.com/short',
    `https://chat.whatsapp.com/${CODE}/extra`,
    `https://wa.me/201012345678`,
    `https://whatsapp.com/`,
    `https://whatsapp.com/send?phone=1`,
    'hello',
    `https://chat.whatsapp.com/${'a'.repeat(300)}`,
  ])('refuses %s', (bad) => {
    expect(() => normalizeWhatsappGroupUrl(bad)).toThrow(BadRequestException);
  });

  it('refuses a value that is not text', () => {
    expect(() => normalizeWhatsappGroupUrl(5)).toThrow(BadRequestException);
    expect(() => normalizeWhatsappGroupUrl({})).toThrow(BadRequestException);
  });
});

const OWNER = 3, ENROLLED = 7, STRANGER = 8, ADMIN = 1;
function build(link: string | null) {
  const course: any = { id: 5, title: 'T', isPublished: true, whatsappGroupUrl: link, Instractor: { id: OWNER }, quizzes: [], category: { id: 1 } };
  const courseRepo: any = {
    findOne: jest.fn(async () => course),
    save: jest.fn(async (c: any) => c),
    manager: { query: jest.fn(async () => [{ ok: true }]) },
  };
  const enroll: any = { verifyStudentEnrollment: jest.fn(async (u: number) => u === ENROLLED) };
  const service = new CourseService(courseRepo, {} as any, enroll, {} as any, { assertCanAddContent: async () => undefined } as any, { findOne: async () => ({}) } as any);
  return { service, courseRepo, course };
}

describe('the group link on the course page', () => {
  const link = `https://chat.whatsapp.com/${CODE}`;

  it('is given to the teacher, an admin and an enrolled student, and to nobody else', async () => {
    const { service } = build(link);
    expect((await service.getCourseDetails(5, OWNER, UserRoles.INSTRACTOR, true)).whatsappGroupUrl).toBe(link);
    expect((await service.getCourseDetails(5, ADMIN, UserRoles.ADMIN, true)).whatsappGroupUrl).toBe(link);
    expect((await service.getCourseDetails(5, ENROLLED, UserRoles.STUDENT, true)).whatsappGroupUrl).toBe(link);
    expect((await service.getCourseDetails(5, STRANGER, UserRoles.STUDENT, true)).whatsappGroupUrl).toBeNull();
  });

  it('is null when the course has none', async () => {
    const { service } = build(null);
    expect((await service.getCourseDetails(5, ENROLLED, UserRoles.STUDENT, true)).whatsappGroupUrl).toBeNull();
  });
});

describe('updateCourse and the group link', () => {
  const link = `https://chat.whatsapp.com/${CODE}`;
  const body = (extra: any) => ({ ...extra }) as any;

  it('saves a good link, keeps it when none is sent, clears it on empty text', async () => {
    const { service, course } = build(null);
    await service.updateCourse(body({ whatsappGroupUrl: ` ${link}?x=1 ` }), 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.whatsappGroupUrl).toBe(link);
    await service.updateCourse(body({ title: 'New title here' }), 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.whatsappGroupUrl).toBe(link);
    await service.updateCourse(body({ whatsappGroupUrl: '' }), 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.whatsappGroupUrl).toBeNull();
  });

  it('refuses a wrong link and saves nothing', async () => {
    const { service, courseRepo, course } = build(link);
    await expect(
      service.updateCourse(body({ title: 'Changed title', whatsappGroupUrl: 'https://example.com/x' }), 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(courseRepo.save).not.toHaveBeenCalled();
    expect(course.whatsappGroupUrl).toBe(link);
    expect(course.title).toBe('T');
  });
});
