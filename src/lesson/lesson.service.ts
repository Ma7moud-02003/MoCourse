import { pdfMaxBytes, videoMaxBytes } from 'src/common/upload/upload.config';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import { readFile } from 'fs/promises';
import { assertPdfFile } from 'src/utils/upload-validation';
import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable,
NotFoundException, Optional, PayloadTooLargeException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessonsEntity } from './lessons.entity';
import { assertNoExamAttempts } from 'src/quiz/exam-guard';
import { IsNull, Repository } from 'typeorm';
import { CreateLessonDto } from './dtos/lessin.dto';
import { SectionService } from 'src/section/section.service';
import { CourseService } from 'src/course/course.service';
import { UpdateLessonDto } from './dtos/updateLesson.dto';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { LessonType } from 'src/utils/enums/lessonType.enum';
import { UploadApiResponse } from 'cloudinary';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { BunnyService, BUNNY_URL_PREFIX } from 'src/common/bunny/bunny.service';
import { CommissionService } from 'src/commission/commission.service';


@Injectable()
export class LessonService {
    constructor(
        @InjectRepository(LessonsEntity)
        private lessonRepo: Repository<LessonsEntity>,
        private sectionService: SectionService,
        @Inject(forwardRef(() => CourseService))
        private courseService: CourseService,
        private cloudinaryService: CloudinaryService,
        private enrollService: EnrollmentService,
        private commission: CommissionService,
        @Optional() private bunnyService?: BunnyService,


    ) { }

    /**
     * add new lesson
     * @param dto 
     * @param insId 
     * @returns 
     */
    public async addLesson(dto: CreateLessonDto, insId: number) {
        if (!insId || !dto.title  || !dto.sectionId || !dto.type) throw new BadRequestException('Required Values are not Provided');
        await this.assertInstractorOwnsSection(dto.sectionId, insId)
        // platform commission: an unpaid month past its due date blocks new lessons
        // (the lessons that already exist stay up and his students keep their access)
        await this.commission.assertCanAddContent(insId);
        // a deleted unit takes no new lessons: restore it first
        const target = await this.sectionService.getSection(dto.sectionId);
        if (target?.deletedAt) throw new BadRequestException('This section was deleted, restore it first');
        // creation
        const lesson = this.lessonRepo.create({
            ...dto,
            section: { id: dto.sectionId }
        })
        const saved = await this.lessonRepo.save(lesson);
        // a new lesson on a course the teacher had ended: the course goes back to open
        await this.reopenCourseOfSection(dto.sectionId);
        return saved;

    }


