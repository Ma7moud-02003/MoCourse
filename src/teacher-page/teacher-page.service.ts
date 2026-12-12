import { courseHasContentSql } from 'src/course/course-content';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Optional } from '@nestjs/common';
import { UserEntity } from 'src/User/user.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { BunnyService } from 'src/common/bunny/bunny.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { isValidSlug, slugFromName } from './slug';
import { UpdateTeacherPageDto } from './teacher-page.dto';
import { introVideoProblem, parseIntroVideo, whatsappDigits, whatsappProblem } from './page-extras';

const REVIEWS_SHOWN = 6;

/** The free lesson a visitor may watch: the row we need to answer with a playable link. */
interface TrialRow {
  id: number;
  courseId: number;
  title: string;
  description: string | null;
  type: string;
  videoUrl: string | null;
  videoPublicId: string | null;
  duration: number | null;
}

@Injectable()
export class TeacherPageService {
  constructor(
    @InjectRepository(UserEntity) private users: Repository<UserEntity>,
    @Optional() private bunnyService?: BunnyService,
    @Optional() private cloudinaryService?: CloudinaryService,
  ) {}

  /** A free link name made from the teacher's name: ahmed, then ahmed-2, ahmed-3 ... */
  private async freeSlug(name: string): Promise<string> {
    const base = slugFromName(name);
    for (let i = 1; i < 200; i++) {
      const candidate = i === 1 ? base : `${base.slice(0, 36)}-${i}`;
      if (isValidSlug(candidate) && !(await this.users.findOne({ where: { slug: candidate }, select: { id: true } }))) {
        return candidate;
      }
    }
    return `teacher-${Date.now().toString(36)}`;
  }

  private async teacherById(id: number) {
    const user = await this.users.findOne({ where: { id } });
    if (!user || user.role !== UserRoles.INSTRACTOR) throw new NotFoundException('Teacher not found');
    return user;
  }

  /**
   * The free lesson, only when it is really his: a lesson of one of his own courses, on a course
   * that is published and not hidden by an admin. A lesson he deleted, or one of another teacher's,
   * reads as "no free lesson" instead of an error.
   */
  private async trialRow(teacherId: number, trialLessonId: number | null): Promise<TrialRow | null> {
    if (!trialLessonId) return null;
    const rows: TrialRow[] = await this.users.query(
      `SELECT l.id, c.id AS "courseId", l.title, l.description, l.type, l."videoUrl", l."videoPublicId", l.duration
         FROM lessons l
         JOIN sections s ON s.id = l."sectionId"
         JOIN courses c ON c.id = s."courseId"
        WHERE l.id = $1 AND c."instractorId" = $2 AND s."deletedAt" IS NULL
          AND c."isPublished" = true AND c."adminHiddenReason" IS NULL
        LIMIT 1`,
      [trialLessonId, teacherId],
    );
    return rows[0] ?? null;
  }

  /** The playable link for a trial lesson's video, built per request (never stored). */
  private playbackUrl(row: TrialRow): string | null {
    if (row.type !== 'video' || !row.videoUrl) return null;
    if (BunnyService.isBunnyUrl(row.videoUrl)) {
      if (!this.bunnyService?.isConfigured() || !row.videoPublicId) return null;
      return this.bunnyService.playbackUrl(row.videoPublicId);
    }
    return this.cloudinaryService?.videoPlaybackUrl(row.videoUrl, row.videoPublicId) ?? row.videoUrl;
  }

  private view(u: UserEntity, trial: TrialRow | null) {
    return {
      slug: u.slug,
      bio: u.bio ?? '',
      city: u.city ?? '',
      subject: u.subject ?? '',
      fullName: u.fullName,
      avatar: u.avatar,
      whatsapp: u.whatsapp ?? '',
      introVideoUrl: u.introVideoUrl ?? '',
      verified: !!u.verified,
      trialLessonId: trial?.id ?? null,
      trialLessonTitle: trial?.title ?? '',
    };
  }

  /** Own settings. A teacher who has no link yet (new account) gets one here. */
  async mine(id: number) {
    const user = await this.teacherById(id);
    if (!user.slug) {
      user.slug = await this.freeSlug(user.fullName);
      await this.users.save(user);
    }
    return this.view(user, await this.trialRow(user.id, user.trialLessonId));
  }

  /** Every lesson of every course he teaches, so he can pick the free one from a list. */
  async myLessons(id: number) {
    await this.teacherById(id);
    const rows: { id: number; title: string; type: string; courseId: number; courseTitle: string }[] =
      await this.users.query(
        `SELECT l.id, l.title, l.type, c.id AS "courseId", c.title AS "courseTitle"
           FROM lessons l
           JOIN sections s ON s.id = l."sectionId"
           JOIN courses c ON c.id = s."courseId"
          WHERE c."instractorId" = $1 AND s."deletedAt" IS NULL
          ORDER BY c.title, s."order", l."order"`,
        [id],
      );
    return rows.map((r) => ({ ...r, courseId: Number(r.courseId) }));
  }

