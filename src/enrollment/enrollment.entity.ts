import { CourseEntity } from "src/course/course.entity";
import { UserEntity } from "src/User/user.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { EnrollmentStatus } from "src/utils/enums/enroll.enum";
import {  Column, CreateDateColumn, Entity, ManyToOne, PrimaryGeneratedColumn, Unique, Index } from "typeorm";

@Entity({name:'enrollments'})
@Unique('UQ_enrollments_user_course',['user','course'])
export class EnrollmentEntity{
    @PrimaryGeneratedColumn()
    id!:number;

      @CreateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP,nullable:true})
      enrolledAt!:Date
      
      @Column({
    type: 'enum',
    enum: EnrollmentStatus,
    default: EnrollmentStatus.IN_PROGRESS})
   status!: EnrollmentStatus;

   // true when the student paid for the whole course: every section opens, including ones added later.
   // false = the student buys sections one by one (section_access rows say which).
   @Column({ default: false })
   wholeCourseAccess!: boolean;

   // Empty (null) until the student really completes the course (updateEnrollStatus sets it together with
   // status=COMPLETED). It has no database default on purpose: a default would stamp the enrollment time.
   @Column({ nullable: true ,type:'timestamp'})
  completedAt!: Date | null;

   // Empty = active. A date = the teacher suspended this student from the course at that time: every lesson,
   // exam and progress call is refused until the teacher lifts it. Progress and certificates are kept.
   @Column({ nullable: true ,type:'timestamp'})
   suspendedAt!: Date | null;

      @ManyToOne(()=>UserEntity,(user)=>user.enrolls)
      user!:UserEntity

       @Index('IDX_enrollments_course')
       @ManyToOne(()=>CourseEntity,(course)=>course.enrolls)
      course!:CourseEntity


}
