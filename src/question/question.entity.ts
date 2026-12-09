import { Column, CreateDateColumn, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn, Index } from "typeorm";
import { QuestionType } from "../utils/enums/questionTyoe.enum";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { QuizEntity } from "../quiz/quiz.entity";
import { ChoiceEntity } from "../choice/choise.entity";
import { StudentAnswerEntity } from "../student-answer/student_answer.entity";

@Entity()
export class QuestionEntity {

    @PrimaryGeneratedColumn()
    id!: number;

    @Column({
        type: 'enum',
        enum: QuestionType,
        default: QuestionType.MCQ
    })
    type!: QuestionType;

    @Column('text')
    question!: string;

    @Column({
        default: 1
    })
    mark!: number;

    // an optional picture shown above the question text (Cloudinary URL + public id for cleanup)
    @Column({ type: 'text', nullable: true })
    imageUrl!: string | null;

    @Column({ type: 'varchar', length: 255, nullable: true })
    imagePublicId!: string | null;

    @Column({
        default: 1
    })
    order!: number;

    // the bank question this copy came from (empty for a question typed straight into the exam
    // before the bank existed); the exam keeps its own copy, so the bank can change freely
    @Column({ type: 'int', nullable: true })
    bankQuestionId!: number | null;

    @CreateDateColumn({type:"timestamp",default:()=>CURRENT_TIMESTAMP})
    createdAt!: Date;

    @UpdateDateColumn
    ({type:"timestamp",default:()=>CURRENT_TIMESTAMP,onUpdate:CURRENT_TIMESTAMP})
    updatedAt!: Date;

    @Index('IDX_question_quiz')
    @ManyToOne(() => QuizEntity,quiz => quiz.questions,{onDelete: 'CASCADE'})
    quiz!: QuizEntity;

    @OneToMany(() => ChoiceEntity,choice => choice.question,{cascade: true})
     choices!: ChoiceEntity[];

   @OneToMany(() => StudentAnswerEntity,answer => answer.question)
   answers!: StudentAnswerEntity[];

}
