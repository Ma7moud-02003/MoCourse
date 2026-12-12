import { assertImageFile } from 'src/utils/upload-validation';
import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PurchaseEntity } from './purchase.entity';
import { In, IsNull, Not, QueryFailedError, Repository } from 'typeorm';
import { SectionEntity } from 'src/section/section.entity';
import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { createHash } from 'crypto';
import { CourseService } from 'src/course/course.service';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { PaymentMethoeEnum } from 'src/utils/enums/paymentMethode.enum';
import { ConfirmCheckoutDto } from './dtos/confirm.dto';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';


@Injectable()
export class PurchaseService {

    constructor(
        @InjectRepository(PurchaseEntity)
        private purchaseRepo: Repository<PurchaseEntity>,
        private courseServise: CourseService,
        private enrollService: EnrollmentService,
        private cloudService: CloudinaryService,
        private notifiService:NotificationsService

    ) { }

    /**
  /**
 * Creates a purchase record for a course and redirects the student
 * to the payment gateway.
 * If the student already owns the course, an exception is thrown.
 * If there is a pending or failed purchase, the existing purchase
 * is reused and the student is redirected to payment again.
 * @param studentId - The ID of the student.
 * @param courseId - The ID of the course to purchase.
 * @returns An object containing the payment gateway URL.
 * @throws NotFoundException If the course does not exist.
 * @throws BadRequestException If the student already owns the course.
 */
    public async buyCourse(studentId: number, courseId: number, sectionId?: number | null) {
        if (!studentId || !courseId) throw new NotFoundException('Student Id Or Course Id Is Not Found')
        const course = await this.courseServise.getSingleCourse(courseId);
        if (!course) throw new NotFoundException('Course does not exist');
        // a draft course cannot be bought
        if (course.isPublished === false) throw new NotFoundException('Course does not exist');
        // a course with nothing to watch cannot be bought
        if (!(await this.courseServise.hasContent(courseId))) throw new NotFoundException('Course does not exist');
        // a student the teacher suspended cannot buy again; the teacher lifts the suspension first
        if (await this.enrollService.isSuspended(studentId, courseId)) throw new BadRequestException('تم إيقاف حسابك في هذا الكورس من المدرّس');
        const sellMode = course.sellMode ?? CourseSellMode.COURSE;
        let section: SectionEntity | null = null;
        if (sectionId) {
            // buying one section: the course must sell by section, and this section must have a price
            if (sellMode === CourseSellMode.COURSE) throw new BadRequestException('هذا الكورس يُباع كاملاً فقط');
            section = await this.purchaseRepo.manager.findOne(SectionEntity, { where: { id: sectionId, course: { id: courseId }, deletedAt: IsNull() } });
            if (!section) throw new NotFoundException('Section does not exist');
            if (section.price == null) throw new BadRequestException('هذا القسم غير متاح للشراء منفرداً');
            if (await this.enrollService.verifyStudentSectionAccess(studentId, sectionId, courseId)) {
                throw new BadRequestException('You alrealdy own this section');
            }
        } else {
            if (sellMode === CourseSellMode.SECTION) throw new BadRequestException('هذا الكورس يُباع بالأقسام فقط');
            // a student who already has the whole course never gets a new purchase request
            if (await this.enrollService.hasWholeCourseAccess(studentId, courseId)) {
                throw new BadRequestException('You alrealdy own this course');
            }
        }
        const exist = await this.findPurchase(studentId, courseId, section ? section.id : null);
        // one purchase request per student and course (or section): a repeat request follows the existing one
        if (exist) return await this.answerForExistingPurchase(exist);
        const amount = await this.expectedAmount(studentId, courseId, course.price, course.discountPrice, section);
        const purchase = this.purchaseRepo.create({
            course: { id: courseId },
            user: { id: studentId },
            section: section ? { id: section.id } : null,
            amount: amount,
            status: StatusEnum.PENDING

        })
        try {
            await this.purchaseRepo.save(purchase);
        } catch (err) {
            // two requests arrived together: the other one created the row first, so follow it
            if (err instanceof QueryFailedError && (err.driverError as { code?: string })?.code == '23505') {
                const winner = await this.findPurchase(studentId, courseId, section ? section.id : null);
                if (winner) return await this.answerForExistingPurchase(winner);
            }
            throw err;
        }

        return {
            message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد',
            amount
        }
    }

