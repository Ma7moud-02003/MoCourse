import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { CourseService } from './course.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function build(opts: { exams: number[]; attempts: number; ownerId?: number; removeError?: any; enrolled?: number; purchases?: number; lessons?: any[] }) {
  const calls: string[] = [];
  const course = { id: 5, Instractor: { id: opts.ownerId ?? 3 } };
  const manager: any = {
    findOne: jest.fn(async () => { calls.push('lock-course'); return { id: 5 }; }),
    find: jest.fn(async (_e: any, o: any) => {
      const forLessons = !!(o?.select && o.select.videoUrl);
      calls.push(o.lock ? 'lock-exams' : forLessons ? 'list-lessons' : 'list-exams');
      return forLessons ? (opts.lessons ?? []) : opts.exams.map((id) => ({ id }));
    }),
    count: jest.fn(async (entity: any) => {
      if (entity?.name === 'EnrollmentEntity') return opts.enrolled ?? 0;
      if (entity?.name === 'PurchaseEntity') return opts.purchases ?? 0;
      calls.push('count-attempts');
      return opts.attempts;
    }),
    // the course's own content, deleted before the course row (children first)
    query: jest.fn(async (sql: string) => {
      const table = /^DELETE FROM (\w+)/.exec(sql)?.[1] ?? 'unknown';
      calls.push(`del-${table}`);
      return [];
    }),
    update: jest.fn(async () => { calls.push('hide'); }),
    remove: jest.fn(async (c: any) => { calls.push('remove'); if (opts.removeError) throw opts.removeError; return c; }),
  };
  const courseRepo: any = { manager: { transaction: (fn: any) => fn(manager) } };
  const cloud: any = { destroyAsset: jest.fn(async () => true) };
  const bunny: any = { deleteVideo: jest.fn(async () => true) };
  const service = new CourseService(courseRepo, cloud, {} as any, bunny, { assertCanAddContent: async () => undefined } as any, { findOne: async () => ({ instapay: '01000000000', ownerName: 'Owner' }) } as any);
  (service as any).getSingleCourse = jest.fn(async () => course);
  return { service, manager, calls, cloud, bunny };
}

// what a real delete removes before the course row: children before parents
const CONTENT = ['del-certificates', 'del-reviews', 'del-progreses', 'del-lessons', 'del-sections'];

describe('CourseService.deleteCourse protects student results', () => {
  it('deletes a course whose exams have no attempts', async () => {
    const { service, manager } = build({ exams: [1, 2], attempts: 0 });
    await service.deleteCourse(5, 3, UserRoles.INSTRACTOR);
    expect(manager.remove).toHaveBeenCalled();
  });

  it('deletes a course with no exams without locking anything', async () => {
    const { service, calls } = build({ exams: [], attempts: 0 });
    await service.deleteCourse(5, 3, UserRoles.INSTRACTOR);
    expect(calls).toEqual(['lock-course', 'list-exams', 'list-lessons', ...CONTENT, 'remove']);
  });

  it('refuses (409) when any exam in the course has an attempt, for the owner and for an admin', async () => {
    for (const [id, role] of [[3, UserRoles.INSTRACTOR], [99, UserRoles.ADMIN]] as const) {
      const { service, manager } = build({ exams: [1], attempts: 2 });
      await expect(service.deleteCourse(5, id, role)).rejects.toBeInstanceOf(ConflictException);
      expect(manager.remove).not.toHaveBeenCalled();
    }
  });

  it('locks the exams (exclusive) before counting attempts, then deletes', async () => {
    const { service, calls } = build({ exams: [1], attempts: 0 });
    await service.deleteCourse(5, 3, UserRoles.INSTRACTOR);
    expect(calls).toEqual(['lock-course', 'list-exams', 'lock-exams', 'count-attempts', 'list-lessons', ...CONTENT, 'remove']);
  });

  it('a different instructor is refused and nothing runs', async () => {
    const { service, manager } = build({ exams: [1], attempts: 0 });
    await expect(service.deleteCourse(5, 99, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(manager.find).not.toHaveBeenCalled();
    expect(manager.findOne).not.toHaveBeenCalled();
  });

  it('a foreign-key refusal (enrolled students etc.) becomes a clear 409, other errors pass through', async () => {
    const a = build({ exams: [], attempts: 0, removeError: { code: '23503' } });
    await expect(a.service.deleteCourse(5, 3, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(ConflictException);
    const boom = new Error('db down');
    const b = build({ exams: [], attempts: 0, removeError: boom });
    await expect(b.service.deleteCourse(5, 3, UserRoles.INSTRACTOR)).rejects.toBe(boom);
  });

  it('a course with no students is really deleted and says so', async () => {
    const { service, manager } = build({ exams: [], attempts: 0 });
    const r = await service.deleteCourse(5, 3, UserRoles.INSTRACTOR);
    expect(r).toMatchObject({ deleted: true, hidden: false });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('a course with enrolled students is hidden (unpublished), not deleted', async () => {
    const { service, manager } = build({ exams: [1], attempts: 2, enrolled: 4 });
    const r = await service.deleteCourse(5, 3, UserRoles.INSTRACTOR);
    expect(r).toMatchObject({ deleted: false, hidden: true });
    expect(manager.remove).not.toHaveBeenCalled();
    // nothing of the course is touched: it only stops being published
    expect(manager.query).not.toHaveBeenCalled();
    expect(manager.update).toHaveBeenCalledWith(expect.anything(), { id: 5 }, { isPublished: false });
  });

  it('a course with only a pending purchase is hidden too, and an admin gets the same result', async () => {
    const { service, manager } = build({ exams: [], attempts: 0, purchases: 1 });
    const r = await service.deleteCourse(5, 99, UserRoles.ADMIN);
    expect(r).toMatchObject({ deleted: false, hidden: true });
    expect(manager.remove).not.toHaveBeenCalled();
  });
});
