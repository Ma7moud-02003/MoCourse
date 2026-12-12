
import { CourseEntity } from "src/course/course.entity";
import { LessonsEntity } from "src/lesson/lessons.entity";
import { QuizEntity } from "src/quiz/quiz.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { Column, CreateDateColumn, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn, Index } from "typeorm";

@Entity({name:'sections'})
export class SectionEntity{
    @PrimaryGeneratedColumn()
    id!:number;

    @Column({length:100})
    title!:string;

 
  @Column()
  order!:number;

  // price of buying this section on its own; empty = not sold separately (whole-course buyers only)
  @Column({type:'int',nullable:true})
  price!:number|null;

  @Column({type:'int',nullable:true})
  discountPrice!:number|null;

  // The teacher deleted this unit. It is hidden from students and from the course page, but the row and
  // its lessons stay, so he can see it in the deleted list and restore it. null = a normal unit.
  @Column({type:'timestamp',nullable:true})
  deletedAt!:Date|null;

 

  
    @CreateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP})
    createdAt!:Date


    @UpdateDateColumn({type:'timestamp',default:()=>CURRENT_TIMESTAMP,onUpdate:CURRENT_TIMESTAMP})
    updatedAt!:Date
    
    @Index('IDX_sections_course')
    @ManyToOne(()=>CourseEntity,(course)=>course.sections)
    course!:CourseEntity
   
    
    @OneToMany(()=>LessonsEntity,(lesson)=>lesson.section,{onDelete:'CASCADE'})
    lessons!:LessonsEntity[]

    
    @OneToMany(()=>QuizEntity,(quiz)=>quiz.section,{onDelete:'CASCADE'})
   quizzes!:QuizEntity[]


}
