import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CourseService } from './course.service';

const OLD_URL = 'https://res.cloudinary.com/demo/image/upload/v1/course/images/old.jpg';
const NEW_URL = 'https://res.cloudinary.com/demo/image/upload/v2/course/images/new.jpg';

function thumbnail() {
  return {
    mimetype: 'image/png',
    size: 900,
    originalname: 'cover.png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  } as unknown as Express.Multer.File;
}

function setup(opts: { publicId?: string | null; url?: string | null; destroyError?: Error } = {}) {
  const course: any = {
    id: 7,
    thumbnail: opts.url === undefined ? OLD_URL : opts.url,
    publicId: opts.publicId === undefined ? 'course/images/old' : opts.publicId,
    title: 'old',
    describtion: '',
    level: 'beginner',
    duration: 1,
    price: 100,
    sellMode: 'whole',
    isPublished: true,
    covers: [],
    requirements: [],
    category: { id: 2 },
    Instractor: { id: 3 },
  };
  const manager: any = {
    findOne: jest.fn(async () => ({ id: 7 })),
    count: jest.fn(async () => 0),
    find: jest.fn(async () => []),
    query: jest.fn(async () => []),
    update: jest.fn(async () => ({})),
    remove: jest.fn(async () => undefined),
  };
  const repo: any = { save: jest.fn(async (c: any) => c), manager: { transaction: async (fn: any) => fn(manager) } };
  const cloudinary: any = {
    uploadFile: jest.fn(async () => ({ secure_url: NEW_URL, public_id: 'course/images/new' })),
    destroyAsset: jest.fn(async () => {
      if (opts.destroyError) throw opts.destroyError;
      return true;
    }),
  };
  const service = new CourseService(repo, cloudinary, {} as any, {} as any);
  jest.spyOn(service, 'getSingleCourse').mockResolvedValue(course as any);
  return { service, repo, cloudinary, course, manager };
}

describe('a course thumbnail that gets replaced', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('is deleted from the provider after the course is saved', async () => {
    const { service, repo, cloudinary } = setup();

    await service.updateCourse({ title: 'new' } as any, 7, 3, UserRoles.INSTRACTOR, thumbnail());

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/old', 'image');
    // the save comes first: a failed save must not leave the course pointing at a deleted image
    expect(repo.save.mock.invocationCallOrder[0]).toBeLessThan(
      cloudinary.destroyAsset.mock.invocationCallOrder[0],
    );
  });

  it('is kept when the update does not send a new image', async () => {
    const { service, cloudinary } = setup();

    const saved: any = await service.updateCourse({ title: 'new' } as any, 7, 3, UserRoles.INSTRACTOR);

    expect(saved.title).toBe('new');
    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });

  it('does not stop the update when the provider refuses the delete', async () => {
    const { service, cloudinary } = setup({ destroyError: new Error('cloudinary is down') });

    const saved: any = await service.updateCourse({ title: 'new' } as any, 7, 3, UserRoles.INSTRACTOR, thumbnail());

    expect(saved.thumbnail).toBe(NEW_URL);
    expect(cloudinary.destroyAsset).toHaveBeenCalled();
  });

  it('is found from the stored URL when the row has no public id', async () => {
    const { service, cloudinary } = setup({ publicId: null });

    await service.updateCourse({ title: 'new' } as any, 7, 3, UserRoles.INSTRACTOR, thumbnail());

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/old', 'image');
  });

  it('goes with the course when the course is deleted', async () => {
    const { service, cloudinary } = setup();

    await expect(service.deleteCourse(7, 3, UserRoles.INSTRACTOR)).resolves.toMatchObject({ deleted: true });

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/old', 'image');
  });
});
