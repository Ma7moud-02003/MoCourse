import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { LessonController } from 'src/lesson/lesson.controller';
import { LessonService } from 'src/lesson/lesson.service';
import { UploadController } from './upload.controller';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { LessonType } from 'src/utils/enums/lessonType.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { verifyUploadedAsset } from './direct-upload';

/**
 * Direct browser -> Cloudinary uploads: the sign endpoint's role rules and the lesson attach endpoint
 * (real routing and guards stubbed, provider mocked). verifyUploadedAsset is exercised directly for
 * size and content checks.
 */
describe('direct Cloudinary upload (sign + attach)', () => {
  let app: INestApplication;
  let role: UserRoles = UserRoles.INSTRACTOR;
  let lessonType = LessonType.VIDEO;
  let ownerId = 3;

  const cloud: any = {
    createUploadSignature: jest.fn(() => ({
      cloudName: 'c', apiKey: 'k', timestamp: 1, signature: 's',
      folder: 'course/vidoes', publicId: 'abc', resourceType: 'video', type: 'authenticated',
      uploadUrl: 'https://api.cloudinary.com/v1_1/c/video/upload',
    })),
    getAsset: jest.fn(),
    destroyAsset: jest.fn(async () => true),
    uploadVideoFromPath: jest.fn(),
    uploadFile: jest.fn(),
  };
  const lessonRepo: any = {
    findOne: jest.fn(async () => ({ id: 1, type: lessonType, section: { id: 2 } })),
    save: jest.fn(async (x) => x),
  };
  const sectionService: any = { getSection: jest.fn(async () => ({ id: 2, course: { id: 5 } })) };
  const courseSvc: any = { getSingleCourse: jest.fn(async () => ({ id: 5, Instractor: { id: ownerId } })) };
  const authStub = {
    canActivate: (ctx: any) => {
      ctx.switchToHttp().getRequest().user = { id: 3, role };
      return true;
    },
  };

  const goodVideoAsset = {
    publicId: 'course/vidoes/abc',
    secureUrl: 'https://res.cloudinary.com/c/video/authenticated/v1/course/vidoes/abc.mp4',
    bytes: 5_000_000,
    format: 'mp4',
    durationSeconds: 42,
    folder: 'course/vidoes',
    resourceType: 'video',
    type: 'authenticated',
  };

  beforeAll(async () => {
    const svc = new LessonService(lessonRepo, sectionService, courseSvc, cloud, {} as any, { assertCanAddContent: async () => undefined } as any);
    const mod = await Test.createTestingModule({
      controllers: [LessonController, UploadController],
      providers: [
        { provide: LessonService, useValue: svc },
        { provide: CloudinaryService, useValue: cloud },
      ],
    })
      .overrideGuard(AuthGuard).useValue(authStub)
      .overrideGuard(Roleguard).useValue({ canActivate: () => true })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    role = UserRoles.INSTRACTOR;
    lessonType = LessonType.VIDEO;
    ownerId = 3;
    jest.clearAllMocks();
    cloud.getAsset.mockResolvedValue({ ...goodVideoAsset });
  });

  describe('POST /api/upload/sign', () => {
    it('signs a video upload for an instructor', async () => {
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'video' });
      expect(res.status).toBe(201);
      expect(res.body.uploadUrl).toContain('/video/upload');
      expect(res.body.maxBytes).toBeGreaterThan(0);
      expect(cloud.createUploadSignature).toHaveBeenCalledWith(
        expect.objectContaining({ folder: 'course/vidoes', resourceType: 'video', type: 'authenticated' }),
      );
    });

    it('rejects a student signing a video upload', async () => {
      role = UserRoles.STUDENT;
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'video' });
      expect(res.status).toBe(400);
      expect(cloud.createUploadSignature).not.toHaveBeenCalled();
    });

    it('lets a student sign a payment-proof upload', async () => {
      role = UserRoles.STUDENT;
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'proof' });
      expect(res.status).toBe(201);
      expect(cloud.createUploadSignature).toHaveBeenCalledWith(
        expect.objectContaining({ folder: 'course/images', resourceType: 'image' }),
      );
    });

    it('signs a book PDF as an authenticated raw upload in the books folder', async () => {
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'book-pdf' });
      expect(res.status).toBe(201);
      expect(cloud.createUploadSignature).toHaveBeenCalledWith(
        expect.objectContaining({ folder: 'books/pdfs', resourceType: 'raw', type: 'authenticated' }),
      );
    });

    it('does not let a student sign a book PDF', async () => {
      role = UserRoles.STUDENT;
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'book-pdf' });
      expect(res.status).toBe(400);
      expect(cloud.createUploadSignature).not.toHaveBeenCalled();
    });

    it('rejects an unknown kind', async () => {
      const res = await request(app.getHttpServer()).post('/api/upload/sign').send({ kind: 'exe' });
      expect(res.status).toBe(400);
    });
  });

  describe('PATCH /api/lesson/attachFile/:id', () => {
    it('saves a verified video on the lesson', async () => {
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'course/vidoes/abc' });
      expect(res.status).toBe(200);
      expect(res.body.videoUrl).toBe(goodVideoAsset.secureUrl);
      expect(res.body.videoPublicId).toBe('course/vidoes/abc');
      expect(res.body.duration).toBe(42);
    });

    it('rejects and deletes an over-size video', async () => {
      cloud.getAsset.mockResolvedValue({ ...goodVideoAsset, bytes: 500_000_000 });
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'course/vidoes/abc' });
      expect(res.status).toBe(413);
      expect(cloud.destroyAsset).toHaveBeenCalledWith('course/vidoes/abc', 'video', 'authenticated');
      expect(lessonRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an asset from the wrong folder', async () => {
      cloud.getAsset.mockResolvedValue({ ...goodVideoAsset, publicId: 'other/abc', folder: 'other' });
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'other/abc' });
      expect(res.status).toBe(400);
      expect(lessonRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an asset the provider does not know', async () => {
      cloud.getAsset.mockRejectedValue(new BadRequestException('Upload not found at the media provider'));
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'course/vidoes/nope' });
      expect(res.status).toBe(400);
    });

    it('refuses to attach to a lesson another instructor owns', async () => {
      ownerId = 999;
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'course/vidoes/abc' });
      expect([401, 403]).toContain(res.status);
      expect(cloud.getAsset).not.toHaveBeenCalled();
    });

    it('attaches a PDF to a pdf lesson after checking the header', async () => {
      lessonType = LessonType.PDF;
      const pdfAsset = {
        publicId: 'course/pdfs/abc',
        secureUrl: 'https://res.cloudinary.com/c/raw/upload/v1/course/pdfs/abc',
        bytes: 100_000,
        format: null,
        durationSeconds: null,
        folder: 'course/pdfs',
        resourceType: 'raw',
        type: 'upload',
      };
      cloud.getAsset.mockResolvedValue(pdfAsset);
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(Buffer.from('%PDF-1.7 fake'), { status: 206 }),
      );
      const res = await request(app.getHttpServer())
        .patch('/api/lesson/attachFile/1')
        .send({ publicId: 'course/pdfs/abc' });
      fetchSpy.mockRestore();
      expect(res.status).toBe(200);
      expect(res.body.pdfUrl).toBe(pdfAsset.secureUrl);
    });
  });

  describe('verifyUploadedAsset content checks', () => {
    const destroy = jest.fn(async () => true);
    beforeEach(() => destroy.mockClear());

    it('rejects a fake PDF (no %PDF header)', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(Buffer.from('<html>nope'), { status: 206 }),
      );
      await expect(
        verifyUploadedAsset('pdf', {
          publicId: 'course/pdfs/x', secureUrl: 'https://x', bytes: 100, resourceType: 'raw', type: 'upload',
        }, destroy),
      ).rejects.toThrow();
      fetchSpy.mockRestore();
      expect(destroy).toHaveBeenCalled();
    });

    it('rejects a cover that is not a real image', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(Buffer.from('not an image at all'), { status: 200 }),
      );
      await expect(
        verifyUploadedAsset('cover', {
          publicId: 'course/images/x', secureUrl: 'https://x', bytes: 100, resourceType: 'image', type: 'upload',
        }, destroy),
      ).rejects.toThrow();
      fetchSpy.mockRestore();
      expect(destroy).toHaveBeenCalled();
    });

    it('accepts an authenticated book PDF from the books folder', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response(Buffer.from('%PDF-1.7 body'), { status: 206 }),
      );
      const out = await verifyUploadedAsset('book-pdf', {
        publicId: 'books/pdfs/x.pdf', secureUrl: 'https://x', bytes: 100,
        resourceType: 'raw', type: 'authenticated', folder: 'books/pdfs',
      }, destroy);
      fetchSpy.mockRestore();
      expect(out.publicId).toBe('books/pdfs/x.pdf');
      expect(destroy).not.toHaveBeenCalled();
    });

    it('refuses a book PDF that the provider holds as a plain public upload', async () => {
      await expect(
        verifyUploadedAsset('book-pdf', {
          publicId: 'books/pdfs/x.pdf', secureUrl: 'https://x', bytes: 100,
          resourceType: 'raw', type: 'upload', folder: 'books/pdfs',
        }, destroy),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(destroy).toHaveBeenCalled();
    });

    it('refuses a book PDF from the lesson folder, so a lesson file cannot be sold as a book', async () => {
      await expect(
        verifyUploadedAsset('book-pdf', {
          publicId: 'course/pdfs/x', secureUrl: 'https://x', bytes: 100,
          resourceType: 'raw', type: 'authenticated', folder: 'course/pdfs',
        }, destroy),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(destroy).toHaveBeenCalled();
    });

    it('accepts a real png cover', async () => {
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(8, 1)]);
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(png, { status: 206 }));
      const out = await verifyUploadedAsset('cover', {
        publicId: 'course/images/x', secureUrl: 'https://x', bytes: 100, resourceType: 'image', type: 'upload',
      }, destroy);
      fetchSpy.mockRestore();
      expect(out.publicId).toBe('course/images/x');
      expect(destroy).not.toHaveBeenCalled();
    });
  });
});
