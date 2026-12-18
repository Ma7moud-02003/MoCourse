import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { assertImageFile } from 'src/utils/upload-validation';
import { BadRequestException, ConflictException, ForbiddenException, forwardRef, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CouurseDto } from './dtos/course.dto';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { publicIdFromUrl } from 'src/common/cloudinary/cloudinary-public-id';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import { InjectRepository } from '@nestjs/typeorm';
import { CourseEntity } from './course.entity';
import { Between, EntityManager, In, LessThanOrEqual, Like, MoreThanOrEqual, Raw, Repository } from 'typeorm';
import { QuizEntity } from 'src/quiz/quiz.entity';
import { QuizAttemptEntity } from 'src/quiz-attempt/quiz-attemp.entity';
import { PayloadType } from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { UpdateCouurseDto } from './dtos/updateCourse.dto';
import { CourseLevel } from 'src/utils/enums/level.enum';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { pageResult, parsePaging } from 'src/utils/pagination';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { CommissionService } from 'src/commission/commission.service';
import { BunnyService } from 'src/common/bunny/bunny.service';
import { courseHasContentSql, EMPTY_COURSE_MESSAGE } from './course-content';
import { normalizeWhatsappGroupUrl } from './whatsapp-group-url';
import { PaymentInfoEntity } from 'src/instructor-payment-info/paymentInfo.entity';

// a published course has to have somewhere for the money to land, otherwise the student is stuck at payment
export const PAYOUT_DETAILS_MESSAGE = 'قبل ما تنشر الكورس لازم تضيف طريقة قبض الأول: رقم إنستاباي أو فودافون كاش أو حساب بنكي، والاسم المسجل عليه. من غيرها الطالب مش هيعرف يحوّل الفلوس.';

// a published course has to say which school grade it is for: the student list is filtered by grade,
// so a course with no grade is in no grade's list at all. New courses always carry one (the create
// body requires it); this gate covers courses made before grades existed.
export const LEVEL_REQUIRED_MESSAGE = 'قبل ما تنشر الكورس اختار الصف الدراسي بتاعه، عشان الطلاب يلاقوه في فلتر صفهم.';



// undefined/empty -> undefined (leave unchanged); true/'true'/'1' -> true; false/'false'/'0' -> false
export function parsePublished(value: unknown): boolean | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    const v = String(value).trim().toLowerCase();
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    throw new BadRequestException('isPublished must be true or false');
}

// undefined -> undefined (leave unchanged); null/""/"null"/0 -> null (remove the discount); else the number
export function parseDiscount(value: unknown): number | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '' || value === 'null' || value === 0 || value === '0') return null;
    const n = Number(value);
    if (Number.isNaN(n)) throw new BadRequestException('discountPrice must be a number');
    return n;
}

// ---------------------------------------------------------------------------------------------------
// The edit body is not typed in the controller (the teacher sends a multipart form), so the checks the
// create DTO states are applied here, before anything is uploaded or saved. Without them a typo or an old
// page sends a value the database refuses (a price of "abc", a grade that is not a grade, a category the
// admin deleted) and the request dies as a 500, or a broken value is stored on a course students see.

// text that has to fit the column it is stored in: too long is a 400, never a database error
export function parseCourseText(value: unknown, field: string, max: number): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new BadRequestException(`${field} must be text`);
    const text = value.trim();
    if (text.length > max) throw new BadRequestException(`${field} can be at most ${max} characters`);
    return text;
}

// a number sent as a real number or as the string a form field carries ("500")
export function parseCourseNumber(value: unknown, field: string, min: number, max: number): number | undefined {
    if (value === undefined) return undefined;
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(n)) throw new BadRequestException(`${field} must be a number`);
    if (n < min || n > max) throw new BadRequestException(`${field} must be between ${min} and ${max}`);
    return n;
}

// a list of text items (a form sends one field per item); empty items are dropped, never stored as ''
export function parseCourseList(value: unknown, field: string): string[] | undefined {
    if (value === undefined) return undefined;
    const list = Array.isArray(value) ? value : [value];
    if (list.some((item) => typeof item !== 'string')) {
        throw new BadRequestException(`${field} must be a list of text items`);
    }
    return (list as string[]).map((item) => item.trim()).filter((item) => item !== '');
}

