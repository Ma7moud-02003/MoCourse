import { BadRequestException, forwardRef, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SectionEntity } from './section.entity';
import { IsNull, Not, Repository } from 'typeorm';
import { SectionDto } from './dtos/section.dto';
import { CourseService } from 'src/course/course.service';
import { UpdateSectionDto } from './dtos/update.dto';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { normalizeSectionPrices } from './section-price';
import { EnrollmentService } from 'src/enrollment/enrollment.service';
import { CommissionService } from 'src/commission/commission.service';

@Injectable()
export class SectionService {
  constructor(
      @InjectRepository(SectionEntity)
    private sectinRepo: Repository<SectionEntity>,
    private courseService:CourseService,
     @Inject(forwardRef(() => EnrollmentService))
           private readonly enrollService: EnrollmentService,
     private readonly commission: CommissionService
  ){}

/**
 * Add new section
 * @param dto of section
 * @returns successfull added section message 
 */
  public async  addSection(dto:SectionDto,InsId:number){
   if (!dto.title || dto.order == null || dto.courseId == null) {
    throw new BadRequestException('Required Value Not Found');
}
    const course=await this.courseService.getSingleCourse(dto.courseId);
    if(!course) throw new NotFoundException('Course Is Not Found')
    if(course.Instractor.id!==InsId) throw new UnauthorizedException('You are not allowed to access this course')
    // platform commission: an unpaid month past its due date blocks new sections too (new content)
    await this.commission.assertCanAddContent(InsId);
    const section=this.sectinRepo.create({
      title:dto.title,
      order:dto.order,
      ...normalizeSectionPrices(dto.price,dto.discountPrice),
      course:{id:dto.courseId}
    })
  const saved = await this.sectinRepo.save(section);
  // a new section on a course the teacher had ended: the course goes back to open
  await this.enrollService.reopenOnContentChange(dto.courseId);
  return saved;
    
  }

// get all sections 
async getCourseSections(courseId:number,userId:number,pageNumber?:number,role?:UserRoles){
  if(!courseId) throw new BadRequestException();
  // a draft course's sections are visible only to its owner, an admin, or an already enrolled student
  if(!(await this.courseService.canViewCourse(courseId,userId,role))) throw new NotFoundException('Course not found');
  const parsed=Number(pageNumber);
const pageNum=Number.isInteger(parsed)&&parsed>0?parsed:0;
  const sectionsPerPage=10;
const sections= await this.sectinRepo.find({
  where:{course:{id:courseId},deletedAt:IsNull()}
  ,order:{order:'ASC',id:'ASC'}
  ,skip:sectionsPerPage*Math.max(pageNum-1,0),
    take:sectionsPerPage
});
let isEnrolled:boolean=false;
let canAccess:boolean=false;
let accessible:number[]|'ALL'=[];
if(userId){
  canAccess=await this.courseService.verifyingInstractorOwnTheCourse(userId,courseId);
  if(!canAccess){
  isEnrolled=await this.enrollService.verifyStudentEnrollment(userId,courseId);
  if(isEnrolled) accessible=await this.enrollService.getAccessibleSectionIds(userId,courseId);
  }
}
// per section: does this user own it (whole course, own section) and can it be bought alone
const data=sections.map(sec=>({
  ...sec,
  hasAccess:canAccess||accessible==='ALL'||(Array.isArray(accessible)&&accessible.includes(sec.id)),
  sellable:sec.price!=null,
}));
return {data,
  pageNum,sectionsPerPage,isEnrolled,canAccess,
  wholeCourseAccess:accessible==='ALL'
};
  }

