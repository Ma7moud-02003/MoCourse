import { BadRequestException } from '@nestjs/common';
import { introVideoProblem, parseIntroVideo, whatsappDigits, whatsappProblem } from './page-extras';
import { TeacherPageService } from './teacher-page.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

describe('parseIntroVideo', () => {
  it('reads every shape of a YouTube link', () => {
    for (const link of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
    ]) {
      expect(parseIntroVideo(link)).toEqual({
        provider: 'youtube',
        id: 'dQw4w9WgXcQ',
        embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      });
    }
  });

  it('reads a Vimeo link', () => {
    expect(parseIntroVideo('https://vimeo.com/76979871')?.embedUrl).toBe('https://player.vimeo.com/video/76979871');
    expect(parseIntroVideo('https://player.vimeo.com/video/76979871')?.provider).toBe('vimeo');
  });

  it('refuses anything else, and says what to fix', () => {
    for (const bad of ['', '   ', 'https://example.com/video.mp4', 'javascript:alert(1)', 'https://youtube.com/watch']) {
      expect(parseIntroVideo(bad)).toBeNull();
    }
    expect(introVideoProblem('https://example.com/x')).toBe('حط لينك فيديو من يوتيوب أو فيميو بس');
    expect(introVideoProblem('')).toBeNull();
    expect(introVideoProblem('https://youtu.be/dQw4w9WgXcQ')).toBeNull();
  });
});

describe('whatsapp number', () => {
  it('keeps the digits of a number with a country code', () => {
    expect(whatsappDigits('+20 101 234 5678')).toBe('201012345678');
    expect(whatsappDigits('01012345678')).toBe('01012345678');
  });

  it('refuses what cannot be a WhatsApp number', () => {
    expect(whatsappDigits('123')).toBeNull();
    expect(whatsappDigits('')).toBeNull();
    expect(whatsappProblem('123')).toBe('اكتب رقم الواتساب بالكود الدولي، مثال: +201012345678');
    expect(whatsappProblem('')).toBeNull();
    expect(whatsappProblem('+201012345678')).toBeNull();
  });
});

// ---------------------------------------------------------------- the service

function setup(users: any[], queryResults: any[] = []) {
  const q = [...queryResults];
  const repo: any = {
    findOne: jest.fn(async ({ where }: any) =>
      users.find((u) => Object.entries(where).every(([k, v]) => u[k] === v)) ?? null),
    save: jest.fn(async (u: any) => u),
    query: jest.fn(async () => q.shift() ?? []),
    find: jest.fn(async () => []),
  };
  return { svc: new TeacherPageService(repo), repo };
}
const teacher = (o: any = {}) => ({
  id: 5, fullName: 'أ. أحمد سمير', role: UserRoles.INSTRACTOR, suspended: false, slug: 'ahmed',
  bio: null, city: null, subject: null, avatar: 'a.png', createdAt: new Date(), email: 'secret@x.com', ...o,
});

describe('TeacherPageService extras', () => {
  it('shows the verified mark and the WhatsApp number, and nothing private', async () => {
    const { svc } = setup([teacher({ verified: true, whatsapp: '+20 101 234 5678', introVideoUrl: 'https://youtu.be/dQw4w9WgXcQ' })], [[]]);
    const r: any = await svc.show('ahmed');
    expect(r.teacher.verified).toBe(true);
    expect(r.teacher.whatsapp).toBe('201012345678');
    expect(r.teacher.introVideo.embedUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(r.teacher.email).toBeUndefined();
    expect(r.trial).toBeNull();
  });

  it('refuses a bad WhatsApp number and a bad video link before saving', async () => {
    const { svc } = setup([teacher()]);
    await expect(svc.update(5, { whatsapp: '123' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update(5, { introVideoUrl: 'https://example.com/a.mp4' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('clears the free lesson when it is set to null', async () => {
    const { svc, repo } = setup([teacher({ trialLessonId: 9 })], [[{ id: 9, title: 'درس', type: 'video' }]]);
    const r: any = await svc.update(5, { trialLessonId: null });
    expect(r.trialLessonId).toBeNull();
    expect(repo.save).toHaveBeenCalled();
  });
});
