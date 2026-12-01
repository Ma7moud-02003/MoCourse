import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isValidSlug, slugFromName } from './slug';
import { TeacherPageService } from './teacher-page.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { TeacherPage1764000000017 } from 'src/database/migrations/1764000000017-TeacherPage';

describe('slug', () => {
  it('makes a latin link from an Arabic name and drops the title', () => {
    expect(slugFromName('أ. أحمد سمير')).toBe('ahmd-smyr');
  });
  it('keeps latin names readable', () => {
    expect(slugFromName('Sara Ali')).toBe('sara-ali');
  });
  it('never returns an empty or reserved link', () => {
    expect(isValidSlug(slugFromName('؟؟؟'))).toBe(true);
    expect(isValidSlug(slugFromName('admin'))).toBe(true);
    expect(slugFromName('admin')).not.toBe('admin');
  });
  it('validates link names', () => {
    expect(isValidSlug('ahmed-samir')).toBe(true);
    for (const bad of ['ab', 'Ahmed', 'a b', '-ahmed', 'ahmed-', 'a--b', 'me', 'admin', 'x'.repeat(41), 'أحمد']) {
      expect(isValidSlug(bad)).toBe(false);
    }
  });
});

function setup(users: any[], queryResults: any[] = []) {
  const q = [...queryResults];
  const repo: any = {
    findOne: jest.fn(async ({ where }: any) =>
      users.find((u) => Object.entries(where).every(([k, v]) => u[k] === v)) ?? null),
    save: jest.fn(async (u: any) => u),
    query: jest.fn(async () => q.shift()),
  };
  return { svc: new TeacherPageService(repo), repo };
}
const teacher = (o: any = {}) => ({ id: 5, fullName: 'أ. أحمد سمير', role: UserRoles.INSTRACTOR, suspended: false, slug: 'ahmed', bio: null, city: null, subject: null, avatar: 'a.png', createdAt: new Date(), email: 'secret@x.com', ...o });

describe('TeacherPageService.show', () => {
  it('404 for unknown link, students, and suspended teachers', async () => {
    await expect(setup([]).svc.show('nobody')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup([teacher({ role: UserRoles.STUDENT })]).svc.show('ahmed')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup([teacher({ suspended: true })]).svc.show('ahmed')).rejects.toBeInstanceOf(NotFoundException);
  });
  it('is case-insensitive on the link', async () => {
    const { svc } = setup([teacher()], [[]]);
    const r = await svc.show(' AHMED ');
    expect(r.teacher.slug).toBe('ahmed');
    expect(r.stats).toEqual({ courses: 0, students: 0, lessons: 0, rating: null, reviewsCount: 0 });
  });
  it('returns only public data and the numbers', async () => {
    const courses = [
      { id: 1, title: 'A', level: 'secondary_3', lessons: 10, students: 3 },
      { id: 2, title: 'B', level: 'secondary_2', lessons: 5, students: 1 },
      { id: 3, title: 'C', level: 'secondary_3', lessons: 0, students: 0 },
    ];
    const { svc, repo } = setup([teacher({ bio: 'hi' })], [courses, [{ n: 4 }], [{ n: 2, avg: 4.5 }], [{ rating: 5, comment: 'good', studentName: 'Ali' }]]);
    const r: any = await svc.show('ahmed');
    expect(r.stats).toEqual({ courses: 3, students: 4, lessons: 15, rating: 4.5, reviewsCount: 2 });
    expect(r.grades).toEqual(['secondary_3', 'secondary_2']);
    expect(r.reviews).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('secret@x.com');
    expect(r.teacher).not.toHaveProperty('email');
    expect(r.teacher).not.toHaveProperty('id');
    // the courses query only takes published, not admin-hidden courses of this teacher
    const sql = repo.query.mock.calls[0][0];
    expect(sql).toContain('"isPublished" = true');
    expect(sql).toContain('"adminHiddenReason" IS NULL');
  });
});

describe('TeacherPageService own page', () => {
  it('only teachers have a page', async () => {
    await expect(setup([teacher({ role: UserRoles.STUDENT })]).svc.mine(5)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('gives a new teacher a link made from his name, and a free one when taken', async () => {
    const { svc } = setup([teacher({ slug: null }), teacher({ id: 9, slug: 'ahmd-smyr' })]);
    const r = await svc.mine(5);
    expect(r.slug).toBe('ahmd-smyr-2');
  });
  it('rejects a bad or taken link name and keeps the old one', async () => {
    const t = teacher();
    const { svc } = setup([t, teacher({ id: 9, slug: 'taken' })]);
    await expect(svc.update(5, { slug: 'Bad Name' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update(5, { slug: 'taken' })).rejects.toBeInstanceOf(ConflictException);
    expect(t.slug).toBe('ahmed');
  });
  it('saves bio, city, subject and a new link; empty text clears', async () => {
    const t: any = teacher({ bio: 'old', city: 'القاهرة' });
    const { svc, repo } = setup([t]);
    const r = await svc.update(5, { slug: 'Ahmed-Samir', bio: ' رياضة ', city: '', subject: 'رياضيات' });
    expect(r).toMatchObject({ slug: 'ahmed-samir', bio: 'رياضة', city: '', subject: 'رياضيات' });
    expect(repo.save).toHaveBeenCalled();
  });
});

describe('TeacherPage migration', () => {
  it('adds the columns, a unique index and a link for existing teachers; down removes them', async () => {
    const calls: string[] = [];
    const qr: any = { query: jest.fn(async (s: string) => { calls.push(s); }) };
    const m = new TeacherPage1764000000017();
    await m.up(qr);
    expect(calls.filter((c) => c.includes('ADD COLUMN IF NOT EXISTS'))).toHaveLength(4);
    expect(calls.some((c) => c.includes('UNIQUE INDEX IF NOT EXISTS "UQ_users_slug"'))).toBe(true);
    expect(calls.some((c) => c.startsWith('UPDATE "users"') && c.includes("'teacher-' || \"id\""))).toBe(true);
    calls.length = 0;
    await m.down(qr);
    expect(calls.join('\n')).toContain('DROP COLUMN IF EXISTS "slug"');
  });
});
