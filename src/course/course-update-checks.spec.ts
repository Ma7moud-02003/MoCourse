import { BadRequestException } from '@nestjs/common';
import {
  CourseService,
  parseCourseEnum,
  parseCourseList,
  parseCourseNumber,
  parseCourseText,
} from './course.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';

// The teacher edits a course with a multipart form, so the body never goes through the DTO checks.
// These are the values the old code wrote straight onto the course row: a price of "abc" or a category
// the admin deleted reached the database and came back to the teacher as a 500, and a negative price
// was saved as a course students could see.

const OWNER = 3;

function build(categoryExists = true) {
  const course: any = {
    id: 5,
    title: 'كورس التفاضل',
    describtion: 'شرح كامل للتفاضل مع حل مسائل الامتحانات',
    price: 500,
    duration: 20,
    level: CourseLevel.PREP_3,
    sellMode: 'COURSE',
    covers: ['المشتقة'],
    requirements: ['أساسيات الجبر'],
    isPublished: false,
    Instractor: { id: OWNER },
    category: { id: 1 },
    quizzes: [],
    publicId: 'thumb',
    thumbnail: 'https://example.test/thumb.png',
  };
  const courseRepo: any = {
    findOne: jest.fn(async () => course),
    save: jest.fn(async (c: any) => c),
    create: jest.fn((c: any) => c),
    manager: { query: jest.fn(async () => (categoryExists ? [{ '?column?': 1 }] : [])) },
  };
  const cloudinary: any = { uploadFile: jest.fn(async () => ({ secure_url: 'u', public_id: 'p' })) };
  const enroll: any = { verifyStudentEnrollment: async () => false };
  const payout: any = { findOne: async () => ({ instapay: '01000000000', ownerName: 'Owner' }) };
  const commission: any = { assertCanAddContent: async () => undefined };
  const service = new CourseService(courseRepo, cloudinary, enroll, {} as any, commission, payout);
  return { service, courseRepo, cloudinary, course };
}

describe('the checks on a course edit', () => {
  it('reads a price sent as a number or as the text of a form field', () => {
    expect(parseCourseNumber(500, 'price', 100, 10000)).toBe(500);
    expect(parseCourseNumber('500', 'price', 100, 10000)).toBe(500);
    expect(parseCourseNumber(undefined, 'price', 100, 10000)).toBeUndefined();
  });

  it('refuses a price that is not a number, or is out of the range a course may have', () => {
    expect(() => parseCourseNumber('abc', 'price', 100, 10000)).toThrow(BadRequestException);
    expect(() => parseCourseNumber(-5, 'price', 100, 10000)).toThrow(BadRequestException);
    expect(() => parseCourseNumber(50, 'price', 100, 10000)).toThrow(BadRequestException);
  });

  it('refuses a title longer than its column, and trims the spaces around it', () => {
    expect(parseCourseText('  كورس التفاضل  ', 'title', 150)).toBe('كورس التفاضل');
    expect(() => parseCourseText('x'.repeat(151), 'title', 150)).toThrow(BadRequestException);
    expect(() => parseCourseText(123, 'title', 150)).toThrow(BadRequestException);
  });

  it('refuses a grade or a sell mode that is not one of ours', () => {
    expect(parseCourseEnum('prep_1', 'level', CourseLevel)).toBe(CourseLevel.PREP_1);
    expect(() => parseCourseEnum('grade9', 'level', CourseLevel)).toThrow(BadRequestException);
  });

  it('reads a list of text items and drops the empty ones', () => {
    expect(parseCourseList(['a', ' ', 'b'], 'covers')).toEqual(['a', 'b']);
    expect(parseCourseList('a', 'covers')).toEqual(['a']);
    expect(() => parseCourseList([1, 2], 'covers')).toThrow(BadRequestException);
  });

  it('never saves a course with a price the database would refuse', async () => {
    const { service, courseRepo } = build();
    await expect(
      service.updateCourse({ price: 'abc' } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateCourse({ price: -100 } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toThrow(BadRequestException);
    expect(courseRepo.save).not.toHaveBeenCalled();
  });

  it('answers a category that does not exist with a 400, and saves nothing', async () => {
    const { service, courseRepo } = build(false);
    await expect(
      service.updateCourse({ categoryId: 999 } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toThrow(BadRequestException);
    expect(courseRepo.save).not.toHaveBeenCalled();
  });

  it('still saves a normal edit, and leaves every field the request did not send alone', async () => {
    const { service, courseRepo, course } = build();
    await service.updateCourse({ title: 'كورس التفاضل والتكامل' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(courseRepo.save).toHaveBeenCalledTimes(1);
    expect(course.title).toBe('كورس التفاضل والتكامل');
    expect(course.price).toBe(500);
    expect(course.duration).toBe(20);
    expect(course.category.id).toBe(1);
  });

  it('refuses a new course filed under a category that does not exist, before uploading anything', async () => {
    const { service, courseRepo, cloudinary } = build(false);
    const dto: any = {
      title: 'كورس التفاضل',
      describtion: 'شرح كامل للتفاضل مع حل مسائل الامتحانات',
      price: 500,
      duration: 20,
      covers: ['المشتقة'],
      requirements: ['أساسيات الجبر'],
      level: CourseLevel.PREP_3,
      categoryId: 999,
    };
    await expect(service.addNewCourse(dto, undefined as any, OWNER)).rejects.toThrow(BadRequestException);
    expect(cloudinary.uploadFile).not.toHaveBeenCalled();
    expect(courseRepo.save).not.toHaveBeenCalled();
  });
});
