import { courseHasContentSql } from 'src/course/course-content';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { isValidSlug, slugFromName } from './slug';
import { UpdateTeacherPageDto } from './teacher-page.dto';

const REVIEWS_SHOWN = 6;

@Injectable()
export class TeacherPageService {
  constructor(@InjectRepository(UserEntity) private users: Repository<UserEntity>) {}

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

  private view(u: UserEntity) {
    return {
      slug: u.slug,
      bio: u.bio ?? '',
      city: u.city ?? '',
      subject: u.subject ?? '',
      fullName: u.fullName,
      avatar: u.avatar,
    };
  }

  /** Own settings. A teacher who has no link yet (new account) gets one here. */
  async mine(id: number) {
    const user = await this.teacherById(id);
    if (!user.slug) {
      user.slug = await this.freeSlug(user.fullName);
      await this.users.save(user);
    }
    return this.view(user);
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
    if (!user.slug) user.slug = await this.freeSlug(user.fullName);
    await this.users.save(user);
    return this.view(user);
  }

  /** Public: the teachers a visitor can browse, newest names first. */
  async list() {
    const rows = await this.users.find({
      where: { role: UserRoles.INSTRACTOR, suspended: false },
      select: { fullName: true, avatar: true, slug: true, subject: true },
      order: { fullName: 'ASC' },
      take: 24
    });
    return rows
      .filter((u) => !!u.slug)
      .map((u) => ({ fullName: u.fullName, avatar: u.avatar ?? null, slug: u.slug, subject: u.subject ?? '' }));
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
    return {
      teacher: {
        fullName: teacher.fullName,
        slug: teacher.slug,
        avatar: teacher.avatar,
        bio: teacher.bio ?? '',
        city: teacher.city ?? '',
        subject: teacher.subject ?? '',
        joinedAt: teacher.createdAt,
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
    };
  }
}
