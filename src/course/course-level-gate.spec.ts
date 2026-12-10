import { BadRequestException } from '@nestjs/common';
import { CourseService, LEVEL_REQUIRED_MESSAGE } from './course.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const OWNER = 3;

/**
 * Publishing a course that has no school grade. The student list is filtered by grade, so a course
 * with no grade is in no grade's list: it would be published and still invisible to every student.
 */
function build(options: { published?: boolean; level?: string | null; hasContent?: boolean }) {
  const course: any = {
    id: 5,
    title: 'T',
    isPublished: options.published ?? false,
    level: options.level === undefined ? null : options.level,
    Instractor: { id: OWNER },
    quizzes: [],
    category: { id: 1 },
  };
  const courseRepo: any = {
    findOne: jest.fn(async () => course),
    find: jest.fn(async () => []),
    findAndCount: jest.fn(async () => [[], 0]),
    save: jest.fn(async (c: any) => c),
    manager: { query: jest.fn(async () => [{ ok: options.hasContent ?? true }]) },
  };
  const payoutRepo: any = { findOne: jest.fn(async () => ({ instapay: '01000000000', ownerName: 'Owner' })) };
  const service = new CourseService(
    courseRepo,
    {} as any,
    {} as any,
    {} as any,
    { assertCanAddContent: async () => undefined } as any,
    payoutRepo,
  );
  return { service, courseRepo, course };
}

describe('publishing needs a school grade', () => {
  it('is blocked for a course made before grades existed', async () => {
    const { service, course, courseRepo } = build({ level: null });
    await expect(
      service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(course.isPublished).toBe(false);
    expect(courseRepo.save).not.toHaveBeenCalled();
  });

  it('says what to do, in Arabic, with its own code', async () => {
    const { service } = build({ level: null });
    const error: any = await service
      .updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR)
      .catch((e) => e);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ code: 'LEVEL_REQUIRED', message: LEVEL_REQUIRED_MESSAGE }),
    );
  });

  it('is allowed as soon as the teacher picks a grade', async () => {
    const { service, course } = build({ level: null });
    await service.updateCourse({ level: 'prep_2', isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.level).toBe('prep_2');
    expect(course.isPublished).toBe(true);
  });

  it('does not touch a course that is already published', async () => {
    // an old published course with no grade: editing it is never refused, only a new publish is
    const { service, course } = build({ level: null, published: true });
    await service.updateCourse({ title: 'New title' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(true);
    expect(course.title).toBe('New title');
  });

  it('applies to the admin too, because the result is the same', async () => {
    const { service, course } = build({ level: null });
    await expect(
      service.updateCourse({ isPublished: 'true' } as any, 5, 99, UserRoles.ADMIN),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(course.isPublished).toBe(false);
  });

  it('lets a published course with a grade be edited normally', async () => {
    const { service, course } = build({ level: 'secondary_3', published: true });
    await service.updateCourse({ title: 'New title' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(true);
    expect(course.title).toBe('New title');
  });
});
