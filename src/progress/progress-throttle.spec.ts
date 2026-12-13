import { BadRequestException } from '@nestjs/common';
import { ProgressService } from './progress.service';

// The browser sends the position when the student opens the lesson, when he pauses and when he
// leaves. These tests keep that from turning into a way to hammer the endpoint.
const secondsAgo = (n: number) => new Date(Date.now() - n * 1000);

const make = (lesson: any, stored: any = {}) => {
  const progress: any = {
    lastPosition: 0,
    completed: false,
    completedAt: null,
    startedAt: secondsAgo(600),
    updatedAt: secondsAgo(600),
    ...stored,
  };
  const progressRepo: any = { findOne: jest.fn().mockResolvedValue(progress), save: jest.fn(async (p) => p) };
  const lessonService: any = {
    verifyStudentEnrollment: jest.fn().mockResolvedValue(true),
    verifyStudentSectionAccess: jest.fn().mockResolvedValue(true),
    getLessonSectionId: jest.fn().mockResolvedValue(1),
    getLessonForDeveopment: jest.fn().mockResolvedValue({ section: { id: 1 }, ...lesson }),
  };
  const sectionService: any = { getSection: jest.fn().mockResolvedValue({ course: { id: 7 } }) };
  const markLessonsFinished = jest.fn();
  const svc = new ProgressService(progressRepo, lessonService, sectionService, { markLessonsFinished } as any);
  jest.spyOn(svc, 'getCourseProgress').mockResolvedValue({ persentage: 10 } as any);
  return { svc, progress, progressRepo };
};

describe('ProgressService.updateProgress coalescing saves', () => {
  it('keeps the stored position when the same spot arrives again inside 30 s', async () => {
    const { svc, progress, progressRepo } = make(
      { type: 'video', duration: 600 },
      { lastPosition: 120, updatedAt: secondsAgo(5) },
    );
    const res: any = await svc.updateProgress({ lessonId: 1, lastPosition: 122 } as any, 5);
    expect(progressRepo.save).not.toHaveBeenCalled();
    expect(res.lastPosition).toBe(120);
  });

  it('saves a real move even inside the 30 s gap, so a short pause keeps its second', async () => {
    const { svc, progress, progressRepo } = make(
      { type: 'video', duration: 600 },
      { lastPosition: 100, updatedAt: secondsAgo(10) },
    );
    await svc.updateProgress({ lessonId: 1, lastPosition: 125 } as any, 5);
    expect(progressRepo.save).toHaveBeenCalled();
    expect(progress.lastPosition).toBe(125);
  });

  it('saves again once 30 s passed', async () => {
    const { svc, progress, progressRepo } = make(
      { type: 'video', duration: 600 },
      { lastPosition: 100, updatedAt: secondsAgo(31) },
    );
    await svc.updateProgress({ lessonId: 1, lastPosition: 103 } as any, 5);
    expect(progressRepo.save).toHaveBeenCalled();
    expect(progress.lastPosition).toBe(103);
  });

  it('always saves the first write on a lesson that was just opened', async () => {
    const created = secondsAgo(2);
    const { svc, progress, progressRepo } = make(
      { type: 'video', duration: 600 },
      { lastPosition: 0, startedAt: created, updatedAt: created },
    );
    await svc.updateProgress({ lessonId: 1, lastPosition: 4 } as any, 5);
    expect(progressRepo.save).toHaveBeenCalled();
    expect(progress.lastPosition).toBe(4);
  });

  it('lets a finished lesson through even inside the gap', async () => {
    const { svc, progress } = make(
      { type: 'video', duration: 100 },
      { lastPosition: 20, updatedAt: secondsAgo(2) },
    );
    await svc.updateProgress({ lessonId: 1, lastPosition: 95 } as any, 5);
    expect(progress.completed).toBe(true);
    expect(progress.lastPosition).toBe(95);
  });

  it('coalesces pdf and text saves the same way', async () => {
    const { svc, progressRepo } = make(
      { type: 'pdf', duration: null },
      { lastPosition: 3, updatedAt: secondsAgo(4) },
    );
    await svc.updateProgress({ lessonId: 1, lastPosition: 4 } as any, 5);
    expect(progressRepo.save).not.toHaveBeenCalled();
  });
});

describe('ProgressService.updateProgress never trusts the client position', () => {
  it('stores the position clamped to the lesson length', async () => {
    const { svc, progress } = make({ type: 'video', duration: 200 }, { updatedAt: secondsAgo(120) });
    await svc.updateProgress({ lessonId: 1, lastPosition: 99999 } as any, 5);
    expect(progress.lastPosition).toBe(200);
  });

  it('refuses a player duration that cannot be a lesson length', async () => {
    const { svc } = make({ type: 'video', duration: null });
    await expect(
      svc.updateProgress({ lessonId: 1, lastPosition: 30, duration: 99_999_999 } as any, 5),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a negative player duration', async () => {
    const { svc } = make({ type: 'video', duration: null });
    await expect(
      svc.updateProgress({ lessonId: 1, lastPosition: 30, duration: -5 } as any, 5),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
