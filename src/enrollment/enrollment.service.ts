import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EnrollmentEntity } from './enrollment.entity';
import { SectionAccessEntity } from './section-access.entity';
import { EntityManager, In, Repository } from 'typeorm';
import { QuizEntity } from 'src/quiz/quiz.entity';
import { CourseService } from 'src/course/course.service';
import { EnrollmentStatus } from 'src/utils/enums/enroll.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { CertificateService } from 'src/certificate/certificate.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { NotificationsService } from 'src/notifications/notifications.service';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

@Injectable()
export class EnrollmentService {
    constructor(
        @InjectRepository(EnrollmentEntity)
        private enrollRepo:Repository<EnrollmentEntity>,
        private courseService:CourseService,
        private certificateService:CertificateService,
        private notifiService:NotificationsService,
        @InjectRepository(SectionAccessEntity)
        private accessRepo:Repository<SectionAccessEntity>
    ){}

    /**
     * enroll course afer checking existing and publishment
     * @param courseId 
     * @param studentId 
     * @returns enrolled successsfully
     */
async enrollCourse(courseId:number,studentId:number){
if(!courseId||!studentId) throw new BadRequestException();
const exist=await this.enrollRepo.findOne({where:{
    course:{id:courseId},
    user:{id:studentId}
}})
if(exist&&exist.suspendedAt) throw new BadRequestException('تم إيقاف حسابك في هذا الكورس من المدرّس');
if(exist) throw new BadRequestException('You are alrealdy enroll this course');

const course=await this.courseService.getSingleCourse(courseId);
if(!course) throw new NotFoundException('Course is not existed')
if(!course.isPublished) throw new BadRequestException('Course is not Published Yet');
// a course with nothing to watch cannot be joined
if(!(await this.courseService.hasContent(courseId))) throw new NotFoundException('Course is not existed');
// One enrollment per student and course is enforced by the database. The insert ignores a conflict, so two
// requests arriving together create one row; the loser gets the same answer as a repeated request and the
// existing enrollment (status, progress) is left untouched.
const created=await this.insertEnrollmentIgnoringDuplicate(this.enrollRepo.manager,courseId,studentId);
if(!created) throw new BadRequestException('You are alrealdy enroll this course');
          //creating notification for instractor
 await this.notifiService.creatNotification(
               courseId,studentId,
               `اشتراك ناجح `,
              ` تم اشتركك بنجاح في كورس ${course.title}`,
               NotificationType.ENROLLMENT  
               )
                       
}

/**
 * INSERT ... ON CONFLICT ON CONSTRAINT "UQ_enrollments_user_course" DO NOTHING (only the one-enrollment-per-student-and-course rule). Never updates an existing row.
 * @returns true when a new row was inserted, false when the student was already enrolled
 */
private async insertEnrollmentIgnoringDuplicate(manager:EntityManager,courseId:number,studentId:number):Promise<boolean>{
const result=await manager.createQueryBuilder()
    .insert()
    .into(EnrollmentEntity)
    .values({course:{id:courseId},user:{id:studentId}})
    // names the one rule this is about: any other constraint violation still raises and rolls the transaction back
    .onConflict('ON CONSTRAINT "UQ_enrollments_user_course" DO NOTHING')
    .execute();
return result.raw.length>0;
}



/**
 * Enroll a student inside an existing database transaction (used when an instructor approves a purchase).
 * Uses the transaction manager so the enrollment is rolled back together with the purchase update.
 * @returns true if a new enrollment was created, false if the student was already enrolled
 */
async enrollCourseInTransaction(manager:EntityManager,courseId:number,studentId:number):Promise<boolean>{
if(!courseId||!studentId) throw new BadRequestException();
const repo=manager.getRepository(EnrollmentEntity);
const exist=await repo.findOne({where:{course:{id:courseId},user:{id:studentId}}});
if(exist) return false;
const course=await this.courseService.getSingleCourse(courseId);
if(!course) throw new NotFoundException('Course is not existed');
if(!course.isPublished) throw new BadRequestException('Course is not Published Yet');
// the purchase approval runs in a transaction: ON CONFLICT DO NOTHING keeps it alive when another request enrolled the student first
return await this.insertEnrollmentIgnoringDuplicate(manager,courseId,studentId);
}


/**
 * Getting Courses Belongs to students
 * @param studentId 
 * @returns Student Courses
 */
 public async getStudentCourses(studentId:number,status?:EnrollmentStatus){
if(!studentId) throw new BadRequestException('Id is not provided');
const q={...( status ?{status:status}:{})}
const courses=await this.enrollRepo.find({
    where:{user:{id:studentId},...q},relations:{
    course:true,    
    },select:{
        course:{
         id:true,thumbnail:true,title:true,createdAt:true,price:true,discountPrice:true,Instractor:true,isFinished:true
        }
    }
});
if(courses.length==0) return [];
const ids=courses.map(e=>e.course?.id).filter(id=>id!=null);
const progress=await this.getCoursesProgress(studentId,ids);
const sections=await this.getSectionCounts(studentId,ids);
// ownedSections/totalSections let the app mark a course the student bought only in part (wholeCourseAccess=false)
return courses.map(e=>({...e,progressPercent:progress.get(e.course?.id)??0,
    ownedSections:sections.get(e.course?.id)?.owned??0,totalSections:sections.get(e.course?.id)?.total??0}));
 }

