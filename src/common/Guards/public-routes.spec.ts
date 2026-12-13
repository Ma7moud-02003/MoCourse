import { CourseController } from 'src/course/course.controller';
import { CategoryController } from 'src/category/category.controller';
import { SectionController } from 'src/section/section.controller';
import { OptionalAuthGuard } from './optional-auth.guard';
import { AuthGuard } from './auth.guard';

// A visitor with no account must be able to open these; everything that shows content or changes
// something keeps the login guard.
const guards = (ctrl: any, method: string) => Reflect.getMetadata('__guards__', ctrl.prototype[method]) ?? [];

describe('public browsing without an account', () => {
  it('the course list and one course open for a visitor', () => {
    expect(guards(CourseController, 'getAll')).toEqual([OptionalAuthGuard]);
    expect(guards(CourseController, 'getCourseDetails')).toEqual([OptionalAuthGuard]);
  });

  it('the categories and a course\'s units (with their prices) open for a visitor', () => {
    expect(guards(CategoryController, 'getAll')).toEqual([OptionalAuthGuard]);
    expect(guards(SectionController, 'getAll')).toEqual([OptionalAuthGuard]);
  });

  it('creating, editing and deleting still need a login', () => {
    for (const m of ['add', 'update', 'delete', 'finishCourse', 'reopenCourse']) {
      expect(guards(CourseController, m)).toContain(AuthGuard);
      expect(guards(CourseController, m)).not.toContain(OptionalAuthGuard);
    }
    expect(guards(CategoryController, 'addCatog')).toContain(AuthGuard);
    expect(guards(SectionController, 'add')).toContain(AuthGuard);
  });
});