    /** The student's request for this course (sectionId empty) or for one section of it. */
    private async findPurchase(studentId: number, courseId: number, sectionId: number | null) {
        return await this.purchaseRepo.findOne({
            where: { course: { id: courseId }, user: { id: studentId }, section: sectionId ? { id: sectionId } : IsNull() },
        });
    }

    /**
     * What this request should cost right now. A section costs its own (discounted) price. The whole course costs its
     * price minus what the student already paid for sections of it, so nobody pays twice for the same lessons.
     */
    private async expectedAmount(studentId: number, courseId: number, price: number, discountPrice: number | null | undefined, section: { price: number | null; discountPrice: number | null } | null): Promise<number> {
        if (section) return Number(section.discountPrice ?? section.price);
        const full = Number(discountPrice ?? price);
        const row: { paid: string | null }[] = await this.purchaseRepo.manager.query(
            `SELECT COALESCE(SUM(amount), 0) AS paid FROM purchase WHERE "userId" = $1 AND "courseId" = $2 AND "sectionId" IS NOT NULL AND status = $3`,
            [studentId, courseId, StatusEnum.PAID]);
        const paid = Number(row[0]?.paid ?? 0);
        const left = full - paid;
        if (left <= 0) throw new BadRequestException('ما دفعته في الأقسام يغطي سعر الكورس، تواصل مع المدرس');
        return left;
    }

    /** The answer for a student who already has a purchase request for this course (no second request is created). */
    private async answerForExistingPurchase(exist: PurchaseEntity) {
        const status = StatusEnum;
        switch (exist.status) {
            case status.PAID:
                throw new BadRequestException('You alrealdy own this course');
            case status.WAITING_APPROVAL:
                return {
                    message: 'طلبك قيد المراجعة من المدرس'
                }
            case status.FAILED:
                // a rejected request can be retried: the same request goes back to PENDING (only if it is still rejected)
                await this.purchaseRepo.update({ id: exist.id, status: status.FAILED }, { status: status.PENDING });
                return {
                    message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد'
                }
            default:
                return {
                    message: 'اذهب للدفع ثم اضف بيانات الدفع وانتظر التاكيد'
                }
        }
    }

    /**
     * confirm payment from student
     * @param id 
     * @param dto 
     * @returns wateing for approved message
     */

