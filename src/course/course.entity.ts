import { CategoryEntity } from "src/category/category.entity";
import { CertificateEntity } from "src/certificate/certificate.entity";
import { EnrollmentEntity } from "src/enrollment/enrollment.entity";
import { QuizEntity } from "src/quiz/quiz.entity";
import { ReviewEntity } from "src/review/review.enity";
import { SectionEntity } from "src/section/section.entity";
import { UserEntity } from "src/User/user.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { CourseLevel } from "src/utils/enums/level.enum";
import { CourseSellMode } from "src/utils/enums/sellMode.enum";
import { Column, CreateDateColumn, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn, Index } from "typeorm";

@Entity({name:'courses'})
export class CourseEntity{
    @PrimaryGeneratedColumn()
    id!:number;

    @Column({length:100})
    title!:string;

    @Column({nullable:true})
    describtion!:string;
  
    @Column({})
    price!:number;

    @Column({type:'text',array:true})
    covers!:string[]

    @Column({type:'text',array:true, default: () => "'{}'",})
    requirements!: string[];


    @Column({nullable:true})
     thumbnail !:string;   //  صورة الكورس
     @Column()
     publicId!: string;

     // null = an old course made before grades existed; the teacher picks one when he edits it
     @Column({type:'enum', enum:CourseLevel, nullable:true})
     level!:CourseLevel | null

     @Column({ default: true })
     isPublished!: boolean;
     // the teacher closed the course. Certificates are only issued after this, so a student who
     // finishes the lessons that exist today is not handed a certificate while lessons are still coming.
     @Column({ default: false })
     isFinished!: boolean;
     @Column({ type: 'timestamp', nullable: true })
     finishedAt!: Date | null;

     // set when an admin hid the course ('admin') or hid it because its teacher was suspended ('teacher_suspended'); the teacher cannot publish it again while set
     @Column({ type:'varchar', length:20, nullable:true })
     adminHiddenReason!: string | null;
  
     @Column({ nullable: true })
     discountPrice!: number;

     // how the course is sold: whole course, per section, or both. price/discountPrice stay the whole-course price.
     @Column({ length: 10, default: CourseSellMode.COURSE })
     sellMode!: CourseSellMode;
      
     @Column({ default: 0 })
    duration!: number;

  // the teacher's WhatsApp group for this course (a chat.whatsapp.com invite). Empty = no group.
  // Only the owner, an admin and enrolled students get it back from the API.
  @Column({ type: 'varchar', length: 200, nullable: true })
  whatsappGroupUrl!: string | null;
  
    @CreateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP})
    createdAt!:Date


    @UpdateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP,onUpdate:CURRENT_TIMESTAMP})
    updatedAt!:Date
    
    @Index('IDX_courses_instractor')
    @ManyToOne(()=>UserEntity,(user)=>user.courses)
    Instractor!:UserEntity
     
    @Index('IDX_courses_category')
    @ManyToOne(()=>CategoryEntity,(catog)=>catog.courses)
    category!:CategoryEntity

    
      
    @OneToMany(()=>SectionEntity,(section)=>section.course,{onDelete :'CASCADE'})
    sections!:SectionEntity[]
    
    @OneToMany(()=>EnrollmentEntity,(enroll)=>enroll.course,{onDelete:'CASCADE'})
    enrolls!:EnrollmentEntity[]

    @OneToMany(()=>QuizEntity,(quiz)=>quiz.course,{onDelete:'CASCADE'})
    quizzes!:QuizEntity[]

    @OneToMany(()=>ReviewEntity,(rev)=>rev.course,{onDelete:'CASCADE'})
    reviews!:ReviewEntity[]
    
    @OneToMany(()=>CertificateEntity,(certificate)=>certificate.course)
    certificates!:CertificateEntity[]

    
}
