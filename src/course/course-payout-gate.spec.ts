import { BadRequestException } from '@nestjs/common';
import { CourseService, PAYOUT_DETAILS_MESSAGE } from './course.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const OWNER = 3;

function build(options: { published?: boolean; hasContent?: boolean; payout?: any }) {
  const course: any = {
    id: 5,
    title: 'T',
    isPublished: options.published ?? false,
    level: 'prep_1',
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
  const payoutRepo: any = { findOne: jest.fn(async () => options.payout ?? null) };
  const service = new CourseService(
    courseRepo,
    {} as any,
    {} as any,
    {} as any,
    { assertCanAddContent: async () => undefined } as any,
    payoutRepo,
  );
  return { service, courseRepo, payoutRepo, course };
}

describe('publishing needs a payout method', () => {
  it('is blocked when the teacher never saved payout details', async () => {
    const { service, course, courseRepo } = build({ payout: null });
    await expect(
      service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(course.isPublished).toBe(false);
    expect(courseRepo.save).not.toHaveBeenCalled();
  });

  it('says what to do, in Arabic, with its own code', async () => {
    const { service } = build({ payout: null });
    const error: any = await service
      .updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR)
      .catch((e) => e);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ code: 'PAYOUT_DETAILS_REQUIRED', message: PAYOUT_DETAILS_MESSAGE }),
    );
  });

  it('a row with no method, or with no name on it, is not enough', async () => {
    const noMethod = build({ payout: { instapay: null, vodafonCach: '', orangeCash: '  ', bankAccount: null, ownerName: 'أحمد' } });
    await expect(
      noMethod.service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);

    const noName = build({ payout: { instapay: '01000000000', ownerName: '   ' } });
    await expect(
      noName.service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is allowed once a method and the owner name are saved', async () => {
    const { service, course } = build({ payout: { instapay: '01000000000', ownerName: 'أحمد سيد' } });
    await service.updateCourse({ isPublished: 'true' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(true);
  });

  it('cannot be bypassed by another caller: an admin publishing a draft is refused too', async () => {
    const { service, course } = build({ payout: null });
    await expect(
      service.updateCourse({ isPublished: true } as any, 5, 1, UserRoles.ADMIN),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(course.isPublished).toBe(false);
  });

  it('an already published course still loads and edits without payout details', async () => {
    const { service, course } = build({ published: true, payout: null });
    const loaded = await service.getSingleCourse(5);
    expect(loaded.isPublished).toBe(true);
    await service.updateCourse({ title: 'عنوان جديد' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.title).toBe('عنوان جديد');
    expect(course.isPublished).toBe(true);
  });

  it('unpublishing is never blocked', async () => {
    const { service, course } = build({ published: true, payout: null });
    await service.updateCourse({ isPublished: 'false' } as any, 5, OWNER, UserRoles.INSTRACTOR);
    expect(course.isPublished).toBe(false);
  });
});