    public async confirmCheckOut(courseId: number, dto: ConfirmCheckoutDto, userId: number, file: any, sectionId?: number | null) {
        if (!courseId || !dto || !userId) throw new BadRequestException('some required values are missed');
        const paymentMethode: PaymentMethoeEnum = dto.paymentMethod;
        // reference numbers compare without spaces and case: "123 456", "123456" and "Ref1001"/"ref1001" are the same transfer
        const transaction: string = (dto.transactionId || '').replace(/\s+/g, '').toLowerCase();
        if (!courseId || !paymentMethode || !transaction || !userId) throw new BadRequestException('some require value is missed');
        const purchase = await this.purchaseRepo.findOne({
            where: {
                course: { id: courseId }, user: { id: userId }, section: sectionId ? { id: sectionId } : IsNull()
            }, relations: { user: true, course: { Instractor: true }, section: true }, select: { user: { id: true } ,course:{id:true,title:true,price:true,discountPrice:true,Instractor:{id:true}},section:{id:true,title:true,price:true,discountPrice:true}}
        })
        if (!purchase) throw new NotFoundException('Purchase Not Fond');
        // A teacher who has not added any payment number cannot be paid, so the proof is refused up front
        // (the page hides the form too; this is the check that actually protects the request).
        const numbers: { one: number }[] = await this.purchaseRepo.manager.query(
            `SELECT 1 AS one FROM payment_info WHERE "instractorId" = $1
             AND (COALESCE(NULLIF("instapay",''), NULL) IS NOT NULL
               OR COALESCE(NULLIF("vodafonCach",''), NULL) IS NOT NULL
               OR COALESCE(NULLIF("orangeCash",''), NULL) IS NOT NULL
               OR COALESCE(NULLIF("bankAccount",''), NULL) IS NOT NULL) LIMIT 1`,
            [purchase.course.Instractor.id]);
        if (!numbers.length) throw new BadRequestException('المدرّس لسه مضافش بيانات دفع، مش هينفع تبعت إثبات تحويل دلوقتي');
        const purchaseStatus = purchase.status;
        if (purchaseStatus == StatusEnum.PAID || purchaseStatus == StatusEnum.WAITING_APPROVAL) throw new NotFoundException('Purchase Already Paid');
        if (!purchase.user || purchase.user.id != userId) throw new UnauthorizedException('You Can not Access That Purchase')
        // one reference number proves one transfer: the same number on a second request means a copied proof
        const refClash = await this.purchaseRepo.findOne({
            where: { transactionId: transaction, status: In([StatusEnum.WAITING_APPROVAL, StatusEnum.PAID]) },
            select: { id: true },
        });
        if (refClash && refClash.id !== purchase.id) {
            throw new BadRequestException('رقم العملية ده متسجل قبل كده في طلب اشتراك تاني');
        }
        // the proof arrives either as a file through the API (small images) or as a public_id from a direct browser upload
        let proofUrl: string;
        let proofPublicId: string;
        let proofHash: string;
        if (file) {
            assertImageFile(file, 'Payment screenshot');
            proofHash = createHash('sha256').update(file.buffer).digest('hex');
            const image = await this.cloudService.uploadFile(file, 'course/images', 'image');
            proofUrl = image.secure_url;
            proofPublicId = image.public_id;
        } else if (dto.proofPublicId) {
            const spec = kindSpec('proof');
            const asset = await this.cloudService.getAsset(dto.proofPublicId, spec.resourceType);
            const verified = await verifyUploadedAsset('proof', asset, () => this.cloudService.destroyAsset(dto.proofPublicId!));
            proofUrl = verified.secureUrl;
            proofPublicId = verified.publicId;
            // hash the same bytes a direct API upload would have hashed, so both paths compare equal
            try {
                proofHash = createHash('sha256').update(await this.downloadBytes(proofUrl)).digest('hex');
            } catch (e) {
                await this.cloudService.destroyAsset(proofPublicId);
                throw e;
            }
        } else {
            assertImageFile(file, 'Payment screenshot'); // throws the usual 'required' message
            throw new BadRequestException('Payment screenshot file is required');
        }
        // one screenshot proves one transfer too: a reused picture is rejected and its copy deleted
        const proofClash = await this.purchaseRepo.findOne({
            where: { proofHash, status: In([StatusEnum.WAITING_APPROVAL, StatusEnum.PAID]) },
            select: { id: true },
        });
        if (proofClash && proofClash.id !== purchase.id) {
            await this.cloudService.destroyAsset(proofPublicId);
            throw new BadRequestException('صورة الإيصال دي اتقدمت قبل كده في طلب اشتراك تاني');
        }
        // the request keeps the price from when it was opened. If the course price changed since,
        // the teacher gets a mark so he checks the real transferred amount himself
        const currentPrice = await this.expectedAmount(userId, courseId, purchase.course.price, purchase.course.discountPrice, purchase.section ?? null).catch(() => purchase.amount);
        const suspicious = Number(currentPrice) !== Number(purchase.amount);
        const suspiciousReason = suspicious
            ? `مبلغ الطلب (${purchase.amount}) مختلف عن ${purchase.section ? 'سعر القسم' : 'سعر الكورس'} الحالي (${currentPrice})`
            : null;
        // only a request that is still PENDING (or rejected, being retried) can move to WAITING_APPROVAL: a stale or
        // repeated submission can never overwrite a decision the instructor made in the meantime
        let submitted;
        try {
            submitted = await this.purchaseRepo.createQueryBuilder().update(PurchaseEntity)
                .set({ status: StatusEnum.WAITING_APPROVAL, transactionId: transaction, paymentMethod: paymentMethode, thumbnail: proofUrl, publicId: proofPublicId, submittedAt: new Date(), proofHash, suspicious, suspiciousReason: suspiciousReason as string })
                .where('id = :id AND status IN (:...open)', { id: purchase.id, open: [StatusEnum.PENDING, StatusEnum.FAILED] })
                .execute();
        } catch (e) {
            // nothing was saved, so the file just uploaded is not referenced by any row
            await this.cloudService.destroyAsset(proofPublicId);
            throw e;
        }
        if (!submitted.affected) {
            // this request lost the race: delete ONLY the file it just uploaded (its own public_id).
            // The winner's proof and any earlier proof are different public_ids and are never touched.
            await this.cloudService.destroyAsset(proofPublicId);
            throw new BadRequestException('This purchase was already submitted');
        }
        //creating notification for instractor
         const purchaseId=purchase.id; const courseTitle=purchase.section?`${purchase.course.title} (قسم ${purchase.section.title})`:purchase.course.title; const user_id=purchase.course.Instractor.id
        // the proof is already saved: a notification problem must not turn a saved submission into an error
        try {
            await this.notifiService.creatNotification(
                purchaseId, user_id,
                `طلب جديد `,
                `طلب جديد لكورس  ${courseTitle} اضغظ للتفاصيل `,
                NotificationType.PURCHASE
            );
        } catch (e) {
            console.error('notification failed after payment proof submit', e);
        }
        
    }


