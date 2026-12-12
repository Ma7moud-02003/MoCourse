import { CourseEntity } from "src/course/course.entity";
import { SectionEntity } from "src/section/section.entity";
import { UserEntity } from "src/User/user.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { PaymentMethoeEnum } from "src/utils/enums/paymentMethode.enum";
import { StatusEnum } from "src/utils/enums/purchaseStatus.enum";
import {  Column, Entity, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn, Index } from "typeorm";

@Entity({name:'purchase'})
// one whole-course request per student and course, and one request per student and section
// (partial indexes: a plain unique on (user, course, section) would not stop two whole-course rows, NULLs differ)
@Index('UQ_purchase_whole_course',['user','course'],{unique:true,where:'"sectionId" IS NULL'})
@Index('UQ_purchase_user_section',['user','section'],{unique:true,where:'"sectionId" IS NOT NULL'})
export class PurchaseEntity{
    @PrimaryGeneratedColumn()
    id!:number;

      @UpdateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP,nullable:true})
      enrolledAt!:Date
       
      @Column({type:'enum',enum:StatusEnum,default:StatusEnum.PENDING})
      status!:StatusEnum
       @Column({nullable:true,type:'enum',enum:PaymentMethoeEnum})
       paymentMethod!:string

      @Index('IDX_purchase_transactionId')
      @Column({nullable:true})
      transactionId!:string

      // The moment the transfer was accepted. This is what the monthly platform commission counts:
      // enrolledAt is an @UpdateDateColumn and moves on every later write of the row, so it cannot.
      @Index('IDX_purchase_paidAt')
      @Column({type:'timestamptz',nullable:true})
      paidAt!:Date|null
      @Column()
      amount!:number
      @Column({nullable:true})
      thumbnail!:string;
     @Column({nullable:true})
     publicId!: string;

     // how the student got in: 'manual' (he sent a transfer the teacher accepted), 'code' (he used a
     // subscription code). A code writes no money and no proof: the price is recorded as the earning.
     @Column({type:'varchar',length:20,default:'manual'})
     source!:string;

     // the subscription code that opened this course, when source is 'code'
     @Column({type:'int',nullable:true})
     subscriptionCodeId!:number|null;

     // when the student sent the payment proof (empty until he does)
     @Column({type:'timestamp',nullable:true})
     submittedAt!:Date;

     // sha256 of the receipt image: the same screenshot can never back two requests
     @Index('IDX_purchase_proofHash')
     @Column({nullable:true,length:64})
     proofHash!:string;

     // a mark for the teacher when something is worth a second look (e.g. the price changed after the request)
     @Column({default:false})
     suspicious!:boolean;
     @Column({nullable:true,length:500})
     suspiciousReason!:string;
     // why the teacher (or his assistant) refused the proof: the student is shown this so he can fix it
     // (type spelled out: a `string | null` field is seen as Object by TypeORM and refuses to boot)
     @Column({type:'varchar',length:500,nullable:true})
     rejectionReason!:string|null;
     // who accepted or rejected the transfer (the teacher or his assistant)
     @Column({type:'int',nullable:true})
     reviewedById!:number|null;
      // empty = a whole-course request; set = this request is for one section only.
      // No cascade rule on purpose: a section that has purchase rows cannot be deleted (it protects paid sections).
      @Index('IDX_purchase_section')
      @ManyToOne(()=>SectionEntity,{nullable:true})
      section!:SectionEntity|null

      // the payment row outlives the account: a student who deletes his account leaves the row behind for
      // accounting (5 years), with no link to a person. That is why the relation is nullable and SET NULL.
      @ManyToOne(()=>UserEntity,(user)=>user.enrolls,{nullable:true,onDelete:'SET NULL'})
      user!:UserEntity|null
       @Index('IDX_purchase_course')
       @ManyToOne(()=>CourseEntity,(course)=>course.enrolls)
      course!:CourseEntity


}
