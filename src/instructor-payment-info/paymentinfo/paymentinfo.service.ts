import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PaymentInfoEntity } from '../paymentInfo.entity';
import { Repository } from 'typeorm';
import { PaymentInfoDto } from './dtos/paymentInfo.dto';
import { CourseEntity } from 'src/course/course.entity';
import { PayloadType } from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';


// An empty field means "I do not use this one": store null, never an empty string
const clean = (value?: string | null): any => {
    const text = typeof value === 'string' ? value.trim() : '';
    return text === '' ? null : text;
};

@Injectable()
export class PaymentinfoService {
    constructor(
        @InjectRepository(PaymentInfoEntity)
                private paymentInfoRepo:Repository<PaymentInfoEntity>,
        @InjectRepository(CourseEntity)
                private courseRepo:Repository<CourseEntity>
            ){}

        async addPaymentInfo(dto:PaymentInfoDto,instractorId:number){
        const already=await this.paymentInfoRepo.findOne({where:{instractor:{id:instractorId}}});
        if(already) throw new ConflictException('Payment information already exists, update it instead');
        const paymentInfo=this.paymentInfoRepo.create({
        instapay:clean(dto.instapay),
        vodafonCach:clean(dto.vodafoneCash),
        orangeCash:clean(dto.orangeCash),
        bankAccount:clean(dto.bankAccount),
        ownerName:clean(dto.ownerName),
        instractor:{id:instractorId}
    })

    try{
    await this.paymentInfoRepo.save(paymentInfo);
    }catch(e:any){
      // two adds at the same moment: the database unique rule lets one win, the other gets the same 409
      if((e?.code??e?.driverError?.code)==='23505') throw new ConflictException('Payment information already exists, update it instead');
      throw e;
    }
    return {
        message:'Payment Information added successfully'
    }
        }

          async updatedPaymentInfo(dto:PaymentInfoDto,instractorId:number){
          const payment=await this.paymentInfoRepo.findOne({where:{
            instractor:{id:instractorId}
          }})
          if(!payment) throw new BadRequestException()
          // a field he sent replaces what is stored (an emptied field clears it); one he left out keeps it
          if(dto.instapay!==undefined) payment.instapay=clean(dto.instapay) as any;
          if(dto.vodafoneCash!==undefined) payment.vodafonCach=clean(dto.vodafoneCash) as any;
          if(dto.orangeCash!==undefined) payment.orangeCash=clean(dto.orangeCash) as any;
          if(dto.bankAccount!==undefined) payment.bankAccount=clean(dto.bankAccount) as any;
          if(dto.ownerName!==undefined) payment.ownerName=clean(dto.ownerName) as any;
          await this.paymentInfoRepo.save(payment);
          return {
            message:'Updated Successfully'
          }}

        // null when the instructor has not added any payment info
        async findInsPaymentInfo(instractorId:number){
            return await this.paymentInfoRepo.findOne({where:{instractor:{id:instractorId}}});
          }

        async  getInsPatmentInfo(instractorId:number){
            const payment=await this.paymentInfoRepo.findOne({where:{
                instractor:{id:instractorId}
            }})
            if(!payment) throw new NotFoundException('That Info not Found');
            return payment;
          }

        // the owner (the instructor) or an admin; everyone else is refused
        async getInsPatmentInfoForViewer(instractorId:number,viewer:PayloadType){
            if(viewer.role!==UserRoles.ADMIN && viewer.id!==instractorId){
              throw new ForbiddenException('You are not allowed to see this payment information');
            }
            return this.getInsPatmentInfo(instractorId);
          }

        // For a student who is about to pay. Works only for a published course and returns only the payment
        // details of that course's instructor (no ids, nothing else about the instructor).
        async getPaymentInfoForCourse(courseId:number){
            const course=await this.courseRepo.findOne({
              where:{id:courseId,isPublished:true},
              relations:{Instractor:true},
              select:{id:true,Instractor:{id:true}}
            });
            if(!course) throw new NotFoundException('Course not found');
            const payment=await this.findInsPaymentInfo(course.Instractor.id);
            if(!payment) throw new NotFoundException('The instructor has not added payment information yet');
            return {
              instapay:payment.instapay,
              vodafonCach:payment.vodafonCach,
              orangeCash:payment.orangeCash,
              bankAccount:payment.bankAccount,
              ownerName:payment.ownerName,
            };
          }

           async  getAllPaymentInfo(){
            const payments=await this.paymentInfoRepo.find()
            return payments;
          }

}