    /** Reads back a just-uploaded proof so its hash matches what a direct API upload would have produced. */
    private async downloadBytes(url: string): Promise<Buffer> {
        const res = await fetch(url);
        if (!res.ok) throw new BadRequestException('Could not read back the uploaded payment screenshot');
        return Buffer.from(await res.arrayBuffer());
    }

    /**
     * Every proof submitted to this instructor today (Cairo time), with the day's totals.
     * "Today" follows Africa/Cairo because the teachers and their wallets are in Egypt.
     * Each row also says what the course costs right now, so a price change after the request
     * shows up as a mismatch next to the transferred amount.
     */
    public async getTodayTransfers(insId: number) {
        const rows = await this.purchaseRepo.createQueryBuilder('purchase')
            .innerJoin('purchase.user', 'student')
            .innerJoin('purchase.course', 'course')
            .leftJoin('purchase.section', 'section')
            .where('course."instractorId" = :insId', { insId })
            .andWhere('purchase."submittedAt" IS NOT NULL')
            .andWhere(`(purchase."submittedAt" AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date`)
            .select([
                'purchase.id AS "id"',
                'purchase.status AS "status"',
                'purchase.amount AS "amount"',
                'purchase."transactionId" AS "transactionId"',
                'purchase."paymentMethod" AS "paymentMethod"',
                'purchase.thumbnail AS "thumbnail"',
                'purchase.suspicious AS "suspicious"',
                'purchase."suspiciousReason" AS "suspiciousReason"',
                'purchase."submittedAt" AS "submittedAt"',
                'student."fullName" AS "studentName"',
                'student.email AS "studentEmail"',
                'course.id AS "courseId"',
                'course.title AS "courseTitle"',
                'course.price AS "coursePrice"',
                'section.id AS "sectionId"',
                'section.title AS "sectionTitle"',
                'section.price AS "sectionPrice"',
                'section."discountPrice" AS "sectionDiscountPrice"',
                `COALESCE((SELECT SUM(p2.amount) FROM purchase p2 WHERE p2."userId" = purchase."userId" AND p2."courseId" = purchase."courseId" AND p2."sectionId" IS NOT NULL AND p2.status = 'PAID'), 0) AS "paidSections"`,
                'course."discountPrice" AS "courseDiscountPrice"',
            ])
            .orderBy('purchase."submittedAt"', 'DESC')
            .getRawMany();
        const items = rows.map((r) => {
            const expectedAmount = r.sectionId != null
                ? Number(r.sectionDiscountPrice ?? r.sectionPrice)
                // a whole-course request pays the course price minus what was already paid for its sections
                : (r.courseDiscountPrice != null ? Number(r.courseDiscountPrice) : Number(r.coursePrice)) - Number(r.paidSections ?? 0);
            return {
                purchaseId: r.id,
                status: r.status,
                amount: Number(r.amount),
                expectedAmount,
                amountMismatch: Number(r.amount) !== expectedAmount,
                transactionId: r.transactionId,
                paymentMethod: r.paymentMethod,
                proofUrl: r.thumbnail,
                suspicious: r.suspicious === true,
                suspiciousReason: r.suspiciousReason,
                submittedAt: r.submittedAt,
                student: { name: r.studentName, email: r.studentEmail },
                course: { id: r.courseId, title: r.courseTitle },
                section: r.sectionId != null ? { id: r.sectionId, title: r.sectionTitle } : null,
            };
        });
        const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
        const paidTotal = items.filter((item) => item.status === StatusEnum.PAID).reduce((sum, item) => sum + item.amount, 0);
        const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        return { date, count: items.length, totalAmount, paidTotal, items };
    }