// one of the values of an enum (a grade, a sell mode): anything else is a 400, never a database error
export function parseCourseEnum<T extends string>(value: unknown, field: string, allowed: Record<string, T>): T | undefined {
    if (value === undefined) return undefined;
    const text = String(value).trim();
    const values = Object.values(allowed) as string[];
    if (!values.includes(text)) throw new BadRequestException(`${field} must be one of: ${values.join(', ')}`);
    return text as T;
}

// sort choices for the course list; id always breaks ties so pages never repeat or skip a course
export const COURSE_SORTS: Record<string, Record<string, 'ASC' | 'DESC'>> = {
    newest: { createdAt: 'DESC', id: 'DESC' },
    oldest: { createdAt: 'ASC', id: 'ASC' },
    price_asc: { price: 'ASC', id: 'ASC' },
    price_desc: { price: 'DESC', id: 'DESC' },
    title: { title: 'ASC', id: 'ASC' },
};
export function parseSort(sort?: unknown) {
    if (sort === undefined || sort === null || sort === '') return COURSE_SORTS.newest;
    const found = COURSE_SORTS[String(sort)];
    if (!found) throw new BadRequestException('sort must be one of: ' + Object.keys(COURSE_SORTS).join(', '));
    return found;
}

// either bound may be sent alone; 0 is a valid bound; NaN/undefined means not sent
export function priceFilter(minPrice?: number, maxPrice?: number) {
    const hasMin = typeof minPrice === 'number' && !Number.isNaN(minPrice);
    const hasMax = typeof maxPrice === 'number' && !Number.isNaN(maxPrice);
    if (hasMin && hasMax) return { price: Between(minPrice, maxPrice) };
    if (hasMin) return { price: MoreThanOrEqual(minPrice) };
    if (hasMax) return { price: LessThanOrEqual(maxPrice) };
    return {};
}

@Injectable()
export class CourseService {
    constructor(
        @InjectRepository(CourseEntity)
        private courseRepo: Repository<CourseEntity>,
        private cloudinaryServive: CloudinaryService,
       @Inject(forwardRef(() => EnrollmentService))
       private readonly enrollService: EnrollmentService,
        private readonly bunnyService: BunnyService,
        private readonly commission: CommissionService,
        @InjectRepository(PaymentInfoEntity)
        private paymentInfoRepo: Repository<PaymentInfoEntity>
      
    ) {

    }
    /**
     * add new course
     * @param dto 
     * @param file 
     * @param insId 
     * @returns  course created 
     */

    public async addNewCourse(dto: CouurseDto, file: Express.Multer.File, insId: number) {
        // platform commission: a teacher with a month unpaid past its due date cannot add new courses
        // (his existing courses and his students are untouched). Does nothing while the feature is off.
        await this.commission.assertCanAddContent(insId);
        // checked first: a wrong link stops the request before anything is uploaded
        const whatsappGroupUrl = normalizeWhatsappGroupUrl(dto.whatsappGroupUrl) ?? null;
        // the category has to be a real one before anything is uploaded for this course
        await this.assertCategoryExists(Number(dto.categoryId));
        // either the file itself (small images through the API) or a public_id from a direct browser upload
        let thumbnailUrl: string;
        let thumbnailPublicId: string;
        if (file) {
            assertImageFile(file, 'Thumbnail');
            const image = await this.cloudinaryServive.uploadFile(file, 'course/images', 'image');
            thumbnailUrl = image.secure_url;
            thumbnailPublicId = image.public_id;
        } else if (dto.thumbnailPublicId) {
            const verified = await this.verifyDirectImage(dto.thumbnailPublicId);
            thumbnailUrl = verified.secureUrl;
            thumbnailPublicId = verified.publicId;
        } else {
            assertImageFile(file, 'Thumbnail'); // throws the usual 'required' message
            throw new BadRequestException('Thumbnail file is required');
        }
        // a new course has no lessons yet, so it can only start as a draft
        if (parsePublished(dto.isPublished) === true) throw new BadRequestException(EMPTY_COURSE_MESSAGE);
        const course = this.courseRepo.create({
            whatsappGroupUrl,
            title: dto.title,
            describtion: dto.describtion,
            price: dto.price,
            sellMode: dto.sellMode ?? CourseSellMode.COURSE,
            thumbnail: thumbnailUrl,
            discountPrice: dto.discountPrice,
            Instractor: { id: insId },
            duration: dto.duration,
            // a new course is a draft until the teacher publishes it
            isPublished: parsePublished(dto.isPublished) ?? false,
            publicId: thumbnailPublicId,
            covers: dto.covers,
            level: dto.level,
            requirements: dto.requirements,
            category: { id: dto.categoryId }
        })
        return this.courseRepo.save(course);
    }