    public async getLesson(lessonId: number, userId: number, role?: UserRoles) {
        if (!lessonId || !userId) throw new BadRequestException();
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        });
        if (!lesson) throw new NotFoundException('Lesson Not Found');
        const sectionId = lesson?.section.id;
        if (!sectionId) throw new BadRequestException('No Section Is Found To This Lesson');
        // a draft course's lessons (even previews) are visible only to its owner or an already enrolled student
        const sectionForCourse = await this.sectionService.getSection(sectionId);
        const lessonCourseId = sectionForCourse?.course.id;
        if (!lessonCourseId) throw new BadRequestException();
        if (!(await this.courseService.canViewCourse(lessonCourseId, userId, role))) throw new NotFoundException('Lesson Not Found');
        const isUserOwnTheCourse = await this.verifyInstractorPeriorty(sectionId, userId);
        // a lesson of a deleted unit is hidden from everybody except the teacher who owns it
        if (sectionForCourse?.deletedAt && !isUserOwnTheCourse) throw new NotFoundException('Lesson Not Found');
        if (lesson.isPreview) return this.withPlayback(lesson);
        if (isUserOwnTheCourse) return this.withPlayback(await this.lessonRepo.findOne({ where: { id: lessonId } }));
        const section = await this.sectionService.getSection(sectionId);
        const courseId = section?.course.id;
        if (!courseId) throw new BadRequestException();
        // access is per section: a whole-course purchase opens every section, a section purchase only its own
        const verifyed = await this.enrollService.verifyStudentSectionAccess(userId, sectionId, courseId);
        if (!verifyed) throw new UnauthorizedException('You need to purchase this section');
        return this.withPlayback(lesson);
    }

    /** A copy of the lesson whose videoUrl is the playable (signed) link. Never saved back to the database. */
    private withPlayback<T extends { videoUrl?: string; videoPublicId?: string } | null>(lesson: T): T {
        if (!lesson) return lesson;
        if (BunnyService.isBunnyUrl(lesson.videoUrl) && this.bunnyService?.isConfigured() && lesson.videoPublicId) {
            // Bunny video: a fresh, time-limited HLS link (the stored value is only "bunny:<guid>")
            return { ...lesson, videoUrl: this.bunnyService.playbackUrl(lesson.videoPublicId) } as T;
        }
        return { ...lesson, videoUrl: this.cloudinaryService.videoPlaybackUrl(lesson.videoUrl, lesson.videoPublicId) } as T;
    }


    public async getSectiionLessons(sectionId: number, userId: number, role?: UserRoles) {
        if (!sectionId || !userId) throw new BadRequestException();
        const listSection = await this.sectionService.getSection(sectionId);
        if (!listSection) throw new BadRequestException('No section Provided');
        // a draft course's lesson list is visible only to its owner or an already enrolled student
        if (!(await this.courseService.canViewCourse(listSection.course.id, userId, role))) throw new NotFoundException('Section not found');
        const vrified = await this.verifyInstractorPeriorty(sectionId, userId);
        if (listSection.deletedAt && !vrified) throw new NotFoundException('Section not found');
        if (vrified) {
            const own = await this.lessonRepo.find({
            where: { section: { id: sectionId } },
            order: { order: 'ASC' }
        });
            return own.map((l) => this.withPlayback(l));
        }
        return await this.lessonRepo.find({
            where: { section: { id: sectionId } },
            select: { id: true, isPreview: true, order: true, title: true, duration: true }
            , order: { order: 'ASC' }
        });
    }


    async updateLessone(lessonId: number, dto: UpdateLessonDto, insId: number) {
        if (!lessonId) throw new BadRequestException();
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        })
        if (!lesson) throw new NotFoundException('Lesson Not Found');
        await this.assertInstractorOwnsSection(lesson.section.id, insId);
        lesson.title = dto.title ?? lesson.title;
        lesson.description = dto.description ?? lesson.description;
        lesson.order = dto.order ?? lesson.order;
        lesson.type = dto.type ?? lesson.type;
        lesson.content = dto.content ?? lesson.content;
        lesson.isPreview = dto.isPreview ?? lesson.isPreview;
        // editing a lesson (a title, a description) does not reopen the course: only new content does
        return await this.lessonRepo.save(lesson);
    }

    /**
     * A lesson changed, so the course is not the course the teacher ended any more: it goes back to
     * open and the certificates given for it are taken back (EnrollmentService.reopenOnContentChange).
     * A failure here must not undo the lesson the teacher just saved, so it is logged, not thrown.
     */
    private async reopenCourseOfSection(sectionId: number) {
        try {
            const course = await this.sectionService.getCourseBySectionId(sectionId);
            if (course?.id) await this.enrollService.reopenOnContentChange(course.id);
        } catch (e) {
            console.error(`Reopening the course of section ${sectionId} failed: ${(e as Error)?.message}`);
        }
    }


     async deleteLesson(lessonId: number, insId: number) {
        if (!lessonId || !insId) throw new BadRequestException('Required values are not provided');
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }
        })
        if (!lesson) throw new NotFoundException('Lesson Not Found');
        await this.assertInstractorOwnsSection(lesson.section.id, insId);
        // exams linked to a lesson (legacy data) are deleted with it: refuse if a student attempted one
        const bunnyGuid = BunnyService.isBunnyUrl(lesson.videoUrl) ? lesson.videoPublicId : null;
        const removed = await this.lessonRepo.manager.transaction(async (manager) => {
            await assertNoExamAttempts(manager, { lesson: { id: lessonId } }, 'Students already attempted an exam in this lesson, so it cannot be deleted');
            return await manager.remove(lesson);
        });
        // free the stored media once the lesson is gone: Bunny for the streamed videos,
        // Cloudinary for the older videos and for the PDF files. Best-effort: a provider
        // problem must not block the delete (destroyAsset never throws).
        if (bunnyGuid) await this.bunnyService?.deleteVideo(bunnyGuid);
        else if (lesson.videoPublicId) await this.cloudinaryService.destroyAsset(lesson.videoPublicId, 'video');
        if (lesson.pdfPublicId) await this.cloudinaryService.destroyAsset(lesson.pdfPublicId, 'raw');
        await this.reopenCourseOfSection(lesson.section.id);
        return removed;
    }

    // uploade Part 
    async updateLesson_Upload(file: Express.Multer.File, lessonId: number, insId: number) {
        if (!file || !lessonId || !insId) throw new BadRequestException('Required values are not provided');
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        })
        if (!lesson) throw new NotFoundException('Lesson Not Found');
        await this.assertInstractorOwnsSection(lesson.section.id, insId);
        let resulte: UploadApiResponse;
        switch (lesson.type) {
            case LessonType.VIDEO: {
                if (!file.mimetype.startsWith('video/')) throw new BadRequestException('This lessen type acccept only Vido')
                if (file.path) {
                    // disk-backed upload: streamed from the temp file, never fully in memory
                    const video = await this.cloudinaryService.uploadVideoFromPath(file.path, 'course/vidoes');
                    lesson.videoUrl = video.url;
                    lesson.videoPublicId = video.publicId;
                    lesson.duration = video.durationSeconds;
                } else {
                    resulte = await this.cloudinaryService.uploadFile(file, 'course/vidoes', 'video');
                    lesson.videoUrl = resulte.secure_url;
                    lesson.videoPublicId = resulte.public_id;
                    lesson.duration = Math.round(resulte.duration)
                }
                break
            }
            case LessonType.PDF: {
                // PDFs have their own limit (PDF_MAX_UPLOAD_BYTES), checked before the file is read into memory
                if ((file.size ?? file.buffer?.length ?? 0) > pdfMaxBytes()) throw new PayloadTooLargeException('PDF is too large');
                if (file.path && !file.buffer) file = { ...file, buffer: await readFile(file.path) };
                assertPdfFile(file);
                resulte = await this.cloudinaryService.uploadFile(file, 'course/pdfs', 'raw');
                lesson.pdfUrl = resulte.secure_url;
                lesson.pdfPublicId = resulte.public_id;
                break;
            }
            default: throw new BadRequestException('This lesson does not support file upload');
        }
        return await this.lessonRepo.save(lesson);

    }

    /**
     * Direct upload: the browser already sent the file to Cloudinary (see /api/upload/sign). We look the
     * asset up at Cloudinary, check folder/type/size/content for the lesson's kind, then save it.
     */
    async attachLesson_File(publicId: string, lessonId: number, insId: number) {
        if (!publicId || !lessonId || !insId) throw new BadRequestException('Required values are not provided');
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        })
        if (!lesson) throw new NotFoundException('Lesson Not Found');
        await this.assertInstractorOwnsSection(lesson.section.id, insId);
        const kind = lesson.type === LessonType.VIDEO ? 'video' : lesson.type === LessonType.PDF ? 'pdf' : null;
        if (!kind) throw new BadRequestException('This lesson does not support file upload');
        if (kind === 'video' && this.bunnyService?.isConfigured() && BunnyService.isGuid(publicId)) {
            return this.attachBunnyVideo(lesson, publicId);
        }
        const spec = kindSpec(kind);
        const asset = await this.cloudinaryService.getAsset(publicId, spec.resourceType, spec.type);
        const verified = await verifyUploadedAsset(kind, asset, () =>
            this.cloudinaryService.destroyAsset(publicId, spec.resourceType, spec.type));
        if (kind === 'video') {
            lesson.videoUrl = verified.secureUrl;
            lesson.videoPublicId = verified.publicId;
            lesson.duration = verified.durationSeconds ?? lesson.duration;
        } else {
            lesson.pdfUrl = verified.secureUrl;
            lesson.pdfPublicId = verified.publicId;
        }
        return await this.lessonRepo.save(lesson);
    } 
    /** A video the browser uploaded straight to Bunny: confirm it exists and is not empty or over the cap, then save it. */
    private async attachBunnyVideo(lesson: LessonsEntity, guid: string) {
        const bunny = this.bunnyService!;
        const info = await bunny.getVideo(guid);
        // 0 = nothing uploaded yet, 5 = error, 6 = upload failed. 1-3 (uploaded, processing) are fine: Bunny reports
        // the size only after processing, so the size cap is enforced when it is known.
        if (info.status === 0 || info.status >= 5) throw new BadRequestException('Uploaded file is empty or failed');
        if (info.bytes > videoMaxBytes()) {
            await bunny.deleteVideo(guid);
            throw new PayloadTooLargeException('File is too large');
        }
        const previous = lesson.videoUrl && BunnyService.isBunnyUrl(lesson.videoUrl) ? lesson.videoPublicId : null;
        lesson.videoUrl = `${BUNNY_URL_PREFIX}${guid}`;
        lesson.videoPublicId = guid;
        lesson.duration = info.durationSeconds ?? lesson.duration;
        const saved = await this.lessonRepo.save(lesson);
        if (previous && previous !== guid) await bunny.deleteVideo(previous); // replaced video: free the old one
        return saved;
    }

    // verify if student enrolls the course 
    public async verifyStudentEnrollment(userId: number, courseId: number) {
        return await this.enrollService.verifyStudentEnrollment(userId, courseId);
    }

    // verify if the student may open this section (whole-course purchase or this section paid)
    public async verifyStudentSectionAccess(userId: number, sectionId: number, courseId?: number) {
        return await this.enrollService.verifyStudentSectionAccess(userId, sectionId, courseId);
    }


    // throws if the instructor does not own the course of this section
    public async assertInstractorOwnsSection(sectionId: number, insId: number) {
        const owns = await this.verifyInstractorPeriorty(sectionId, insId);
        if (!owns) throw new ForbiddenException('You are not allowed to modify this course');
    }

    // verify if ins is the owner of the course
    public async verifyInstractorPeriorty(sectioId: number, insId: number) {
        const section = await this.sectionService.getSection(sectioId);
        if (!section) throw new BadRequestException('No section Provided');
        const courseId = section.course.id;

        const course = await this.courseService.getSingleCourse(courseId);
        if (!course) throw new BadRequestException('Course is not found');
        return course.Instractor.id === insId;
    }

    // get section id for lesson by id  no route handler just in development
    public async getLessonSectionId(lessonId: number) {
        const lesson = await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        })
        return lesson?.section.id;
    }

    public async getLessonForDeveopment(lessonId: number) {
        return await this.lessonRepo.findOne({
            where: { id: lessonId }, relations: { section: true }, select: { section: { id: true } }
        })
    }

    

    // return lessons count 
    public async getLessonsCout(courseId: number) {
        return await this.lessonRepo.count({
            where: {
                section: {
                    deletedAt: IsNull(),
                    course: {
                        id: courseId
                    }
                }
            }
        })
    }


    public async getCourseByLessonId(lessonId:number){
const lesson=await this.lessonRepo.findOne({
    where:{id:lessonId},relations:{section:{course:{Instractor:true}}}
})
return lesson?.section.course;
    }

}
