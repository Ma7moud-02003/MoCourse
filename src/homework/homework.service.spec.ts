import { BadRequestException, NotFoundException } from '@nestjs/common';
import { HomeworkService } from './homework.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const TEACHER = 7;
const OTHER_TEACHER = 8;
const STUDENT = 21;
const COURSE = 3;
const LESSON = 40;

const PHOTO_URL = 'https://res.cloudinary.com/demo/image/upload/v1/homework/images/solution.png';
const PHOTO_ID = 'homework/images/solution';

const asset = (over: any = {}) => ({
  publicId: PHOTO_ID,
  secureUrl: PHOTO_URL,
  bytes: 2000,
  format: 'png',
  durationSeconds: null,
  folder: 'homework/images',
  resourceType: 'image',
  type: 'upload',
  ...over,
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
beforeEach(() => {
  (global as any).fetch = jest.fn().mockResolvedValue({ ok: true, status: 206, arrayBuffer: async () => PNG });
});

const lessonRow = (over: any = {}) => ({
  id: LESSON,
  title: 'الدرس الأول',
  section: { id: 5, deletedAt: null, course: { id: COURSE, title: 'رياضة تالتة ثانوي', Instractor: { id: TEACHER } } },
  ...over,
});

const homeworkRow = (over: any = {}) => ({
  id: 100,
  teacherId: TEACHER,
  courseId: COURSE,
  lessonId: LESSON,
  title: 'واجب الدرس',
  instructions: 'حل المسائل من ١ لـ ١٠',
  dueAt: null,
  maxMark: 10,
  course: { id: COURSE, Instractor: { id: TEACHER } },
  lesson: { id: LESSON, title: 'الدرس الأول', section: { id: 5, deletedAt: null } },
  ...over,
});

function make(over: {
  lesson?: any;
  homework?: any;
  homeworkList?: any[];
  submission?: any;
  submissionList?: any[];
  enroll?: any;
  roster?: any[];
  students?: number;
  marksAbove?: number;
} = {}) {
  const savedHomework: any[] = [];
  const savedSubmissions: any[] = [];

  const homeworkRepo: any = {
    create: jest.fn((row: any) => row),
    save: jest.fn(async (row: any) => {
      const withId = { ...row, id: row.id ?? 100 };
      savedHomework.push(withId);
      return withId;
    }),
    findOne: jest.fn(async () => (over.homework === null ? null : over.homework ?? homeworkRow())),
    find: jest.fn(async () => over.homeworkList ?? []),
    delete: jest.fn(async () => ({})),
  };

  const submissionsRepo: any = {
    create: jest.fn((row: any) => row),
    save: jest.fn(async (row: any) => {
      savedSubmissions.push(row);
      return { ...row, id: row.id ?? 500 };
    }),
    findOne: jest.fn(async () => over.submission ?? null),
    find: jest.fn(async () => over.submissionList ?? []),
    count: jest.fn(async () => over.marksAbove ?? 0),
    createQueryBuilder: jest.fn(() => {
      const qb: any = {
        select: () => qb,
        addSelect: () => qb,
        where: () => qb,
        groupBy: () => qb,
        getRawMany: async () => [{ homeworkId: 100, submitted: 2, pending: 1 }],
      };
      return qb;
    }),
  };

  const lessonsRepo: any = {
    findOne: jest.fn(async () => (over.lesson === null ? null : over.lesson ?? lessonRow())),
    find: jest.fn(async () => [{ id: LESSON, title: 'الدرس الأول' }]),
  };
  const coursesRepo: any = {
    findOne: jest.fn(async () => ({ id: COURSE, title: 'رياضة تالتة ثانوي', Instractor: { id: TEACHER } })),
  };
  const enrollmentsRepo: any = {
    findOne: jest.fn(async () => (over.enroll === undefined ? { id: 1, suspendedAt: null } : over.enroll)),
    find: jest.fn(async () => over.roster ?? []),
    count: jest.fn(async () => over.students ?? 2),
  };
  const notifications: any = { creatNotification: jest.fn(async () => undefined) };
  const cloud: any = { getAsset: jest.fn(async () => asset()), destroyAsset: jest.fn(async () => true) };

  const service = new HomeworkService(
    homeworkRepo,
    submissionsRepo,
    lessonsRepo,
    coursesRepo,
    enrollmentsRepo,
    notifications,
    cloud,
  );
  return { service, homeworkRepo, submissionsRepo, lessonsRepo, enrollmentsRepo, notifications, cloud, savedHomework, savedSubmissions };
}

const createDto = (over: any = {}) => ({ lessonId: LESSON, title: ' واجب الدرس ', instructions: ' حل المسائل ', ...over });

describe('الواجب: the teacher writes it', () => {
  it('hangs the homework on the lesson and copies the course from it', async () => {
    const { service, savedHomework } = make();
    const result = await service.create(TEACHER, UserRoles.INSTRACTOR, createDto({ maxMark: 10 }));

    expect(savedHomework[0]).toMatchObject({
      teacherId: TEACHER,
      courseId: COURSE,
      lessonId: LESSON,
      title: 'واجب الدرس',
      instructions: 'حل المسائل',
      maxMark: 10,
    });
    expect(result.lessonTitle).toBe('الدرس الأول');
    expect(result.submitted).toBe(0);
  });

  it('refuses a lesson of another teacher, and says the same thing as for a missing one', async () => {
    const { service } = make();
    await expect(service.create(OTHER_TEACHER, UserRoles.INSTRACTOR, createDto())).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.create(OTHER_TEACHER, UserRoles.INSTRACTOR, createDto())).rejects.toThrow('Lesson not found');
  });

  it('refuses a lesson inside a unit the teacher deleted', async () => {
    const lesson = lessonRow({ section: { id: 5, deletedAt: new Date(), course: { id: COURSE, Instractor: { id: TEACHER } } } });
    const { service } = make({ lesson });
    await expect(service.create(TEACHER, UserRoles.INSTRACTOR, createDto())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('tells every student of the course, and skips a suspended one', async () => {
    const roster = [
      { id: 1, suspendedAt: null, user: { id: 21, fullName: 'يوسف' } },
      { id: 2, suspendedAt: new Date(), user: { id: 22, fullName: 'منى' } },
      { id: 3, suspendedAt: null, user: { id: 23, fullName: 'كريم' } },
    ];
    const { service, notifications } = make({ roster });
    await service.create(TEACHER, UserRoles.INSTRACTOR, createDto());

    const told = notifications.creatNotification.mock.calls.map((call: any[]) => call[1]);
    expect(told).toEqual([21, 23]);
  });

  it('refuses a deadline that is not a date', async () => {
    const { service } = make();
    await expect(service.create(TEACHER, UserRoles.INSTRACTOR, createDto({ dueAt: 'بكرة' }))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses a total mark below a mark already written', async () => {
    const { service } = make({ marksAbove: 1 });
    await expect(service.update(TEACHER, UserRoles.INSTRACTOR, 100, { maxMark: 5 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('changes the words and the deadline of a homework', async () => {
    const { service, savedHomework } = make();
    await service.update(TEACHER, UserRoles.INSTRACTOR, 100, { title: 'واجب تاني', dueAt: '2026-12-20T21:00:00.000Z' });
    expect(savedHomework[0].title).toBe('واجب تاني');
    expect(savedHomework[0].dueAt).toBeInstanceOf(Date);
  });
});

describe('الواجب: the teacher corrects it', () => {
  const handedIn = () => ({
    id: 500,
    homeworkId: 100,
    studentId: STUDENT,
    images: [{ url: PHOTO_URL, publicId: PHOTO_ID }],
    note: null,
    submittedAt: new Date(),
    reviewedAt: null,
    mark: null,
    feedback: null,
  });

  it('refuses a student who never handed in', async () => {
    const { service } = make({ submission: null });
    await expect(
      service.review(TEACHER, UserRoles.INSTRACTOR, 100, { studentId: STUDENT, feedback: 'تمام' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses an empty correction: no words and no mark', async () => {
    const { service } = make({ submission: handedIn() });
    await expect(service.review(TEACHER, UserRoles.INSTRACTOR, 100, { studentId: STUDENT })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses a mark above the total', async () => {
    const { service } = make({ submission: handedIn() });
    await expect(
      service.review(TEACHER, UserRoles.INSTRACTOR, 100, { studentId: STUDENT, mark: 11 }),
    ).rejects.toThrow('The mark is out of 10');
  });

  it('refuses a mark on a homework that has no marks', async () => {
    const { service } = make({ homework: homeworkRow({ maxMark: null }), submission: handedIn() });
    await expect(
      service.review(TEACHER, UserRoles.INSTRACTOR, 100, { studentId: STUDENT, mark: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('saves the correction, marks it corrected and tells the student', async () => {
    const { service, savedSubmissions, notifications } = make({ submission: handedIn() });
    const result = await service.review(TEACHER, UserRoles.INSTRACTOR, 100, {
      studentId: STUDENT,
      mark: 8,
      feedback: ' السؤال التالت ناقص ',
    });

    expect(result.mark).toBe(8);
    expect(result.feedback).toBe('السؤال التالت ناقص');
    expect(result.reviewedAt).toBeInstanceOf(Date);
    expect(savedSubmissions[0].reviewedAt).toBeInstanceOf(Date);
    expect(notifications.creatNotification.mock.calls[0][1]).toBe(STUDENT);
  });

  it('refuses a correction on another teacher’s homework', async () => {
    const { service } = make({ submission: handedIn() });
    await expect(
      service.review(OTHER_TEACHER, UserRoles.INSTRACTOR, 100, { studentId: STUDENT, feedback: 'تمام' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists the whole roster, with the solution that arrived and the one that did not', async () => {
    const roster = [
      { id: 1, suspendedAt: null, user: { id: 21, fullName: 'يوسف أحمد', email: 'a@b.c' } },
      { id: 2, suspendedAt: null, user: { id: 22, fullName: 'منى إبراهيم', email: 'd@e.f' } },
    ];
    const { service } = make({ roster, submissionList: [handedIn()] });
    const result = await service.getForTeacher(TEACHER, UserRoles.INSTRACTOR, 100);

    expect(result.students.map((s: any) => s.fullName)).toEqual(['يوسف أحمد', 'منى إبراهيم']);
    expect(result.students[0].submission).not.toBeNull();
    expect(result.students[1].submission).toBeNull();
    expect(result.submitted).toBe(1);
    expect(result.pending).toBe(1);
  });
});

describe('الواجب: the student hands it in', () => {
  const dto = { images: [{ url: PHOTO_URL, publicId: PHOTO_ID }], note: 'حليت كل حاجة' };

  it('refuses a student who is not in the course', async () => {
    const { service } = make({ enroll: null });
    await expect(service.submit(STUDENT, 100, dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a suspended student', async () => {
    const { service } = make({ enroll: { id: 1, suspendedAt: new Date() } });
    await expect(service.submit(STUDENT, 100, dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to change a solution the teacher already corrected', async () => {
    const { service } = make({
      submission: { id: 500, homeworkId: 100, studentId: STUDENT, images: [], reviewedAt: new Date() },
    });
    await expect(service.submit(STUDENT, 100, dto)).rejects.toThrow('The teacher already corrected this homework');
  });

  it('stores the photos Cloudinary confirmed, and the student’s own words', async () => {
    const { service, savedSubmissions } = make();
    await service.submit(STUDENT, 100, dto);

    expect(savedSubmissions[0].images).toEqual([{ url: PHOTO_URL, publicId: PHOTO_ID }]);
    expect(savedSubmissions[0].note).toBe('حليت كل حاجة');
    expect(savedSubmissions[0].submittedAt).toBeInstanceOf(Date);
  });

  it('replaces the old photos when he hands in again, and deletes the one he dropped', async () => {
    const { service, cloud } = make({
      submission: {
        id: 500,
        homeworkId: 100,
        studentId: STUDENT,
        images: [
          { url: PHOTO_URL, publicId: PHOTO_ID },
          { url: 'https://res.cloudinary.com/demo/image/upload/v1/homework/images/old.png', publicId: 'homework/images/old' },
        ],
        reviewedAt: null,
      },
    });
    await service.submit(STUDENT, 100, dto);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('homework/images/old');
    expect(cloud.destroyAsset).not.toHaveBeenCalledWith(PHOTO_ID);
  });

  it('refuses a photo that is not in the homework folder', async () => {
    const { service, cloud } = make();
    // a picture the student uploaded somewhere else (an exam picture, say) is not a homework photo
    const otherUrl = 'https://res.cloudinary.com/demo/image/upload/v1/exam/images/other.png';
    const otherId = 'exam/images/other';
    cloud.getAsset.mockResolvedValue(asset({ folder: 'exam/images', publicId: otherId, secureUrl: otherUrl }));
    await expect(
      service.submit(STUDENT, 100, { images: [{ url: otherUrl, publicId: otherId }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith(otherId);
  });

  it('shows the homework of a lesson with his own solution only', async () => {
    const mine = { id: 500, homeworkId: 100, studentId: STUDENT, images: [], reviewedAt: null, mark: null };
    const { service, submissionsRepo } = make({
      homeworkList: [homeworkRow()],
      submissionList: [mine],
    });
    const result = await service.listForLesson(STUDENT, LESSON);

    expect(result.homework).toHaveLength(1);
    expect(result.homework[0].submission).toMatchObject({ studentId: STUDENT });
    // the query asks for his own solutions, never the whole class
    expect(submissionsRepo.find.mock.calls[0][0].where.studentId).toBe(STUDENT);
  });

  it('refuses the lesson of a course he is not in', async () => {
    const { service } = make({ enroll: null });
    await expect(service.listForLesson(STUDENT, LESSON)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('gives a student his own homework with his own solution', async () => {
    const mine = { id: 500, homeworkId: 100, studentId: STUDENT, images: [], reviewedAt: null, mark: null };
    const { service } = make({ submission: mine });
    const result = await service.getForStudent(STUDENT, 100);
    expect(result.lessonTitle).toBe('الدرس الأول');
    expect(result.submission).toMatchObject({ studentId: STUDENT });
  });

  it('refuses one homework to a student who is not in the course', async () => {
    const { service } = make({ enroll: null });
    await expect(service.getForStudent(STUDENT, 100)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes a homework with the photos of the solutions handed in', async () => {
    const { service, cloud, homeworkRepo } = make({
      submissionList: [
        { id: 500, studentId: STUDENT, images: [{ url: PHOTO_URL, publicId: PHOTO_ID }] },
      ],
    });
    await service.remove(TEACHER, UserRoles.INSTRACTOR, 100);
    expect(homeworkRepo.delete).toHaveBeenCalledWith({ id: 100 });
    expect(cloud.destroyAsset).toHaveBeenCalledWith(PHOTO_ID);
  });
});

describe('الواجب: "واجباتي" — every homework the student has', () => {
  const course2 = { id: 9, title: 'كورس النهايات' };

  it('lists the homework of the courses he is in, newest first, with where he stands on each', async () => {
    const corrected = {
      id: 501,
      homeworkId: 100,
      studentId: STUDENT,
      images: [],
      submittedAt: '2026-12-08T10:00:00.000Z',
      reviewedAt: '2026-12-08T12:00:00.000Z',
      mark: 8,
    };
    const { service } = make({
      roster: [
        { id: 1, suspendedAt: null, course: { id: COURSE, title: 'رياضة تالتة ثانوي' } },
        { id: 2, suspendedAt: null, course: course2 },
      ],
      homeworkList: [
        homeworkRow(),
        homeworkRow({
          id: 101,
          courseId: 9,
          title: 'واجب تاني',
          lesson: { id: 41, title: 'درس تاني', section: { id: 6, deletedAt: null } },
        }),
      ],
      submissionList: [corrected],
    });

    const result = await service.listForStudent(STUDENT);

    expect(result.homework).toHaveLength(2);
    expect(result.homework[0]).toMatchObject({
      id: 100,
      courseId: COURSE,
      courseTitle: 'رياضة تالتة ثانوي',
      lessonTitle: 'الدرس الأول',
      state: 'reviewed',
      mark: 8,
      maxMark: 10,
    });
    // the one he never handed in says so, and carries no mark
    expect(result.homework[1]).toMatchObject({ id: 101, courseTitle: 'كورس النهايات', state: 'new', mark: null });
  });

  it('asks for his own solutions only', async () => {
    const { service, submissionsRepo } = make({
      roster: [{ id: 1, suspendedAt: null, course: { id: COURSE, title: 'رياضة' } }],
      homeworkList: [homeworkRow()],
    });
    await service.listForStudent(STUDENT);
    expect(submissionsRepo.find.mock.calls[0][0].where.studentId).toBe(STUDENT);
  });

  it('leaves out a course he was suspended from and a homework inside a deleted unit', async () => {
    const { service } = make({
      roster: [
        { id: 1, suspendedAt: null, course: { id: COURSE, title: 'رياضة' } },
        { id: 2, suspendedAt: new Date(), course: course2 },
      ],
      homeworkList: [
        homeworkRow(),
        homeworkRow({
          id: 102,
          title: 'واجب في وحدة متمسوحة',
          lesson: { id: 42, title: 'درس', section: { id: 7, deletedAt: new Date() } },
        }),
      ],
    });
    const result = await service.listForStudent(STUDENT);
    expect(result.homework.map((row) => row.id)).toEqual([100]);
  });

  it('is empty for a student who is in no course, without asking for any homework', async () => {
    const { service, homeworkRepo } = make({ roster: [] });
    const result = await service.listForStudent(STUDENT);
    expect(result.homework).toEqual([]);
    expect(homeworkRepo.find).not.toHaveBeenCalled();
  });
});
