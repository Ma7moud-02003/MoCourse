import { CourseEntity } from "src/course/course.entity";
import { UserEntity } from "src/User/user.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { PaymentMethoeEnum } from "src/utils/enums/paymentMethode.enum";
import { StatusEnum } from "src/utils/enums/purchaseStatus.enum";
import {  Column, Entity, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn, Index } from "typeorm";

@Entity({name:'purchase'})
@Unique('UQ_purchase_user_course',['user','course'])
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
      @Column()
      amount!:number
      @Column({nullable:true})
      thumbnail!:string;
     @Column({nullable:true})
     publicId!: string;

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
     // who accepted or rejected the transfer (the teacher or his assistant)
     @Column({type:'int',nullable:true})
     reviewedById!:number|null;
      @ManyToOne(()=>UserEntity,(user)=>user.enrolls)
      user!:UserEntity
       @Index('IDX_purchase_course')
       @ManyToOne(()=>CourseEntity,(course)=>course.enrolls)
      course!:CourseEntity


}