 /** per course: how many sections exist and how many of them the student holds an unexpired grant for */
 public async getSectionCounts(studentId:number,courseIds:number[]){
const result=new Map<number,{owned:number,total:number}>();
if(!courseIds.length) return result;
const rows:{courseId:number|string,total:number|string,owned:number|string}[]=await this.enrollRepo.manager.query(
`SELECT s."courseId" AS "courseId", COUNT(s.id) AS total,
        COUNT(a.id) FILTER (WHERE a."expiresAt" IS NULL OR a."expiresAt" > now()) AS owned
 FROM sections s
 LEFT JOIN section_access a ON a."sectionId" = s.id AND a."userId" = $1
 WHERE s."courseId" = ANY($2) AND s."deletedAt" IS NULL
 GROUP BY s."courseId"`,[studentId,courseIds]);
for(const r of rows) result.set(Number(r.courseId),{owned:Number(r.owned),total:Number(r.total)});
return result;
 }

 /**
  * Percent of lessons the student completed, per course (0-100, whole number).
  * A course with no lessons is 0.
  */
 public async getCoursesProgress(studentId:number,courseIds:number[]){
const result=new Map<number,number>();
if(!courseIds.length) return result;
const rows:{courseId:number|string,total:number|string,done:number|string}[]=await this.enrollRepo.manager.query(
`SELECT s."courseId" AS "courseId", COUNT(l.id) AS total, COUNT(p.id) FILTER (WHERE p.completed = true) AS done
 FROM sections s
 JOIN lessons l ON l."sectionId" = s.id
 LEFT JOIN progreses p ON p."lessonId" = l.id AND p."userId" = $1
 WHERE s."courseId" = ANY($2) AND s."deletedAt" IS NULL
 GROUP BY s."courseId"`,[studentId,courseIds]);
for(const r of rows){
const total=Number(r.total),done=Number(r.done);
result.set(Number(r.courseId),total>0?Math.round((done*100)/total):0);
}
return result;
 }

 public async verifyStudentEnrollment(studentId:number,courseId:number){
const enroll=await this.enrollRepo.findOne({
    where:{user:{id:studentId},course:{id:courseId}}
});
// a suspended student has no access, so every lesson, exam and progress check that relies on this says no
return !!enroll&&!enroll.suspendedAt;
 }

 /** the enrollment exists, suspended or not (the teacher's own view of the roster) */
 public async isEnrolledIncludingSuspended(studentId:number,courseId:number){
const enroll=await this.enrollRepo.findOne({where:{user:{id:studentId},course:{id:courseId}},select:{id:true}});
return !!enroll;
 }

 /** true when the teacher suspended this student from the course */
 public async isSuspended(studentId:number,courseId:number){
if(!studentId||!courseId) return false;
const enroll=await this.enrollRepo.findOne({where:{user:{id:studentId},course:{id:courseId}},select:{id:true,suspendedAt:true}});
return !!enroll?.suspendedAt;
 }