 /**
  * Delete a unit. Nothing is removed: the unit gets a deletedAt time, so it and all its lessons (and their
  * videos and files) disappear for students and from the course page but stay recoverable. The teacher sees
  * them in the deleted list and can restore the unit with one call. A unit somebody paid for is not deleted.
  */
 public async deleteSection(sectionId: number, insId: number) {
  if (!sectionId) {
    throw new BadRequestException('Required Value Unprovided');
  }
  const section = await this.verifySectionBelongsToInstractor(sectionId, insId);
  if (section.deletedAt) return { message: 'Section already deleted', deleted: true };
  return await this.sectinRepo.manager.transaction(async (manager) => {
    // a section somebody paid for (or asked to pay for) is never deleted: hide its lessons or edit it instead
    const paid:{n:string}[]=await manager.query(`SELECT (SELECT count(*) FROM purchase WHERE "sectionId" = $1) + (SELECT count(*) FROM section_access WHERE "sectionId" = $1) AS n`,[sectionId]);
    if(Number(paid[0]?.n)>0) throw new BadRequestException('Students already paid for this section, so it cannot be deleted');
    await manager.update(SectionEntity, { id: sectionId }, { deletedAt: new Date() });
    const lessons:{n:string}[]=await manager.query(`SELECT count(*) AS n FROM lessons WHERE "sectionId" = $1`,[sectionId]);
    return { message: 'Section deleted, it can be restored', deleted: true, lessonsKept: Number(lessons[0]?.n ?? 0) };
  });
}

/** The teacher's deleted units of one course, each with the lessons it still holds. */
public async getDeletedSections(courseId:number,insId:number){
  if(!courseId) throw new BadRequestException();
  const own=await this.courseService.verifyingInstractorOwnTheCourse(insId,courseId);
  if(!own) throw new UnauthorizedException('You are not allowed to access this course');
  const sections=await this.sectinRepo.find({
    where:{course:{id:courseId},deletedAt:Not(IsNull())},
    relations:{lessons:true},
    order:{deletedAt:'DESC',id:'DESC'}
  });
  return sections.map(sec=>({
    id:sec.id,title:sec.title,order:sec.order,deletedAt:sec.deletedAt,
    lessons:(sec.lessons??[]).sort((a,b)=>a.order-b.order).map(l=>({id:l.id,title:l.title,type:l.type,duration:l.duration})),
  }));
}

/** Bring a deleted unit back, with all its lessons. */
public async restoreSection(sectionId:number,insId:number){
  if(!sectionId) throw new BadRequestException('Required Value Unprovided');
  const section=await this.verifySectionBelongsToInstractor(sectionId,insId);
  if(!section.deletedAt) throw new BadRequestException('This section is not deleted');
  await this.sectinRepo.update({id:sectionId},{deletedAt:null});
  // a restored unit brings lessons back into a course the teacher may have ended
  await this.enrollService.reopenOnContentChange(section.course.id);
  return {message:'Section restored'};
}

public async updateSection(dto:UpdateSectionDto,sectionId:number,insId:number){
if(!sectionId) throw new BadRequestException('Required Value Unprovided');
const section=await this.verifySectionBelongsToInstractor(sectionId,insId);
section.title=dto.title??section.title;
section.order=dto.order??section.order;
if(dto.price!==undefined||dto.discountPrice!==undefined){
  const p=dto.price!==undefined?dto.price:section.price;
  const d=dto.price!==undefined&&dto.discountPrice===undefined?null:(dto.discountPrice!==undefined?dto.discountPrice:section.discountPrice);
  const n=normalizeSectionPrices(p,d);
  section.price=n.price; section.discountPrice=n.discountPrice;
}
 await this.sectinRepo.save(section);
 return {
  message:'Updated Successfully'
 }

  }

 public async getSection(sectionId: number) {
  if (!sectionId) {
    throw new BadRequestException('No Provided Value');
  }

  return await this.sectinRepo.findOne({
    where: {
      id: sectionId,
    },
    relations: {
      course: {
        Instractor: true,
      },
    },
  });
}
  async verifySectionBelongsToInstractor(sectionId:number,insId:number){
    const section=await this.getSection(sectionId);
    if(!section) throw new NotFoundException('Section Is not Provided');
    if(section.course.Instractor.id!=insId) throw new UnauthorizedException('You are not allowed to access this section');
    return section;
  }
  public async getCourseBySectionId(sectioId:number){
    const section=await this.sectinRepo.findOne({
      where:{id:sectioId},relations:{course:{Instractor:true}}
    })
    return section?.course;
  }

}
