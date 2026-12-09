import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';
import { SectionEntity } from 'src/section/section.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { QuestionType } from 'src/utils/enums/questionTyoe.enum';
import { QuestionDifficulty } from 'src/utils/enums/difficulty.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';
import { BankChoiceEntity } from './bank-choice.entity';

/**
 * One question in the teacher's own bank: written once, used in as many exams as he likes.
 *
 * A question used in an exam is copied into the exam, so editing or deleting it here never changes
 * an exam a student already sat. `originQuizId` / `originQuestionId` remember which exam it was
 * written in, when it was written inside one.
 */
@Entity()
export class BankQuestionEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_bank_questions_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher!: UserEntity;

  // the school grade the question belongs to (الصف), and how hard it is
  @Index('IDX_bank_questions_grade')
  @Column({ type: 'varchar', length: 20, nullable: true })
  grade!: CourseLevel | null;

  // where it was written: a course, a section and a lesson of that course (all optional, but a
  // lesson fills in its course and section by itself)
  @Column({ type: 'int', nullable: true })
  courseId!: number | null;

  @ManyToOne(() => CourseEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'courseId' })
  course!: CourseEntity | null;

  @Column({ type: 'int', nullable: true })
  sectionId!: number | null;

  @ManyToOne(() => SectionEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'sectionId' })
  section!: SectionEntity | null;

  @Index('IDX_bank_questions_lesson')
  @Column({ type: 'int', nullable: true })
  lessonId!: number | null;

  @ManyToOne(() => LessonsEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'lessonId' })
  lesson!: LessonsEntity | null;

  @Column({ type: 'varchar', length: 20, default: QuestionType.MCQ })
  type!: QuestionType;

  @Index('IDX_bank_questions_difficulty')
  @Column({ type: 'varchar', length: 20, default: QuestionDifficulty.MEDIUM })
  difficulty!: QuestionDifficulty;

  @Column('text')
  question!: string;

  @Column({ default: 1 })
  mark!: number;

  @Column({ type: 'text', nullable: true })
  imageUrl!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  imagePublicId!: string | null;

  // the exam it was written in, when it was written inside one
  @Column({ type: 'int', nullable: true })
  originQuizId!: number | null;

  @Column({ type: 'int', nullable: true })
  originQuestionId!: number | null;

  @OneToMany(() => BankChoiceEntity, (choice) => choice.question, { cascade: true })
  choices!: BankChoiceEntity[];

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