 /**
  * Suspend (or lift the suspension of) one student in one course. Only the course's own teacher or an admin;
  * someone else's course or a student who is not enrolled gives the same 404.
  */
 public async setSuspended(courseId:number,studentId:number,userId:number,role:UserRoles|undefined,suspended:boolean){
if(!courseId||!studentId) throw new BadRequestException();
const course=await this.courseService.getSingleCourse(courseId);
if(role!==UserRoles.ADMIN&&course.Instractor.id!==userId) throw new NotFoundException('Student not found in this course');
const enroll=await this.enrollRepo.findOne({where:{user:{id:studentId},course:{id:courseId}}});
if(!enroll) throw new NotFoundException('Student not found in this course');
enroll.suspendedAt=suspended?(enroll.suspendedAt??new Date()):null;
await this.enrollRepo.save(enroll);
return {suspended,suspendedAt:enroll.suspendedAt};
 }

 /**
  * Take back what one accepted purchase gave: for a whole-course purchase the course-wide flag,
  * for a section purchase that one section grant. Runs inside the caller's transaction, so a
  * failure takes the purchase's own status change back with it.
  */
 public async revokeAccessInTransaction(manager:EntityManager,courseId:number,studentId:number,sectionId:number|null){
 if(sectionId==null){
  await manager.update(EnrollmentEntity,{course:{id:courseId},user:{id:studentId}},{wholeCourseAccess:false});
  return;
 }
 await manager.query(
  `DELETE FROM section_access WHERE "userId" = $1 AND "courseId" = $2 AND "sectionId" = $3`,
  [studentId,courseId,sectionId]);
 }

 /** Does the student still hold any part of this course: the whole course, or a section that has not expired? */
 private async hasAnyAccessInTransaction(manager:EntityManager,courseId:number,studentId:number):Promise<boolean>{
 const enroll=await manager.findOne(EnrollmentEntity,{where:{course:{id:courseId},user:{id:studentId}},select:{id:true,wholeCourseAccess:true}});
 if(!enroll) return false;
 if(enroll.wholeCourseAccess) return true;
 const rows:{n:string}[]=await manager.query(
  `SELECT COUNT(*) AS n FROM section_access WHERE "userId" = $1 AND "courseId" = $2 AND ("expiresAt" IS NULL OR "expiresAt" > now())`,
  [studentId,courseId]);
 return Number(rows[0]?.n ?? 0)>0;
 }

 /**
  * The student holds nothing of this course any more, so the enrollment row goes, and the certificate
  * he was given for it too: a certificate stands for a course he owned and finished. His lesson
  * progress stays where it is, so joining again carries on from the lesson he stopped at.
  * @returns true when the enrollment was removed
  */
 public async dropEnrollmentIfNothingLeftInTransaction(manager:EntityManager,courseId:number,studentId:number):Promise<boolean>{
 if(await this.hasAnyAccessInTransaction(manager,courseId,studentId)) return false;
 await manager.query(`DELETE FROM certificates WHERE "courseId" = $1 AND "studentId" = $2`,[courseId,studentId]);
 await manager.query(`DELETE FROM enrollments WHERE "courseId" = $1 AND "userId" = $2`,[courseId,studentId]);
 return true;
 }