    /** The student's own purchase request for one course: NONE when there is no request yet. */
    public async getMyPurchaseStatus(studentId: number, courseId: number, sectionId?: number | null) {
        const purchase = await this.findPurchase(studentId, courseId, sectionId ?? null);
        if (!purchase) {
            // enrolled without a request (old data): the student owns the course
            const owns = sectionId
                ? await this.enrollService.verifyStudentSectionAccess(studentId, sectionId, courseId)
                : await this.enrollService.hasWholeCourseAccess(studentId, courseId);
            return { courseId, sectionId: sectionId ?? null, status: owns ? StatusEnum.PAID : 'NONE' };
        }
        return {
            courseId,
            sectionId: sectionId ?? null,
            purchaseId: purchase.id,
            status: purchase.status,
            amount: purchase.amount,
            // rejected: the student can send a new request, which reopens this one, and sees why it was refused
            canRetry: purchase.status === StatusEnum.FAILED,
            rejectionReason: purchase.status === StatusEnum.FAILED ? (purchase.rejectionReason ?? null) : null,
        };
    }

    /** All purchase requests of the student with the course summary, newest first; optional status filter. */
    public async getMyPurchases(studentId: number, status?: StatusEnum) {
        if (status !== undefined && !Object.values(StatusEnum).includes(status)) {
            throw new BadRequestException('Invalid status');
        }
        const rows = await this.purchaseRepo.find({
            where: { user: { id: studentId }, ...(status ? { status } : {}) },
            relations: { course: true, section: true },
            select: { course: { id: true, title: true, thumbnail: true, price: true, discountPrice: true }, section: { id: true, title: true } },
            order: { id: 'DESC' },
        });
        return rows.map((p) => ({
            purchaseId: p.id, status: p.status, amount: p.amount,
            canRetry: p.status === StatusEnum.FAILED,
            rejectionReason: p.status === StatusEnum.FAILED ? (p.rejectionReason ?? null) : null,
            course: p.course, section: p.section ?? null,
        }));
    }

    public async getInsPurchase(insId: number, status?: StatusEnum) {
        // a subscription code writes no request: it is not one of the transfer requests this list is about
        const query = { ...(status ? { status: status } : {}), course: { Instractor: { id: insId } }, source: Not('code') };
        const purchases = await this.purchaseRepo.find({
            where: query, relations: {
                user: true,
                course: true,
                section: true
            }, select: {
                section: { id: true, title: true },
                user: {
                    fullName: true,
                    email: true
                }, course: {
                    title: true,
                    id: true,
                    discountPrice: true,
                    price: true,
                    thumbnail: true,
                }
            }
        })
        // a student who deleted his account keeps his payment row: show it as such instead of a blank name
        return purchases.map((p) => (p.user ? p : { ...p, user: { fullName: 'حساب محذوف', email: '' } as any }));
    }


