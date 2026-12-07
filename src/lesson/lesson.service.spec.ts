import { ForbiddenException } from '@nestjs/common';
import { LessonService } from './lesson.service';
import { LessonType } from 'src/utils/enums/lessonType.enum';

const OWNER = 9, OTHER = 77;

function setup() {
  const lessonRepo: any = {
    findOne: jest.fn().mockResolvedValue({ id: 1, type: LessonType.PDF, section: { id: 2 } }),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
    remove: jest.fn(async (x) => x),
  };
  const mgr: any = { find: jest.fn(async () => []), count: jest.fn(async () => 0), remove: lessonRepo.remove };
  lessonRepo.manager = { transaction: (fn: any) => fn(mgr) };
  const sectionService: any = { getSection: jest.fn().mockResolvedValue({ id: 2, course: { id: 5 } }) };
  const courseService: any = { getSingleCourse: jest.fn().mockResolvedValue({ id: 5, Instractor: { id: OWNER } }) };
  const cloud: any = { uploadFile: jest.fn(), destroyAsset: jest.fn(async () => true) };
  const svc = new LessonService(lessonRepo, sectionService, courseService, cloud, {} as any, { assertCanAddContent: async () => undefined } as any);
  return { svc, lessonRepo, cloud };
}

describe('lesson ownership', () => {
  const file: any = { mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4 x') };
  it('another instructor cannot add a lesson to the course', async () => {
    const { svc, lessonRepo } = setup();
    await expect(svc.addLesson({ title: 't', sectionId: 2, type: LessonType.PDF } as any, OTHER)).rejects.toThrow(ForbiddenException);
    expect(lessonRepo.save).not.toHaveBeenCalled();
  });
  it('another instructor cannot update a lesson', async () => {
    const { svc, lessonRepo } = setup();
    await expect(svc.updateLessone(1, { title: 'x' } as any, OTHER)).rejects.toThrow(ForbiddenException);
    expect(lessonRepo.save).not.toHaveBeenCalled();
  });
  it('another instructor cannot delete a lesson', async () => {
    const { svc, lessonRepo } = setup();
    await expect(svc.deleteLesson(1, OTHER)).rejects.toThrow(ForbiddenException);
    expect(lessonRepo.remove).not.toHaveBeenCalled();
  });
  it('another instructor cannot upload a file to a lesson', async () => {
    const { svc, cloud } = setup();
    await expect(svc.updateLesson_Upload(file, 1, OTHER)).rejects.toThrow(ForbiddenException);
    expect(cloud.uploadFile).not.toHaveBeenCalled();
  });
  it('the owner can add, update and delete', async () => {
    const { svc, lessonRepo } = setup();
    await svc.addLesson({ title: 't', sectionId: 2, type: LessonType.PDF } as any, OWNER);
    await svc.updateLessone(1, { title: 'x' } as any, OWNER);
    await svc.deleteLesson(1, OWNER);
    expect(lessonRepo.save).toHaveBeenCalledTimes(2);
    expect(lessonRepo.remove).toHaveBeenCalledTimes(1);
  });
});

describe('lesson playback link', () => {
  it('returns the signed video link for an allowed viewer and never saves it', async () => {
    const { svc, lessonRepo, cloud } = setup();
    cloud.videoPlaybackUrl = jest.fn(() => 'signed-url');
    lessonRepo.findOne.mockResolvedValue({ id: 1, isPreview: true, videoUrl: 'stored', videoPublicId: 'p', section: { id: 2 } });
    (svc as any).courseService.canViewCourse = jest.fn().mockResolvedValue(true);
    const r: any = await svc.getLesson(1, 5);
    expect(r.videoUrl).toBe('signed-url');
    expect(cloud.videoPlaybackUrl).toHaveBeenCalledWith('stored', 'p');
    expect(lessonRepo.save).not.toHaveBeenCalled();
  });
});