 /**
  * The course's teacher takes back a subscription he had already accepted: the money never arrived,
  * a copied receipt turned up later, or the student asked for his money back. Every accepted request
  * of that student in that course goes back to FAILED with the teacher's reason, so the student reads
  * why and can ask to join again. The access those requests gave is taken back with it, and when
  * nothing of the course is left the enrollment and its certificate go too.
  * Only the course's own teacher (or an admin) may do this; a student in someone else's course gets
  * the same 404 as a course that does not exist.
  */
 public async cancelSubscription(courseId:number,studentId:number,userId:number,role:UserRoles|undefined,reason:string){
 if(!courseId||!studentId) throw new BadRequestException();
 const why=String(reason??'').trim().slice(0,500);
 if(!why) throw new BadRequestException('اكتب سبب إلغاء الاشتراك، الطالب هيشوفه');
 const course=await this.courseService.getSingleCourse(courseId);
 if(!course) throw new NotFoundException('Course Not Found');
 if(role!==UserRoles.ADMIN&&course.Instractor.id!==userId) throw new NotFoundException('Student not found in this course');
 const outcome=await this.enrollRepo.manager.transaction(async(manager)=>{
  const enroll=await manager.findOne(EnrollmentEntity,{where:{course:{id:courseId},user:{id:studentId}},select:{id:true}});
  // the accepted requests are locked first, so two cancellations of the same student run one after the other
  const paid=await manager.getRepository(PurchaseEntity).find({
   where:{user:{id:studentId},course:{id:courseId},status:StatusEnum.PAID},
   select:{id:true},order:{id:'ASC'},lock:{mode:'pessimistic_write'}
  });
  if(!enroll&&!paid.length) throw new BadRequestException('مفيش اشتراك مقبول في الكورس ده');
  if(paid.length){
   await manager.getRepository(PurchaseEntity).update(
    {id:In(paid.map(p=>p.id))},
    {status:StatusEnum.FAILED,rejectionReason:why,reviewedById:userId});
  }
  // the whole subscription goes, not one request: the course flag and every section grant of this course
  await manager.update(EnrollmentEntity,{course:{id:courseId},user:{id:studentId}},{wholeCourseAccess:false});
  await manager.query(`DELETE FROM section_access WHERE "userId" = $1 AND "courseId" = $2`,[studentId,courseId]);
  const enrollmentRemoved=await this.dropEnrollmentIfNothingLeftInTransaction(manager,courseId,studentId);
  return {cancelled:paid.length,enrollmentRemoved,courseTitle:course.title};
 });
 // the decision is saved: a notification problem must not turn it into an error
 try{
  await this.notifiService.creatNotification(
   courseId,studentId,
   `تحديث جديد`,
   `تم إلغاء اشتراكك في كورس ${outcome.courseTitle} — السبب: ${why}`,
   NotificationType.PURCHASE);
 }catch(e){
  console.error('notification failed after subscription cancel',e);
 }
 return {message:'تم إلغاء الاشتراك',cancelled:outcome.cancelled,enrollmentRemoved:outcome.enrollmentRemoved};
 }

 /**
  * Can the student open this section's paid lessons and exams? True when his enrollment covers the
  * whole course, or a section grant exists that has not expired. Pass the course id when the caller
  * already knows it to skip one lookup.
  */
 public async verifyStudentSectionAccess(studentId:number,sectionId:number,courseIdHint?:number):Promise<boolean>{
if(!studentId||!sectionId) return false;
let courseId=courseIdHint;
if(!courseId){
const rows:{courseId:number|string}[]=await this.accessRepo.manager.query(
`SELECT s."courseId" AS "courseId" FROM sections s WHERE s.id = $1`,[sectionId]);
courseId=rows[0]?.courseId==null?undefined:Number(rows[0].courseId);
if(!courseId) return false;
}
const enroll=await this.enrollRepo.findOne({
    where:{user:{id:studentId},course:{id:courseId}}
});
if(!enroll||enroll.suspendedAt) return false;
if(enroll.wholeCourseAccess) return true;
const grant=await this.accessRepo.findOne({
    where:{user:{id:studentId},section:{id:sectionId}}
});
if(!grant) return false;
return !grant.expiresAt || grant.expiresAt.getTime()>Date.now();
 }

 /**
  * Can the student open this exam? The exam's section is its own section or, for an exam linked to a lesson,
  * that lesson's section. An exam with neither (a course-level exam) needs only an enrollment.
  */
 public async verifyStudentQuizAccess(studentId:number,quizId:number,courseId:number):Promise<boolean>{
if(!(await this.verifyStudentEnrollment(studentId,courseId))) return false;
const quiz:any=await this.accessRepo.manager.findOne(QuizEntity as any,{where:{id:quizId},relations:{section:true,lesson:{section:true}}} as any);
const sectionId=quiz?.section?.id ?? quiz?.lesson?.section?.id;
if(sectionId==null) return true;
return this.verifyStudentSectionAccess(studentId,Number(sectionId),courseId);
 }

