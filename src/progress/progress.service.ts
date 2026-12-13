import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ProgressEntity } from './progress.entity';
import { Repository } from 'typeorm';
import { CreatProgressDto } from './creatProg.dto.ts/creatProg.dto';
import { LessonService } from 'src/lesson/lesson.service';
import { SectionService } from 'src/section/section.service';
import { UpdateProgressDto } from './creatProg.dto.ts/updateProg.dto';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { LessonType } from 'src/utils/enums/lessonType.enum';

@Injectable()
export class ProgressService {
    // The browser now sends the position when the student opens the lesson, when he pauses and when he
    // leaves, instead of every minute. These two numbers keep that honest: a write inside the gap is
    // answered with the stored progress instead of touching the database, unless the student really
    // moved (a pause 10 s after opening is still worth keeping) or he finished the lesson.
    private static readonly MIN_WRITE_GAP_MS = 30_000;
    private static readonly WORTH_KEEPING_SECONDS = 15;
    // The longest lesson a player may claim. Anything above this is not a video length.
    private static readonly MAX_PLAYER_DURATION = 12 * 60 * 60;
    private readonly logger = new Logger(ProgressService.name);
    constructor(
        @InjectRepository(ProgressEntity)
        private progressRepo: Repository<ProgressEntity>,
        private lessonService: LessonService,
        private sectionService: SectionService,
        private enrollService: EnrollmentService) { }

    public async createProgress(dto: CreatProgressDto, userId: number) {
        const { lessonId } = dto;
        if (!userId || !lessonId) throw new BadRequestException();
        const verifyed = await this.verifyStudentEnrollment(dto.lessonId, userId)
        if (!verifyed) throw new UnauthorizedException()
        const progress = this.progressRepo.create({
            user: { id: userId },
            lesson: { id: lessonId }
        })
        return await this.progressRepo.save(progress);
    }

    /**
     *  get single progress for each student and creat one if not created
     * @param lessonId 
     * @param userId 
     * @returns  student progress if enorlls
     */
    public async getSingleProgress(lessonId: number, userId: number) {
        const verifyed = await this.verifyStudentEnrollment(lessonId, userId);
        if (!verifyed) throw new UnauthorizedException('You Need To Purchase This Course Frist');
        let progress = await this.progressRepo.findOne({
            where: { lesson: { id: lessonId }, user: { id: userId } }
        })
        if (!progress) { progress = await this.createProgress({ lessonId }, userId) }
        return progress;
    }

    /**
     * Updateing Progress in lesseon for student
     * @param dto 
     * @param userId 
     * @returns  new updated progress
     */
    public async updateProgress(dto: UpdateProgressDto, userId: number) {
        if (dto.lastPosition == null || !dto.lessonId) throw new BadRequestException();
        const progress = await this.getSingleProgress(dto.lessonId, userId);
        const lesson = await this.lessonService.getLessonForDeveopment(dto.lessonId);
        if (!lesson) throw new BadRequestException();
        const isVideo = lesson.type === LessonType.VIDEO;
        const asked = Math.floor(dto.lastPosition);
        let position: number;
        let reachedEnd: boolean;
        if (isVideo) {
            // video lessons: 90% watched means completed. The length comes from the lesson row, or from
            // the player when the row has none (Bunny reports a video's length only after processing).
            const total = lesson.duration || this.playerDuration(dto.duration) || 0;
            if (!total) throw new BadRequestException();
            // the latest place the student reached (not the furthest), clamped to the lesson length,
            // so "continue where you stopped" opens the right spot even after going back. The number the
            // browser sends is never stored as it is: it has to fit inside the lesson.
            position = Math.min(Math.max(asked, 0), total);
            reachedEnd = (position * 100) / total >= 90;
        } else {
            // pdf and text lessons have no duration: the position is just saved (never negative), and the
            // student finishes the lesson by sending completed: true. A completed lesson stays completed.
            position = Math.max(asked, 0);
            reachedEnd = dto.completed === true;
        }
        // too soon after the last write, and he did not really move: keep what is stored
        if (!this.worthWriting(progress, position, reachedEnd)) return progress;
        progress.lastPosition = position;
        if (reachedEnd) {
            progress.completed = true;
            progress.completedAt ??= new Date();
            await this.progressRepo.save(progress);
            const sectionId = lesson.section.id;
            const section = await this.sectionService.getSection(sectionId);
            if (!section) return;
            const courseId = section.course.id;
            const courseProgress = await this.getCourseProgress(courseId, userId);
            const persentage = courseProgress.persentage;
            if (persentage >= 90) {
                // The lesson progress is already saved above, so a problem while completing the course must not turn
                // this request into an error. It is awaited (no unhandled rejection that can stop the server) and
                // logged.
                try {
                    await this.enrollService.markLessonsFinished(courseId, userId);
                } catch (e) {
                    this.logger.error(`Completing course ${courseId} for student ${userId} failed: ${(e as Error)?.message}`, (e as Error)?.stack);
                }
            };
            return progress;
        }
        return await this.progressRepo.save(progress);
    }


