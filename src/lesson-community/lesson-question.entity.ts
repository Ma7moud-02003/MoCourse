import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';

/**
 * One message of a lesson's community: a student asks a question under the lesson, and he, a
 * classmate or the teacher answers it. An answer has `parentId` set to its question; a question
 * has it empty. Answers are one level deep, so a thread never grows into a tree.
 */
@Entity({ name: 'lesson_questions' })
@Index('IDX_lesson_questions_lesson', ['lessonId', 'createdAt'])
@Index('IDX_lesson_questions_parent', ['parentId'])
export class LessonQuestionEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  lessonId!: number;

  @ManyToOne(() => LessonsEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lessonId' })
  lesson!: LessonsEntity;

  // kept on the row so the course can be filtered without joining lessons every time
  @Column({ type: 'int' })
  courseId!: number;

  @Column({ type: 'int' })
  userId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  // empty for a question, the question's id for an answer
  @Column({ type: 'int', nullable: true })
  parentId!: number | null;

  @Column({ type: 'text' })
  body!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