 /** true only when the student's enrollment covers every section of the course (a whole-course purchase) */
 public async hasWholeCourseAccess(studentId:number,courseId:number):Promise<boolean>{
if(!studentId||!courseId) return false;
const enroll=await this.enrollRepo.findOne({
    where:{user:{id:studentId},course:{id:courseId}},select:{id:true,wholeCourseAccess:true,suspendedAt:true}
});
return enroll?.wholeCourseAccess===true&&!enroll.suspendedAt;
 }

 /**
  * The section ids of one course the student may open, or 'ALL' for a whole-course enrollment.
  * Expired grants are left out.
  */
 public async getAccessibleSectionIds(studentId:number,courseId:number):Promise<number[]|'ALL'>{
if(!studentId||!courseId) return [];
const enroll=await this.enrollRepo.findOne({
    where:{user:{id:studentId},course:{id:courseId}},select:{id:true,wholeCourseAccess:true,suspendedAt:true}
});
if(!enroll||enroll.suspendedAt) return [];
if(enroll.wholeCourseAccess) return 'ALL';
const rows:{sectionId:number|string}[]=await this.accessRepo.manager.query(
`SELECT "sectionId" FROM section_access WHERE "userId" = $1 AND "courseId" = $2 AND ("expiresAt" IS NULL OR "expiresAt" > now())`,[studentId,courseId]);
return rows.map(r=>Number(r.sectionId));
 }

 /**
  * Gives the student access after an approved transfer, inside the approval transaction so a failure
  * rolls the approval back too. sectionId null = the whole course: the enrollment covers every section,
  * even ones added later. Otherwise a single section grant is inserted; a repeat approval keeps the old row.
  */
 async grantAccessInTransaction(manager:EntityManager,courseId:number,studentId:number,sectionId:number|null,purchaseId:number){
await this.enrollCourseInTransaction(manager,courseId,studentId);
const enrollRepo=manager.getRepository(EnrollmentEntity);
if(sectionId==null){
    await enrollRepo.update({course:{id:courseId},user:{id:studentId}},{wholeCourseAccess:true});
    return;
}
await manager.createQueryBuilder()
    .insert()
    .into(SectionAccessEntity)
    .values({user:{id:studentId},section:{id:sectionId},course:{id:courseId},purchase:{id:purchaseId}})
    // a second approval of the same section keeps the original grant (and its purchase link)
    .onConflict('ON CONSTRAINT "UQ_section_access_user_section" DO NOTHING')
    .execute();
 }

 /**
  * An instructor may only read data of a student who is enrolled in one of the instructor's own courses.
  * Unknown course, a course owned by someone else and a student who is not enrolled all give the same 404,
  * so the answer does not reveal which of them it was.
  */
 public async assertInstructorCanViewStudent(courseId:number,studentId:number,insId:number){
if(!courseId||!studentId||!insId) throw new BadRequestException();
const course=await this.courseService.getSingleCourse(courseId);
if(course.Instractor.id!==insId) throw new NotFoundException('Student not found in this course');
const enrolled=await this.isEnrolledIncludingSuspended(studentId,courseId);
if(!enrolled) throw new NotFoundException('Student not found in this course');
 }

 /**
  * Roster of a course: an admin sees every course, an instructor only their own.
  * Someone else's course gives the same 404 as a course that does not exist.
  */
 public async getCourseStudentsFor(courseId:number,userId:number,role?:UserRoles){
if(!courseId) throw new BadRequestException();
if(role!==UserRoles.ADMIN){
const course=await this.courseService.getSingleCourse(courseId);
if(course.Instractor.id!==userId) throw new NotFoundException('Course not found with this id');
}
return await this.getCourseStudents(courseId);
 }