    /**
     * The length of the video as the player knows it, or 0 when the number cannot be a length.
     */
    private playerDuration(sent?: number) {
        if (!sent || sent <= 0 || sent > ProgressService.MAX_PLAYER_DURATION) return 0;
        return sent;
    }

    /**
     * Should this save reach the database? One write per lesson per student inside the gap is enough:
     * the browser sends a handful of saves now, but a script could still hammer the endpoint.
     * A save always goes through when the lesson is finished, when he really moved (so a short pause
     * still keeps its second), or when nothing was stored for this lesson yet (the row was just opened).
     */
    private worthWriting(progress: ProgressEntity, position: number, reachedEnd: boolean) {
        if (reachedEnd) return true;
        const lastWrite = progress.updatedAt ? new Date(progress.updatedAt).getTime() : 0;
        const created = progress.startedAt ? new Date(progress.startedAt).getTime() : lastWrite;
        // a row that was created by opening the lesson and never written to yet
        if (!lastWrite || Math.abs(lastWrite - created) < 1000) return true;
        if (Date.now() - lastWrite >= ProgressService.MIN_WRITE_GAP_MS) return true;
        return Math.abs(position - progress.lastPosition) >= ProgressService.WORTH_KEEPING_SECONDS;
    }

    /**
     * verify if student own this course
     * @param lessonId 
     * @param userId 
     * @returns  true or false 
     */
    public async verifyStudentEnrollment(lessonId: number, userId: number) {
        const sectionId = await this.lessonService.getLessonSectionId(lessonId);
        if (!sectionId) throw new BadRequestException();
        const section = await this.sectionService.getSection(sectionId);
        if (!section) throw new BadRequestException();
        const courseId = section.course.id;
        if (!courseId) throw new BadRequestException();
        const verifyed = await this.lessonService.verifyStudentSectionAccess(userId, sectionId, courseId);
        return !!verifyed;
    }

    /**
     *  get number of lessons in the course
     * @param userId 
     * @param courseId 
     * @returns  number of lessons
     */
    public async getCompletedLessensCount(userId: number, courseId: number) {
        return await this.progressRepo.count({
            where: {
                user: { id: userId },
                completed: true, lesson: {
                    section: {
                        course: { id: courseId }
                    }
                }
            }
        })
    }

    /**
     * progress of one student in a course, for the course's own instructor
     */
    public async getStudentProgressForInstructor(courseId: number, studentId: number, insId: number) {
        await this.enrollService.assertInstructorCanViewStudent(courseId, studentId, insId);
        return await this.getCourseProgress(courseId, studentId);
    }

    /**
     * Per-lesson progress of one student in a course, for the course's own instructor.
     * Every lesson of the course is listed (in section and lesson order), watched or not.
     */
    public async getStudentLessonsProgressForInstructor(courseId: number, studentId: number, insId: number) {
        await this.enrollService.assertInstructorCanViewStudent(courseId, studentId, insId);
        const rows: any[] = await this.progressRepo.manager.query(
            `SELECT s.id AS "sectionId", s.title AS "sectionTitle", l.id AS "lessonId", l.title AS "title", l.duration AS "duration",
                    p.completed AS "completed", p."lastPosition" AS "lastPosition", p."completedAt" AS "completedAt"
             FROM sections s
             JOIN lessons l ON l."sectionId" = s.id
             LEFT JOIN progreses p ON p."lessonId" = l.id AND p."userId" = $2
             WHERE s."courseId" = $1 AND s."deletedAt" IS NULL
             ORDER BY s."order" ASC, s.id ASC, l."order" ASC, l.id ASC`, [courseId, studentId]);
        const lessons = rows.map(r => ({
            sectionId: Number(r.sectionId), sectionTitle: r.sectionTitle,
            lessonId: Number(r.lessonId), title: r.title,
            duration: r.duration == null ? null : Number(r.duration),
            completed: r.completed === true,
            lastPosition: r.lastPosition == null ? 0 : Number(r.lastPosition),
            completedAt: r.completedAt ?? null,
        }));
        const completedLessons = lessons.filter(l => l.completed).length;
        const totalLessons = lessons.length;
        return {
            courseId, studentId, totalLessons, completedLessons,
            persentage: totalLessons > 0 ? (completedLessons * 100) / totalLessons : 0,
            lessons,
        };
    }