  async update(id: number, dto: UpdateTeacherPageDto) {
    const user = await this.teacherById(id);
    if (dto.slug !== undefined) {
      const slug = dto.slug.trim().toLowerCase();
      if (!isValidSlug(slug)) {
        throw new BadRequestException('Link name: 3 to 40 letters (a-z), digits or single dashes, not a reserved word');
      }
      if (slug !== user.slug) {
        const taken = await this.users.findOne({ where: { slug }, select: { id: true } });
        if (taken && taken.id !== user.id) throw new ConflictException('This link name is already used');
        user.slug = slug;
      }
    }
    if (dto.bio !== undefined) user.bio = dto.bio.trim() || null;
    if (dto.city !== undefined) user.city = dto.city.trim() || null;
    if (dto.subject !== undefined) user.subject = dto.subject.trim() || null;

    if (dto.whatsapp !== undefined) {
      const problem = whatsappProblem(dto.whatsapp);
      if (problem) throw new BadRequestException(problem);
      user.whatsapp = whatsappDigits(dto.whatsapp) ? String(dto.whatsapp).trim() : null;
    }
    if (dto.introVideoUrl !== undefined) {
      const problem = introVideoProblem(dto.introVideoUrl);
      if (problem) throw new BadRequestException(problem);
      user.introVideoUrl = String(dto.introVideoUrl).trim() || null;
    }
    if (dto.trialLessonId !== undefined) {
      if (dto.trialLessonId === null) user.trialLessonId = null;
      else {
        const row = await this.trialRow(user.id, dto.trialLessonId);
        // only a lesson on a published course of his own can be the free one
        if (!row) throw new BadRequestException('الدرس ده مش من كورس منشور عندك');
        user.trialLessonId = row.id;
      }
    }

    if (!user.slug) user.slug = await this.freeSlug(user.fullName);
    await this.users.save(user);
    return this.view(user, await this.trialRow(user.id, user.trialLessonId));
  }

  /** Public: the teachers a visitor can browse, newest names first. */
  async list() {
    const rows = await this.users.find({
      where: { role: UserRoles.INSTRACTOR, suspended: false },
      select: { fullName: true, avatar: true, slug: true, subject: true, verified: true },
      order: { fullName: 'ASC' },
      take: 24
    });
    return rows
      .filter((u) => !!u.slug)
      .map((u) => ({
        fullName: u.fullName,
        avatar: u.avatar ?? null,
        slug: u.slug,
        subject: u.subject ?? '',
        verified: !!u.verified,
      }));
  }

  /** The public page. Only public data: no email, no payment info, no ids of students. */
  async show(slugRaw: string) {
    const slug = String(slugRaw ?? '').trim().toLowerCase();
    const teacher = await this.users.findOne({ where: { slug } });
    if (!teacher || teacher.role !== UserRoles.INSTRACTOR || teacher.suspended) {
      throw new NotFoundException('Teacher not found');
    }

    // published and not hidden by an admin
    const courses: any[] = await this.users.query(
      `SELECT c.id, c.title, c.thumbnail, c.price, c."discountPrice", c.duration, c.level,
              (SELECT count(*)::int FROM enrollments e WHERE e."courseId" = c.id) AS students,
              (SELECT count(*)::int FROM lessons l JOIN sections s ON l."sectionId" = s.id WHERE s."courseId" = c.id AND s."deletedAt" IS NULL) AS lessons,
              (SELECT count(*)::int FROM reviews r WHERE r."courseId" = c.id) AS "reviewsCount",
              (SELECT round(avg(r.rateing)::numeric, 1)::float FROM reviews r WHERE r."courseId" = c.id) AS rating
         FROM courses c
        WHERE c."instractorId" = $1 AND c."isPublished" = true AND c."adminHiddenReason" IS NULL
          AND ${courseHasContentSql('c.id')}
        ORDER BY students DESC, c.id DESC`,
      [teacher.id],
    );
    const ids = courses.map((c) => c.id);

    let students = 0;
    let rating: number | null = null;
    let reviewsCount = 0;
    let reviews: any[] = [];
    if (ids.length) {
      const [{ n }] = await this.users.query(
        `SELECT count(DISTINCT e."userId")::int AS n FROM enrollments e WHERE e."courseId" = ANY($1)`,
        [ids],
      );
      students = n;
      const [agg] = await this.users.query(
        `SELECT count(*)::int AS n, round(avg(r.rateing)::numeric, 1)::float AS avg FROM reviews r WHERE r."courseId" = ANY($1)`,
        [ids],
      );
      reviewsCount = agg.n;
      rating = agg.avg;
      reviews = await this.users.query(
        `SELECT r.rateing AS rating, r.comment, r."createdAt", split_part(u."fullName", ' ', 1) AS "studentName", c.level, c.title AS "courseTitle"
           FROM reviews r JOIN users u ON u.id = r."userId" JOIN courses c ON c.id = r."courseId"
          WHERE r."courseId" = ANY($1) AND length(trim(r.comment)) > 0
          ORDER BY r."createdAt" DESC LIMIT ${REVIEWS_SHOWN}`,
        [ids],
      );
    }

    const grades = [...new Set(courses.map((c) => c.level).filter(Boolean))];
    const trialRow = await this.trialRow(teacher.id, teacher.trialLessonId);
    const trialVideo = trialRow ? this.playbackUrl(trialRow) : null;
    return {
      teacher: {
        fullName: teacher.fullName,
        slug: teacher.slug,
        avatar: teacher.avatar,
        bio: teacher.bio ?? '',
        city: teacher.city ?? '',
        subject: teacher.subject ?? '',
        joinedAt: teacher.createdAt,
        // public on purpose: this is the number he chose to put on his page
        whatsapp: whatsappDigits(teacher.whatsapp) ?? '',
        verified: !!teacher.verified,
        introVideo: parseIntroVideo(teacher.introVideoUrl),
      },
      stats: {
        courses: courses.length,
        students,
        lessons: courses.reduce((sum, c) => sum + (c.lessons ?? 0), 0),
        rating,
        reviewsCount,
      },
      grades,
      courses,
      reviews,
      // the free lesson, playable without an account; null when there is none or it is not a video
      trial:
        trialRow && trialVideo
          ? {
              id: trialRow.id,
              courseId: Number(trialRow.courseId),
              title: trialRow.title,
              description: trialRow.description ?? '',
              duration: trialRow.duration ?? null,
              videoUrl: trialVideo,
            }
          : null,
    };
  }
}