 /**
  * get stusents whos enrolled that course
  * @param courseId 
  * @returns stusents
  */
 public async getCourseStudents(courseId:number){
if(!courseId) throw new BadRequestException();
const users=await this.enrollRepo.find({
    where:{
        course:{id:courseId }
    },relations:{user:true},select:{user:{
        id:true,
        fullName:true,
        avatar:true,
        // contact data only (never a login): the teacher of this course reaches his student and his parent
        phone:true,
        guardianWhatsapp:true
    }}
});
if(users.length==0) return {messsage:'No Users Purchase this course'};
return users;
}

/**
 * get number of students who purchase this course
 * @param courseId 
 * @returns count of students
 */

public async getCourseStdentsCount(courseId:number){
const count=await this.enrollRepo.count({
 where:{course:{id:courseId}}   
})
return count;
}

/**
 * get number of students who purchase with the Instractor
 * @param  
 * @returns count of students
 */

public async getStudentsCountWithInstractor(instractorId:number){
if(!instractorId) throw new BadRequestException();
const count=await this.enrollRepo.count({
 where:{
    course:{
        Instractor:{
            id:instractorId
        }
    }
 }   
})
return count;
}

/**
 * A student reached the end of the lessons that exist today.
 * The course only ends when the teacher says so, so this completes the enrollment and issues the
 * certificate only if the course is already closed; otherwise the student simply waits.
 * @param courseId
 * @param userId
 */
public async markLessonsFinished(courseId:number,userId:number){
    const course=await this.courseService.getSingleCourse(courseId);
    if(!course) return { message:'Course Is not Found' };
    if(!course.isFinished) return { message:'الكورس لسه مفتوح، مستني المدرس يقفله عشان تاخد الشهادة' };
    if(!(await this.courseIsClosed(course)))
        return { message:'الكورس اتضافله دروس بعد ما المدرس أنهى، مستني يقفله تاني عشان تاخد الشهادة' };
    if(!(await this.finishedEveryLesson(courseId,userId)))
        return { message:'لسه فاضل دروس في الكورس، خلّصها كلها وبعدها الشهادة' };
    return this.updateEnrollStatus(courseId,userId);
}

/**
 * The teacher closes the course: every student who finished all its lessons is completed and gets
 * his certificate, in one go.
 * @param courseId
 * @param insId the teacher asking (or an admin)
 * @returns how many were completed
 */
public async finishCourse(courseId:number,insId:number,role?:UserRoles){
    const course=await this.courseService.getSingleCourse(courseId);
    if(!course) throw new NotFoundException('Course Not Found');
    if(role!==UserRoles.ADMIN && course.Instractor.id!==insId) throw new UnauthorizedException('You Do not Own This Course');
    await this.enrollRepo.manager.query(
        `UPDATE courses SET "isFinished" = true, "finishedAt" = NOW() WHERE id = $1`,[courseId]);
    // students who watched every lesson of the course (a course with no lessons completes nobody)
    const finished: { userId: number }[] = await this.enrollRepo.manager.query(
        `SELECT e."userId" AS "userId" FROM enrollments e
          WHERE e."courseId" = $1
            AND (SELECT COUNT(*) FROM lessons l JOIN sections s ON s.id = l."sectionId" WHERE s."courseId" = $1 AND s."deletedAt" IS NULL) > 0
            AND (SELECT COUNT(*) FROM lessons l JOIN sections s ON s.id = l."sectionId" WHERE s."courseId" = $1 AND s."deletedAt" IS NULL)
                = (SELECT COUNT(*) FROM progreses p JOIN lessons l ON l.id = p."lessonId"
                    JOIN sections s ON s.id = l."sectionId"
                    WHERE s."courseId" = $1 AND s."deletedAt" IS NULL AND p."userId" = e."userId" AND p.completed = true)`,[courseId]);
    for(const row of finished){
        await this.updateEnrollStatus(courseId, Number(row.userId));
    }
    return { message:'تم إنهاء الكورس', completedStudents: finished.length };
}

/**
 * The teacher opens the course again (he wants to add lessons): the certificates already handed out
 * for it are taken back, and the completed students go back to learning. They get a certificate
 * again when they finish the new lessons and he closes the course once more.
 * @param courseId
 * @param insId
 */
public async reopenCourse(courseId:number,insId:number,role?:UserRoles){
    const course=await this.courseService.getSingleCourse(courseId);
    if(!course) throw new NotFoundException('Course Not Found');
    if(role!==UserRoles.ADMIN && course.Instractor.id!==insId) throw new UnauthorizedException('You Do not Own This Course');
    return this.reopenCourseRow(courseId);
}

/**
 * The course goes back to open and what was handed out for it is taken back: the certificates are
 * deleted (a certificate only ever stands for a course its student finished and the teacher ended,
 * so a taken-back one must not keep a number that still verifies) and its completed students return
 * to learning.
 */
private async reopenCourseRow(courseId:number){
    await this.enrollRepo.manager.query(
        `UPDATE courses SET "isFinished" = false, "finishedAt" = NULL WHERE id = $1`,[courseId]);
    const revoked: { count: string }[] = await this.enrollRepo.manager.query(
        `DELETE FROM certificates WHERE "courseId" = $1 RETURNING 1 AS count`,[courseId]);
    await this.enrollRepo.manager.query(
        `UPDATE enrollments SET status = $2, "completedAt" = NULL WHERE "courseId" = $1 AND status = $3`,
        [courseId, EnrollmentStatus.IN_PROGRESS, EnrollmentStatus.COMPLETED]);
    return { message:'تم فتح الكورس تاني', revokedCertificates: revoked.length };
}

/**
 * The content of a course changed: a lesson or a section was added, edited or deleted. A course the
 * teacher had ended goes back to open, because his students now have lessons they have not watched
 * and the certificates already given were for a shorter course. An open course is left as it is.
 * @param courseId the course the changed lesson or section belongs to
 * @returns what was taken back, or null when the course was already open
 */
public async reopenOnContentChange(courseId:number){
    if(!courseId) return null;
    try {
        const course=await this.courseService.getSingleCourse(courseId);
        if(!course?.isFinished) return null;
        // Only the course goes back to open. Nothing is deleted and no student is reset: a
        // certificate a student already earned stays his, and his history stays as it is.
        await this.enrollRepo.manager.query(
            `UPDATE courses SET "isFinished" = false, "finishedAt" = NULL WHERE id = $1`,[courseId]);
        return { message:'تم فتح الكورس تاني' };
    } catch (e) {
        // The lesson or section the teacher just saved stays saved. Issuing a certificate does not
        // depend on this call succeeding: courseIsClosed() reads the lessons themselves, so a course
        // that got a new lesson after it was ended cannot hand out a certificate even if this failed.
        console.error(`Reopening course ${courseId} after a content change failed: ${(e as Error)?.message}`);
        return null;
    }
}

/**
 * Is the course closed in a way that can hand out a certificate? The teacher ended it, and no lesson
 * was added to it after that moment. The second half is read from the lessons themselves, so it
 * holds even if the reopen that should have run when the lesson was added did not.
 */
private async courseIsClosed(course:{ id:number; isFinished:boolean; finishedAt?:Date|null }){
    if(!course?.isFinished || !course.finishedAt) return false;
    const rows:{n:string}[]=await this.enrollRepo.manager.query(
        `SELECT COUNT(*) AS n FROM lessons l JOIN sections s ON s.id = l."sectionId"
          WHERE s."courseId" = $1 AND s."deletedAt" IS NULL AND l."createdAt" > $2`,
        [course.id, course.finishedAt]);
    return Number(rows[0]?.n ?? 0) === 0;
}

/**
 * Did this student finish every lesson of the course? A course with no lessons finishes nobody.
 * @returns true only when every lesson of the course is marked completed for him
 */
private async finishedEveryLesson(courseId:number,userId:number){
    const rows:{total:string;done:string}[]=await this.enrollRepo.manager.query(
        `SELECT
            (SELECT COUNT(*) FROM lessons l JOIN sections s ON s.id = l."sectionId" WHERE s."courseId" = $1 AND s."deletedAt" IS NULL) AS total,
            (SELECT COUNT(*) FROM progreses p JOIN lessons l ON l.id = p."lessonId"
               JOIN sections s ON s.id = l."sectionId"
               WHERE s."courseId" = $1 AND s."deletedAt" IS NULL AND p."userId" = $2 AND p.completed = true) AS done`,
        [courseId,userId]);
    const total=Number(rows[0]?.total ?? 0);
    const done=Number(rows[0]?.done ?? 0);
    return total>0 && done>=total;
}

/**
 * Update Status By Instractor After Student Confirm checkout
 * @param courseId 
 * @param userId 
 * @returns  updated successfully message
 */
public async updateEnrollStatus(courseId:number,userId:number){
const enroll=await this.enrollRepo.findOne({
    where:{course:{id:courseId},user:{id:userId}},relations:{course:true},select:{course:{title:true}}
})
if(!enroll) return {
    message:'Enroll Is not Found'
};
// A certificate stands for a course its student finished and the teacher ended. The check sits here,
// not only in the caller, so no path (a retry, a repair, a progress update) can issue one for a
// course that is still open or has lessons the student has not watched.
const course=await this.courseService.getSingleCourse(courseId);
if(!course?.isFinished) return { message:'الكورس لسه مفتوح، مستني المدرس يقفله عشان تاخد الشهادة' };
if(!(await this.courseIsClosed(course)))
    return { message:'الكورس اتضافله دروس بعد ما المدرس أنهى، مستني يقفله تاني عشان تاخد الشهادة' };
if(!(await this.finishedEveryLesson(courseId,userId)))
    return { message:'لسه فاضل دروس في الكورس، خلّصها كلها وبعدها الشهادة' };
  if (enroll.status === EnrollmentStatus.COMPLETED){
 // Already completed: make sure the certificate exists. This repairs a completion whose certificate step failed
 // (or an old completed enrollment without one). creatCertification does nothing when the certificate is already there.
 // The recorded completedAt is passed on as it is (it can be empty on old rows; no date is made up).
 await this.certificateService.creatCertification(userId,courseId,enroll.course.title,enroll.completedAt);
 return ;
 }
enroll.status=EnrollmentStatus.COMPLETED;
const completedAt=new Date();
enroll.completedAt=completedAt;
const courseTitle=enroll.course.title;
await this.enrollRepo.save(enroll);
await this.certificateService.creatCertification(userId,courseId,courseTitle,completedAt);
return {message:'تم اكمال الكورس  بنجاح الف الف مبروك'}
}

// نسبة انتهاء الطلاب من الكورسات 
public async getStudentsCourseCompletionRate(insId:number){
const total=await this.enrollRepo.count({
    where:{course:{Instractor:{id:insId}}}
});
const completed=await this.enrollRepo.count({
    where:{course:{Instractor:{id:insId}},status:EnrollmentStatus.COMPLETED}
});
if(total==0) return {totalStudents:0,completedStudents:0,completionPercentage:0};
return {
     totalStudents: total,
    completedStudents: completed,
    completionPercentage: (completed * 100) / total
}
}








/** dashboared
 * getting last courses  belongs to student
 * @param studentId 
 * @returns last  courses 
 */
public async getLastCoursesOfStudent(studentId:number){
const coursesCount=await this.enrollRepo.find({
    where:{
       user:{id:studentId}
    },relations:{course:true},select:{course:{
        id:true,title:true,thumbnail:true
    }}
    ,order:{enrolledAt:'DESC',id:'DESC'},take:2
})
return coursesCount;
}

/** dashboared
 * getting Persentage Of Completed Course to student
 * @param studentId 
 * @returns Persentage 
 */
public async getStudentCoursesCount(studentId:number){
const enrolldCount=await this.enrollRepo.count({
    where:{user:{id:studentId}}
});
const completedCourse=await this.enrollRepo.count({
    where:{user:{id:studentId},status:EnrollmentStatus.COMPLETED}
});
const inProgress=await this.enrollRepo.count({
    where:{user:{id:studentId},status:EnrollmentStatus.IN_PROGRESS}
});

const persentage=enrolldCount===0?0:(completedCourse*100)/enrolldCount
return {
    total:enrolldCount,completed:completedCourse,inProgress,persentage
}}


   public async getCommonCategory(studentId:number){
   const lastEnrollCourse=await this.enrollRepo.findOne({
    where:{user:{id:studentId}},order:{enrolledAt:'DESC',id:'DESC'},relations:{course:{category:true}}
   })
   const cat=lastEnrollCourse?.course?.category?.id;
    // no enrollment (or a course without category): nothing to base a suggestion on
    if(cat==null) return [];
    return this.courseService.getSuggestedCourses(cat);
   }





}