    public async updatPurchaseStatus(purchaseId: number, status: StatusEnum, insId: number, reviewerId?: number, reason?: string) {
        if (!status || !purchaseId || !insId) throw new BadRequestException('Status or id  have not sended');
        // the instructor can only accept or reject a purchase
        if (status !== StatusEnum.PAID && status !== StatusEnum.FAILED) {
            throw new BadRequestException('Status must be PAID or FAILED');
        }
        // Everything that changes data runs in ONE transaction: if enrolling or saving the status fails,
        // both are rolled back (no unpaid enrollment, no PAID purchase without access).
        const info = await this.purchaseRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(PurchaseEntity);
            // lock the purchase row so two simultaneous approvals run one after the other
            const locked = await repo.findOne({ where: { id: purchaseId }, lock: { mode: 'pessimistic_write' } });
            if (!locked) throw new NotFoundException('Not Found');
            const purchase = await repo.findOne({
                where: { id: purchaseId },
                relations: { course: { Instractor: true }, user: true, section: true },
                select: {
                    section: { id: true, title: true },
                    course: { id: true, title: true, Instractor: { id: true } },
                    user: { id: true }
                }
            });
            if (!purchase) throw new NotFoundException('Not Found');
            if (purchase.course.Instractor.id != insId) throw new UnauthorizedException('You Can Not Access That');
            // an assistant (reviewer is not the teacher) can never decide on his own purchase
            if (reviewerId && reviewerId !== insId && purchase.user?.id === reviewerId) {
                throw new UnauthorizedException('You Can Not Review Your Own Purchase');
            }
            // only a purchase that the student submitted proof for can be reviewed, and an accepted one can
            // only be taken back (checked after the lock)
            const cancelling = locked.status === StatusEnum.PAID;
            if (cancelling) {
                if (status !== StatusEnum.FAILED) throw new BadRequestException('الطلب ده مقبول خلاص، بيتلغي بس');
                // taking a student's access back is the teacher's own decision, never his assistant's
                if (reviewerId && reviewerId !== insId) throw new UnauthorizedException('إلغاء اشتراك مقبول بيعمله المدرس نفسه');
            } else if (locked.status !== StatusEnum.WAITING_APPROVAL) {
                throw new BadRequestException('Only purchases waiting for approval can be updated');
            }
            const courseId = purchase.course.id;
            // a student who deleted his account keeps his payment row, but nobody can grant or take back
            // access for him any more (the deletion already closed the request)
            if (!purchase.user) throw new BadRequestException('الطالب حذف حسابه، الطلب ده مقفول ومش هينفع يتعدل');
            const studentId = purchase.user.id;
            const sectionId = purchase.section?.id ?? null;
            const reasonText = String(reason ?? '').trim().slice(0, 500);
            // a cancellation must say why: the student reads it on his request and can ask to join again
            if (cancelling && !reasonText) throw new BadRequestException('اكتب سبب إلغاء الاشتراك، الطالب هيشوفه');
            if (status === StatusEnum.PAID) {
                await this.enrollService.grantAccessInTransaction(manager, courseId, studentId, sectionId, purchaseId);
            } else if (cancelling) {
                // the access this one request gave goes back, and the enrollment with it when nothing is left
                await this.enrollService.revokeAccessInTransaction(manager, courseId, studentId, sectionId);
                await this.enrollService.dropEnrollmentIfNothingLeftInTransaction(manager, courseId, studentId);
            }
            // the reason is kept only on a refusal, and cleared when the same request is accepted later
            const rejectionReason = status === StatusEnum.FAILED ? (reasonText || null) : null;
            await repo.update(purchaseId, {
                status,
                reviewedById: reviewerId ?? insId,
                rejectionReason,
                // the instant the money was accepted: the month this earning belongs to for the platform commission
                // (a cancellation takes it back out again, so the earning is no longer counted)
                paidAt: status === StatusEnum.PAID ? new Date() : null,
            });
            return { courseId, studentId, courseTitle: purchase.section ? `${purchase.course.title} (قسم ${purchase.section.title})` : purchase.course.title, reason: rejectionReason, cancelling };
        });

        // notifications run after the commit; a notification problem must not undo the decision
        const paid = status === StatusEnum.PAID;
        try {
            await this.notifiService.creatNotification(
                info.courseId, info.studentId,
                `تحديث جديد`,
                paid
                    ? `تم قبول  طلب اشتراكك في كورس ${info.courseTitle} يمكنك الان  البدء في الكورس`
                    : info.cancelling
                        ? `تم إلغاء اشتراكك في كورس ${info.courseTitle} — السبب: ${info.reason}`
                        : `تم رفض  طلب اشتراكك في كورس ${info.courseTitle}${info.reason ? ` — السبب: ${info.reason}` : ' الرجاء التواصل مع صاحب الكورس'}`,
                NotificationType.PURCHASE
            );
        } catch (e) {
            console.error('notification failed after purchase update', e);
        }
        if (paid) return { message: 'Purchase Updated Successfully & Student emrollmented successfully' };
        return info.cancelling ? { message: 'تم إلغاء الاشتراك' } : { message: 'تم التحديث بنجاح' };
    }



    /**
     *  get all purchase for instractor
     * @param instractorId 
     * @param status 
     * @returns 
     */
    public async getPendingPurchase(instractorId: number, status?: StatusEnum) {
        const query = { ...(status ? { status: status } : {}), course: { Instractor: { id: instractorId } }, source: Not('code') }
        const purchases = await this.purchaseRepo.find({
            where: query
        });
        return purchases;
    }


    //get Last purchase

    public async getLastPendingPurchase(insId: number) {
        const last = await this.purchaseRepo.find({
            where: { course: { Instractor: { id: insId } }, status: StatusEnum.WAITING_APPROVAL, source: Not('code') }
            , take: 2, order: { enrolledAt: 'DESC', id: 'DESC' }, relations: { user: true, course: true, section: true },
            select: { section: { id: true, title: true }, user: { id: true, fullName: true, avatar: true }, course: { title: true, discountPrice: true, price: true } }
        })
        return last;
    }

    // geting count of purchaseing
    public async getPurchaseNum(instractorId: number) {
        const purchases = await this.purchaseRepo.count({
            where: { course: { Instractor: { id: instractorId } }, source: Not('code') }
        });
        const pendingPurshace = await this.purchaseRepo.count({
            where: { course: { Instractor: { id: instractorId } }, status: StatusEnum.WAITING_APPROVAL, source: Not('code') }
        })
        return {
            totalPurchase: purchases, wateing_aproave: pendingPurshace
        };
    }


    // get total profite

    async getTotalProfite(instractorId: number) {
        // the teacher's money: what his courses earned plus what his books earned. Both are accepted
        // transfers only, the same rows the platform commission and the reports count.
        const rows: { totalAmount: string | null }[] = await this.purchaseRepo.manager.query(
            `SELECT (
                COALESCE((SELECT SUM(p.amount) FROM purchase p
                            JOIN courses c ON c.id = p."courseId"
                           WHERE c."instractorId" = $1 AND p.status = $2), 0)
              + COALESCE((SELECT SUM(bp.amount) FROM book_purchase bp
                            JOIN books b ON b.id = bp."bookId"
                           WHERE b."teacherId" = $1 AND bp.status = $2), 0)
             )::text AS "totalAmount"`,
            [instractorId, StatusEnum.PAID],
        );
        // a database without any paid sale answers 0, in the same text type a non-empty SUM comes back in
        return String(rows?.[0]?.totalAmount ?? '0');
    }

    public async getMostCoursePurchased(insId: number) {
        const mostCoursePurshaced = await this.purchaseRepo.createQueryBuilder('purchase')
            .innerJoin('purchase.course', 'course').where('course.instractorId =:insId', { insId })
            .andWhere('purchase.status=:status', {
                status: StatusEnum.PAID
            }).select('course.id', 'courseId').addSelect('course.title', 'courseTitle').addSelect('course.price', 'coursePrice')
            .addSelect('COUNT(purchase.id)', 'purchaseCount').groupBy('course.id').addGroupBy('course.title').orderBy('"purchaseCount"', 'DESC').addOrderBy('course.id', 'ASC').limit(1).getRawOne();
        return mostCoursePurshaced;
    }


}
