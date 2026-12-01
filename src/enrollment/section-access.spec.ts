import { EnrollmentService } from './enrollment.service';

function make(enroll: any, grant: any) {
  const enrollRepo: any = { findOne: jest.fn(async () => enroll) };
  const accessRepo: any = { findOne: jest.fn(async () => grant), manager: { query: jest.fn(async () => []) } };
  return new EnrollmentService(enrollRepo, {} as any, {} as any, {} as any, accessRepo);
}

describe('verifyStudentSectionAccess', () => {
  it('no enrollment, no access', async () => {
    expect(await make(null, null).verifyStudentSectionAccess(1, 2, 3)).toBe(false);
  });
  it('a whole-course enrollment opens every section', async () => {
    expect(await make({ wholeCourseAccess: true }, null).verifyStudentSectionAccess(1, 2, 3)).toBe(true);
  });
  it('a section buyer opens only the section he paid', async () => {
    expect(await make({ wholeCourseAccess: false }, { expiresAt: null }).verifyStudentSectionAccess(1, 2, 3)).toBe(true);
    expect(await make({ wholeCourseAccess: false }, null).verifyStudentSectionAccess(1, 9, 3)).toBe(false);
  });
  it('an expired grant opens nothing, a future one does', async () => {
    expect(await make({ wholeCourseAccess: false }, { expiresAt: new Date(Date.now() - 1000) }).verifyStudentSectionAccess(1, 2, 3)).toBe(false);
    expect(await make({ wholeCourseAccess: false }, { expiresAt: new Date(Date.now() + 100000) }).verifyStudentSectionAccess(1, 2, 3)).toBe(true);
  });
});