    /**
     * Where the student should continue in a course: the lesson they touched last, with the second they stopped at.
     * A student who has not started gets the first lesson at second 0. A course with no lessons gives null.
     */
    public async getResumePoint(courseId: number, userId: number) {
        const enrolled = await this.lessonService.verifyStudentEnrollment(userId, courseId);
        if (!enrolled) throw new UnauthorizedException('You Need To Purchase This Course Frist');
        const last: any[] = await this.progressRepo.manager.query(
            `SELECT l.id AS "lessonId", l.title AS "title", l.duration AS "duration", p."lastPosition" AS "lastPosition", p.completed AS "completed"
             FROM progreses p
             JOIN lessons l ON l.id = p."lessonId"
             JOIN sections s ON s.id = l."sectionId"
             WHERE p."userId" = $1 AND s."courseId" = $2 AND s."deletedAt" IS NULL
             ORDER BY p."updatedAt" DESC, p.id DESC LIMIT 1`, [userId, courseId]);
        const row = last[0] ?? (await this.progressRepo.manager.query(
            `SELECT l.id AS "lessonId", l.title AS "title", l.duration AS "duration", 0 AS "lastPosition", false AS "completed"
             FROM lessons l JOIN sections s ON s.id = l."sectionId"
             WHERE s."courseId" = $1 AND s."deletedAt" IS NULL
             ORDER BY s."order" ASC, s.id ASC, l."order" ASC, l.id ASC LIMIT 1`, [courseId]))[0];
        if (!row) return null;
        return {
            lessonId: Number(row.lessonId), title: row.title,
            duration: row.duration == null ? null : Number(row.duration),
            lastPosition: Number(row.lastPosition ?? 0), completed: row.completed === true,
        };
    }

    /**
     *  getting progress of entire course 
     * @param courseId 
     * @param userId 
     * @returns  number of progressing 
     */
    public async getCourseProgress(courseId: number, userId: number) {
        if (!courseId || !userId) throw new BadRequestException();
        const completedLessons = await this.getCompletedLessensCount(userId, courseId);

        const lessonsCount = await this.lessonService.getLessonsCout(courseId);
        if (!lessonsCount) throw new BadRequestException();
        const persentage = (completedLessons * 100) / lessonsCount;
        return { totalLesoons: lessonsCount, completedLessons: completedLessons, persentage }
    }

    

/** instractor dashboared
 * getting most completed lesson
 * @param insId 
 * @returns lesson
 */
    public async getMostCompletedLesson(insId: number) {
        const mostWatched = await this.progressRepo.createQueryBuilder('progress').
            innerJoin('progress.lesson', 'lesson').innerJoin('lesson.section', 'section').innerJoin('section.course', 'course')
            .where('course.instractorId=:insId', { insId }).andWhere('progress.completed=:completed', {
                completed: true
            }).select('lesson.id', 'lessonId').addSelect('lesson.title', 'lessonTitle').addSelect('COUNT(progress.id)', 'watchedCount')
            .groupBy('lesson.id').limit(1).orderBy('"watchedCount"', 'DESC').addOrderBy('lesson.id', 'ASC').getRawOne();
        return mostWatched;
    }

    /**
     * get Last lesson to continu learning 
     * @param studentId 
     * @returns last lesson 
     */
    public async getLastLessonForStudnt(studentId:number){
     const lastLesson =await this.progressRepo.findOne({
        where:{user:{id:studentId}},order:{updatedAt:'DESC',id:'DESC'},relations:{lesson:true},select:{lesson:{
            title:true,id:true,order:true
        }}
     }
     )
     return lastLesson;

    }
}