    /**
     * true when the teacher saved a payout method and the name on it: one of InstaPay / Vodafone Cash /
     * Orange Cash / a bank account, plus the owner name. An empty field means "I do not use this one".
     */
    public async hasPayoutDetails(instractorId: number): Promise<boolean> {
        const info = await this.paymentInfoRepo.findOne({ where: { instractor: { id: instractorId } } });
        if (!info) return false;
        const filled = (value?: string | null) => typeof value === 'string' && value.trim() !== '';
        const hasMethod = filled(info.instapay) || filled(info.vodafonCach) || filled(info.orangeCash) || filled(info.bankAccount);
        return hasMethod && filled(info.ownerName);
    }

    /** true when the course has at least one real lesson (video/PDF/text with its content) in a unit that is not deleted */
    public async hasContent(courseId: number): Promise<boolean> {
        const rows: { ok: boolean }[] = await this.courseRepo.manager.query(`SELECT ${courseHasContentSql('$1')} AS ok`, [courseId]);
        return rows[0]?.ok === true;
    }

    /**
     * Verify a cover image the browser uploaded straight to Cloudinary (folder, size, real image bytes),
     * then hand back the URL to save.
     */
    private async verifyDirectImage(publicId: string) {
        const spec = kindSpec('cover');
        const asset = await this.cloudinaryServive.getAsset(publicId, spec.resourceType);
        return verifyUploadedAsset('cover', asset, () => this.cloudinaryServive.destroyAsset(publicId));
    }

    /**
     * get single course by id
     * @param courseId 
     * @returns course 
     */
    public async getSingleCourse(courseId: number) {
        const course = await this.courseRepo.findOne({
            where: {
                id: courseId
            }, relations: {
            
                Instractor: true,
                category: true
            }, select: {
                Instractor: {
                    id: true
                },
                category: {
                    id: true
                }
            }
        })
        if (!course) throw new NotFoundException('Course not found with this id');
        return course;
    }



