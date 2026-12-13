import { Exclude } from "class-transformer";
import { CertificateEntity } from "src/certificate/certificate.entity";
import { CourseEntity } from "src/course/course.entity";
import { EnrollmentEntity } from "src/enrollment/enrollment.entity";
import { PaymentInfoEntity } from "src/instructor-payment-info/paymentInfo.entity";
import { NotificationEntity } from "src/notifications/notification.entity";
import { ProgressEntity } from "src/progress/progress.entity";
import { QuizAttemptEntity } from "src/quiz-attempt/quiz-attemp.entity";
import { ReviewEntity } from "src/review/review.enity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { UserRoles } from "src/utils/enums/userRole.enum";
import { Column, CreateDateColumn, Entity, Index, OneToMany, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
 @Entity({name:'users'})
export class UserEntity{
    @PrimaryGeneratedColumn()
    id!:number;

    @Column({length:100})
    fullName!:string;

    // optional since the phone became the login: a student may sign up without an email,
    // and it is then used only to reset a forgotten password
    @Column({type:'varchar',length:100,nullable:true,unique:true})
    email!:string|null;

    @Exclude()
    @Column({length:150})
    password!:string;

    @Column({type:'enum',enum:UserRoles,default:UserRoles.STUDENT})
    role!:UserRoles;

    @Column({nullable:true})
    avatar!:string;

   @Column({default: false})
    isVerified!: boolean

    // public teacher page (see teacher-page): link name, short bio, city and what he teaches
    @Index('UQ_users_slug',{unique:true})
    @Column({type:'varchar',length:40,nullable:true})
    slug!:string|null;

    @Column({type:'varchar',length:600,nullable:true})
    bio!:string|null;

    @Column({type:'varchar',length:60,nullable:true})
    city!:string|null;

    @Column({type:'varchar',length:60,nullable:true})
    subject!:string|null;

    // Teacher page extras (src/teacher-page): the WhatsApp number a visitor can tap, an intro video
    // link, and the free lesson a visitor watches before joining. `verified` is granted by an admin only.
    @Column({type:'varchar',length:20,nullable:true})
    whatsapp!:string|null;

    @Column({type:'varchar',length:300,nullable:true})
    introVideoUrl!:string|null;

    @Column({type:'int',nullable:true})
    trialLessonId!:number|null;

    @Column({default:false})
    verified!:boolean;

    // The student's own phone is the login since the phone sign-up, so it is unique (see UQ_users_phone
    // in the migration). The guardian's number is required for a student and is contact only.
    @Index('UQ_users_phone',{unique:true})
    @Column({type:'varchar',length:20,nullable:true})
    phone!:string|null;

    @Column({type:'varchar',length:20,nullable:true})
    guardianWhatsapp!:string|null;

    // an admin stopped this account: it cannot log in
    @Column({default: false})
    suspended!: boolean

    // email confirmation: sha256 of the 6-digit code (never the code itself), its expiry, wrong tries and last send time
    @Exclude()
    @Column({type:'varchar',length:64,nullable:true})
    emailCodeHash!:string|null;

    @Exclude()
    @Column({type:'timestamp',nullable:true})
    emailCodeExpiresAt!:Date|null;

    @Exclude()
    @Column({type:'int',default:0})
    emailCodeAttempts!:number;

    @Exclude()
    @Column({type:'timestamp',nullable:true})
    emailCodeSentAt!:Date|null;

    // forgot password: sha256 of the one-time link token (never the token itself), its expiry and last send time
    @Exclude()
    @Column({type:'varchar',length:64,nullable:true})
    passwordResetHash!:string|null;

    @Exclude()
    @Column({type:'timestamp',nullable:true})
    passwordResetExpiresAt!:Date|null;

    @Exclude()
    @Column({type:'timestamp',nullable:true})
    passwordResetSentAt!:Date|null;

  
    @CreateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP})
    createdAt!:Date


    @UpdateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP,onUpdate:CURRENT_TIMESTAMP})
    updatedAt!:Date


    @OneToMany(()=>CourseEntity,(course)=>course.Instractor)
    courses!:CourseEntity[]

    @OneToMany(()=>ProgressEntity,(progress)=>progress.user)
    progress!:ProgressEntity[]
   
   @OneToMany(()=>EnrollmentEntity,(enroll)=>enroll.user)
   enrolls!:EnrollmentEntity[];
   
    @OneToOne(()=>PaymentInfoEntity,(payment)=>payment.instractor)
     paymentInfo!:PaymentInfoEntity

    @OneToMany(()=>QuizAttemptEntity,(quizettemp)=>quizettemp.user)
     quizAttempts!:QuizAttemptEntity[]
     
    @OneToMany(()=>ReviewEntity,(rev)=>rev.user)
    reviews!:ReviewEntity

     
    @OneToMany(()=>CertificateEntity,(certificate)=>certificate.student)
    certificates!:CertificateEntity[]
    
    @OneToMany(()=>NotificationEntity,(notifi)=>notifi.user)
    notifications!:NotificationEntity[]

}
