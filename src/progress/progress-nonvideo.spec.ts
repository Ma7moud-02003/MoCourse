import { BadRequestException } from '@nestjs/common';
import { ProgressService } from './progress.service';

const make = (lesson: any, courseProgress = 100) => {
  const progress: any = { lastPosition: 0, completed: false, completedAt: null };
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
  jest.spyOn(svc, 'getCourseProgress').mockResolvedValue({ persentage: courseProgress } as any);
  return { svc, progress, progressRepo, markLessonsFinished };
};

describe('ProgressService.updateProgress for lessons without a duration', () => {
  it.each(['pdf', 'text'])('saves the position of a %s lesson without completing it', async (type) => {
    const { svc, progress } = make({ type, duration: null });
    const res: any = await svc.updateProgress({ lessonId: 1, lastPosition: 3 } as any, 5);
    expect(res.lastPosition).toBe(3);
    expect(progress.completed).toBe(false);
  });

  it.each(['pdf', 'text'])('completes a %s lesson when the student sends completed: true', async (type) => {
    const { svc, progress, markLessonsFinished } = make({ type, duration: null });
    await svc.updateProgress({ lessonId: 1, lastPosition: 0, completed: true } as any, 5);
    expect(progress.completed).toBe(true);
    expect(progress.completedAt).toBeInstanceOf(Date);
    expect(markLessonsFinished).toHaveBeenCalledWith(7, 5);
  });

  it('does not complete the course while other lessons are unfinished', async () => {
    const { svc, markLessonsFinished } = make({ type: 'pdf', duration: null }, 40);
    await svc.updateProgress({ lessonId: 1, lastPosition: 0, completed: true } as any, 5);
    expect(markLessonsFinished).not.toHaveBeenCalled();
  });

  it('never saves a negative position for a pdf lesson', async () => {
    const { svc } = make({ type: 'pdf', duration: null });
    const res: any = await svc.updateProgress({ lessonId: 1, lastPosition: -4 } as any, 5);
    expect(res.lastPosition).toBe(0);
  });

  it('keeps completed lessons completed when saved again without the flag', async () => {
    const { svc, progress } = make({ type: 'text', duration: null });
    progress.completed = true;
    await svc.updateProgress({ lessonId: 1, lastPosition: 2 } as any, 5);
    expect(progress.completed).toBe(true);
  });
});

describe('ProgressService.updateProgress keeps the video rules', () => {
  it('still rejects a video lesson with no duration', async () => {
    const { svc } = make({ type: 'video', duration: null });
    await expect(svc.updateProgress({ lessonId: 1, lastPosition: 10 } as any, 5)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('completes a video at 90% and clamps the position to its length', async () => {
    const { svc, progress } = make({ type: 'video', duration: 100 });
    await svc.updateProgress({ lessonId: 1, lastPosition: 500 } as any, 5);
    expect(progress.lastPosition).toBe(100);
    expect(progress.completed).toBe(true);
  });

  it('does not let completed: true finish a video that was not watched', async () => {
    const { svc, progress } = make({ type: 'video', duration: 100 });
    await svc.updateProgress({ lessonId: 1, lastPosition: 10, completed: true } as any, 5);
    expect(progress.completed).toBe(false);
    expect(progress.lastPosition).toBe(10);
  });
});

describe('ProgressService.updateProgress for a video whose stored duration is missing', () => {
  // Bunny reports a video's length after processing, so lesson.duration can still be null
  it('completes it from the duration the player sends', async () => {
    const { svc, progress } = make({ type: 'video', duration: null });
    await svc.updateProgress({ lessonId: 1, lastPosition: 360, duration: 386 } as any, 5);
    expect(progress.completed).toBe(true);
    expect(progress.lastPosition).toBe(360);
  });

  it('keeps it unfinished below 90% and stores the position', async () => {
    const { svc, progress } = make({ type: 'video', duration: null });
    await svc.updateProgress({ lessonId: 1, lastPosition: 100, duration: 386 } as any, 5);
    expect(progress.completed).toBe(false);
    expect(progress.lastPosition).toBe(100);
  });

  it('clamps the position to the player duration', async () => {
    const { svc, progress } = make({ type: 'video', duration: null });
    await svc.updateProgress({ lessonId: 1, lastPosition: 999, duration: 386 } as any, 5);
    expect(progress.lastPosition).toBe(386);
  });

  it('still refuses when neither the lesson nor the player knows a duration', async () => {
    const { svc } = make({ type: 'video', duration: null });
    await expect(svc.updateProgress({ lessonId: 1, lastPosition: 30 } as any, 5)).rejects.toBeInstanceOf(BadRequestException);
  });
});