    /**
     * Update Course bt instractor
     * @param updateDto 
     * @param courseId 
     * @param insId 
     * @param file 
     * @returns updated course
     */
    public async updateCourse(updateDto: UpdateCouurseDto, courseId: number, insId: number, role: UserRoles, file?: Express.Multer.File) {
        if (!updateDto || !courseId || !insId) throw new BadRequestException('requred value are missed')
        let course = await this.getSingleCourse(courseId);
        if (role != UserRoles.ADMIN) {
            if (course.Instractor.id != insId) throw new UnauthorizedException('Access Denied You are not allowed to access this course');
        }
        // the update body is not run through the DTO checks, so the link is checked here, before anything is uploaded or saved
        const whatsappGroupUrl = normalizeWhatsappGroupUrl(updateDto.whatsappGroupUrl);
        // every value the request carries is checked before anything is uploaded or saved
        const title = parseCourseText(updateDto.title, 'title', 150);
        const description = parseCourseText(updateDto.describtion, 'describtion', 4000);
        const price = parseCourseNumber(updateDto.price, 'price', 100, 10000);
        const duration = parseCourseNumber(updateDto.duration, 'duration', 5, 1000);
        const level = parseCourseEnum(updateDto.level, 'level', CourseLevel);
        const sellMode = parseCourseEnum(updateDto.sellMode, 'sellMode', CourseSellMode);
        const covers = parseCourseList(updateDto.covers, 'covers');
        const requirements = parseCourseList(updateDto.requirements, 'requirements');
        const categoryId = parseCourseNumber(updateDto.categoryId, 'categoryId', 1, Number.MAX_SAFE_INTEGER);
        const discount = parseDiscount(updateDto.discountPrice);
        if (discount !== undefined && discount !== null && (discount < 100 || discount > 10000)) {
            throw new BadRequestException('discountPrice must be between 100 and 10000');
        }
        // a course is filed under a category that really exists: an id the admin deleted (or a typo)
        // would otherwise reach the foreign key and come back to the teacher as a 500
        if (categoryId !== undefined) await this.assertCategoryExists(categoryId);
        // the thumbnail this update may replace is nobody's afterwards: remember it before it is overwritten
        const previousThumbnail = { publicId: course.publicId, url: course.thumbnail };
        if (file) {
            assertImageFile(file, 'Thumbnail');
            const image = await this.cloudinaryServive.uploadFile(file, 'course/images', 'image');
            course.thumbnail = image.secure_url ?? course.thumbnail;
            course.publicId = image.public_id ?? course.publicId
        } else if (updateDto.thumbnailPublicId) {
            const verified = await this.verifyDirectImage(updateDto.thumbnailPublicId);
            course.thumbnail = verified.secureUrl;
            course.publicId = verified.publicId;
        }
        course.title = title ?? course.title;
        course.describtion = description ?? course.describtion;
        course.level = level ?? course.level;
        course.duration = duration ?? course.duration;
        course.price = price ?? course.price;
        course.sellMode = sellMode ?? course.sellMode;
        if (whatsappGroupUrl !== undefined) course.whatsappGroupUrl = whatsappGroupUrl;
        if (discount !== undefined) course.discountPrice = discount as number;
        course.covers = covers ?? course.covers;
        course.requirements = requirements ?? course.requirements;
        // keep the current state unless the request really sends one (multipart bodies send strings)
        const wantPublished = parsePublished(updateDto.isPublished);
        // a course the admin hid stays hidden until the admin shows it again (an admin editing it is not blocked)
        if (wantPublished === true && course.adminHiddenReason && role !== UserRoles.ADMIN) {
            throw new ForbiddenException('This course was hidden by the admin');
        }
        // publishing needs real content; unpublishing and editing a published course are never blocked
        if (wantPublished === true && !course.isPublished && !(await this.hasContent(courseId))) {
            throw new BadRequestException({ statusCode: 400, message: EMPTY_COURSE_MESSAGE, code: 'COURSE_EMPTY' });
        }
        // and it needs a payout method: a published course with nowhere to send the money hangs every purchase
        if (wantPublished === true && !course.isPublished && !(await this.hasPayoutDetails(course.Instractor.id))) {
            throw new BadRequestException({ statusCode: 400, message: PAYOUT_DETAILS_MESSAGE, code: 'PAYOUT_DETAILS_REQUIRED' });
        }
        // and a grade: the student list filters by grade, so a course with none appears under no grade
        if (wantPublished === true && !course.isPublished && !course.level) {
            throw new BadRequestException({ statusCode: 400, message: LEVEL_REQUIRED_MESSAGE, code: 'LEVEL_REQUIRED' });
        }
        course.isPublished = wantPublished ?? course.isPublished;
        course.category.id = categoryId ?? course.category.id
        const saved = await this.courseRepo.save(course);
        // a replaced thumbnail would otherwise stay in the media provider for ever: nothing points at it,
        // so nothing would ever delete it. Best effort, and only when the image really changed.
        const replaced = previousThumbnail.publicId && previousThumbnail.publicId !== saved.publicId
            ? previousThumbnail.publicId
            : previousThumbnail.url && previousThumbnail.url !== saved.thumbnail
                ? publicIdFromUrl(previousThumbnail.url)
                : null;
        if (replaced) await this.destroyStoredImage(replaced);
        return saved;
    }

    /**
     * Delete Course y Ins Or Admin
     * @param courseId 
     * @param insId 
     * @param role 
     * @returns Course Deleted
     */

    /** The category a course is filed under has to exist: a missing one is the teacher's 400, not a 500. */
    private async assertCategoryExists(categoryId: number) {
        const rows: unknown[] = await this.courseRepo.manager.query('SELECT 1 FROM categorise WHERE id = $1', [categoryId]);
        if (!rows.length) throw new BadRequestException('الفئة اللي اخترتها مش موجودة، اختار فئة من القائمة');
    }

    public async deleteCourse(courseId: number, insId: number, role: UserRoles) {
        if (!courseId || !insId || !role) throw new BadRequestException('requred value are missed');
        const course = await this.getSingleCourse(courseId);
        if (role != UserRoles.ADMIN) {
            if (course.Instractor.id != insId) throw new UnauthorizedException('Access Denied You are not allowed to access this course');
        }
        // a course delete cascades to its exams and their attempts: refuse if any student attempted
        // one. The exams are locked first so a student cannot start while the check runs.
        const outcome = await this.courseRepo.manager.transaction(async (manager) => {
            // The course row is locked first. A student starting an exam takes a shared lock on the
            // same course row before the exam row, so a start cannot slip in between the check and the delete.
            const lockedCourse = await manager.findOne(CourseEntity, { where: { id: courseId }, select: { id: true }, lock: { mode: 'pessimistic_write' } });
            if (!lockedCourse) throw new NotFoundException('Course not found');
            // Students already enrolled (or with a purchase in progress) must not lose their course:
            // hide it instead of deleting. Students who are enrolled keep their access to a hidden course.
            const enrolled = await manager.count(EnrollmentEntity, { where: { course: { id: courseId } } });
            const purchases = await manager.count(PurchaseEntity, { where: { course: { id: courseId } } });
            if (enrolled > 0 || purchases > 0) {
                await manager.update(CourseEntity, { id: courseId }, { isPublished: false });
                return { deleted: false, hidden: true, message: 'This course has students, so it was hidden instead of deleted' };
            }
            const exams = await manager.find(QuizEntity, { where: { course: { id: courseId } }, select: { id: true }, order: { id: 'ASC' } });
            if (exams.length) {
                await manager.find(QuizEntity, { where: { id: In(exams.map((e) => e.id)) }, select: { id: true }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' } });
                const attempts = await manager.count(QuizAttemptEntity, { where: { quiz: { course: { id: courseId } } } });
                if (attempts > 0) throw new ConflictException('Students already attempted an exam in this course, so it cannot be deleted');
            }
            // Other records (enrollments, payments, ...) still point at the course. The database refuses the
            // delete for those; answer with a clear 409 instead of a raw 500. This does not delete anything extra.
            // the media of every lesson, remembered before the rows disappear
            const lessons = await manager.find(LessonsEntity, {
                where: { section: { course: { id: courseId } } },
                select: { id: true, videoUrl: true, videoPublicId: true, pdfPublicId: true },
            });
            // The course's own content goes first, children before parents: the database keeps
            // sections -> courses and lessons -> sections without a cascade, so a plain course delete
            // fails for any course that has content. None of this belongs to a student: a course with
            // students or requests was hidden above, and one with exam attempts was refused.
            await this.deleteCourseContent(manager, courseId);
            try {
                await manager.remove(course);
                return { deleted: true, hidden: false, message: 'Course deleted', lessons };
            } catch (e: any) {
                if ((e?.code ?? e?.driverError?.code) === '23503') {
                    throw new ConflictException('This course still has enrolled students or other linked records, so it cannot be deleted');
                }
                throw e;
            }
        });
        // only after the delete really committed: free the stored videos and files, best-effort
        if (outcome.deleted) {
            await this.freeLessonMedia(outcome.lessons ?? []);
            // the course's own thumbnail goes with the course
            if (course.publicId) await this.destroyStoredImage(course.publicId);
        }
        const { lessons: _freed, ...answer } = outcome as any;
        return answer;
    }

    /**
     * Removes what belongs to the course itself: its reviews, any certificate rows, the progress rows of its
     * lessons, the lessons, and the sections. Exams, questions, choices and attempts hang off the course, its
     * sections and its lessons with ON DELETE CASCADE, so they go with them (and attempts are refused earlier).
     * Ordered children first, because the schema has no cascade from sections to their course or lessons to
     * their section. Runs inside the delete transaction, so a failure leaves the course exactly as it was.
     */
    private async deleteCourseContent(manager: EntityManager, courseId: number) {
        const sections = `SELECT id FROM sections WHERE "courseId" = $1`;
        const lessons = `SELECT id FROM lessons WHERE "sectionId" IN (${sections})`;
        await manager.query(`DELETE FROM certificates WHERE "courseId" = $1`, [courseId]);
        await manager.query(`DELETE FROM reviews WHERE "courseId" = $1`, [courseId]);
        await manager.query(`DELETE FROM progreses WHERE "lessonId" IN (${lessons})`, [courseId]);
        await manager.query(`DELETE FROM lessons WHERE "sectionId" IN (${sections})`, [courseId]);
        await manager.query(`DELETE FROM sections WHERE "courseId" = $1`, [courseId]);
    }

    // Best-effort cleanup of the media behind lessons that no longer exist. Never throws.
    /** Best effort: delete one of our images from the media provider. A provider problem never fails the request. */
    private async destroyStoredImage(publicId: string) {
        try {
            await this.cloudinaryServive.destroyAsset(publicId, 'image');
        } catch {
            // the provider service logs its own failures, and the change it belongs to already happened
        }
    }

    private async freeLessonMedia(lessons: { videoUrl?: string | null; videoPublicId?: string | null; pdfPublicId?: string | null }[]) {
        for (const lesson of lessons) {
            try {
                if (lesson.videoPublicId && BunnyService.isBunnyUrl(lesson.videoUrl ?? '')) await this.bunnyService.deleteVideo(lesson.videoPublicId);
                else if (lesson.videoPublicId) await this.cloudinaryServive.destroyAsset(lesson.videoPublicId, 'video');
                if (lesson.pdfPublicId) await this.cloudinaryServive.destroyAsset(lesson.pdfPublicId, 'raw');
            } catch {
                // a provider problem is logged by the provider service; the delete already happened
            }
        }
    }

    /**
     *  get courses for signed students => it will be updated after that for filter and pagenation
     * @returns all courses
     */
    public async getAllCourses(title: string, categoryId?: number,
        minPrice?: number, maxPrice?: number, level?: CourseLevel, role?: UserRoles, page?: unknown, limit?: unknown, sort?: unknown) {
        const paging = parsePaging(page, limit);
        const order = parseSort(sort);
        const base = {
            // drafts are hidden from the public list; admin sees everything
            // a course with nothing to watch is never shown to students, even if it was published earlier
            ...(role === UserRoles.ADMIN ? {} : { isPublished: true, id: Raw((alias) => courseHasContentSql(alias)) }),
            ...priceFilter(minPrice, maxPrice),
            ...(categoryId ? { category: { id: categoryId } } : {}),
            ...(level && Object.values(CourseLevel).includes(level) ? { level: level } : {})
        }
        // the search box matches the course title or the teacher's name
        const term = title ? String(title).replace(/[\\%_]/g, '\\$&') : '';
        const query = term
            ? [
                { ...base, title: Like(`%${term}%`) },
                { ...base, Instractor: { fullName: Like(`%${term}%`) } }
            ]
            : base;
        // newest first unless a sort is chosen
        const [items, total] = await this.courseRepo.findAndCount({
            where: query,
            order,
            skip: paging.skip,
            take: paging.limit,
            relations: {
                category: true, Instractor: true
            },
            select: {
                id: true, title: true, price: true,
                discountPrice: true, thumbnail: true,
                createdAt: true,
                category: { name: true },
                Instractor: { id: true, fullName: true, avatar: true, slug: true }
            }
        });
        return pageResult(items, total, paging.page, paging.limit);
    }


    /**
     *  get courses belongs to Instarctor => it will be updated after that for filter and pagenation
     * @returns all courses belongs to Instarctor
     */
    public async getInsCourses(payload: PayloadType) {
        if (!payload.id && !payload.role) throw new BadRequestException();
        const id = payload.id;
        
        return await this.courseRepo.find({
            where: { Instractor: { id } },
            relations: {
                Instractor: true,category:true
            },
            select: {
                id: true, title: true, duration: true,isPublished:true,
                 price: true, discountPrice: true, thumbnail: true, createdAt: true,category:{name:true,id:true}
            }
        });
    }

    /**
     *  Get coruse details for every one
     * @param courseId 
     * @returns  Course details
     */
    public async getCourseDetails(courseId: number,userId?:number,role?:UserRoles,enforceVisibility:boolean=false) {
        if (!courseId) throw new NotFoundException();
        let isEnrolled:boolean=false;
        let canAccess:boolean=false;


        const course = await this.courseRepo.findOne({
            where: { id: courseId },
            relations: {
                Instractor: true,
                category: true,
                quizzes:true
            }, select: {
                Instractor: {
                    id: true,
                    avatar: true,
                    fullName: true,
                    slug: true
                },
                quizzes:{
                    id:true,
                    title:true,
                    isPublished:true
                }
            }
        })
        if (!course) throw new NotFoundException();
        if(userId){
            canAccess=await this.verifyingInstractorOwnTheCourse(userId,courseId);
            if(canAccess) isEnrolled=false;
            else
            isEnrolled=await this.enrollService.verifyStudentEnrollment(userId,courseId);
        }
        
        // a draft course is visible only to its owner, an admin, or a student who already enrolled
        if (enforceVisibility && course.isPublished === false && !canAccess && !isEnrolled && role !== UserRoles.ADMIN) {
            throw new NotFoundException();
        }
        // a published course with nothing in it is not a course yet: hidden from everyone but its owner, an admin and enrolled students
        if (enforceVisibility && course.isPublished !== false && !canAccess && !isEnrolled && role !== UserRoles.ADMIN && !(await this.hasContent(courseId))) {
            throw new NotFoundException();
        }
        // draft exams are visible only to the course owner
        const quizzes = (course.quizzes ?? []).filter((q) => canAccess || q.isPublished);
        // the group link is for the people of the course: its teacher, an admin and enrolled students (not for someone just browsing)
        const seesGroup = canAccess || isEnrolled || role === UserRoles.ADMIN;
        return {...course,quizzes,isEnrolled,canAccess,whatsappGroupUrl: seesGroup ? course.whatsappGroupUrl ?? null : null};
    }

    /**
     * get courses Number belongs to instractor
     * @param instractorId 
     * @returns number of courses
     */
    public getCoursesCountBelongsToInstractor(instractorId: number) {
        const coursesCount = this.courseRepo.count({
            where: { Instractor: { id: instractorId } }
        });
        return coursesCount;
    }

   public async getSuggestedCourses(catId?:number){
  const suggestedCourses=await this.courseRepo.find({
    where:{category:{id:catId},isPublished:true,id:Raw((alias)=>courseHasContentSql(alias))},take:5
  })
  return suggestedCourses;
   }

   /**
    * true when this user may see the course content listing: published course, its owner, an admin,
    * or a student who already enrolled (kept after the teacher unpublishes)
    */
   public async canViewCourse(courseId:number,userId?:number,role?:UserRoles){
     const course = await this.getSingleCourse(courseId);
     if(course.isPublished!==false) return true;
     if(role===UserRoles.ADMIN) return true;
     if(!userId) return false;
     if(course.Instractor.id==userId) return true;
     return await this.enrollService.verifyStudentEnrollment(userId,courseId);
   }

   public async verifyingInstractorOwnTheCourse(insId:number,courseId:number){
     let course = await this.getSingleCourse(courseId);
     if(!course) return false;
    return course.Instractor.id == insId;
   }



}
