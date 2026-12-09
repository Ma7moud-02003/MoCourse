import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { HomeworkSubmissionEntity } from './homework-submission.entity';

/**
 * واجب: an assignment the teacher hangs on one lesson of his course. The student sees it on that
 * lesson, photographs his solution and hands it in; the teacher reads it and writes the correction.
 *
 * `courseId` is copied from the lesson when the homework is created (a lesson knows its unit, the
 * unit knows its course), so "every homework of this course" is one query, not a walk through the
 * units and their lessons.
 */
@Entity({ name: 'homework' })
export class HomeworkEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_homework_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher!: UserEntity;

  @Index('IDX_homework_course')
  @Column({ type: 'int' })
  courseId!: number;

  @ManyToOne(() => CourseEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'courseId' })
  course!: CourseEntity;

  @Index('IDX_homework_lesson')
  @Column({ type: 'int' })
  lessonId!: number;

  // deleting the lesson deletes its homework, and the photos go with it (see HomeworkService.remove)
  @ManyToOne(() => LessonsEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lessonId' })
  lesson!: LessonsEntity;

  @Column({ type: 'varchar', length: 120 })
  title!: string;

  // المطلوب: what the student has to do, in the teacher's own words
  @Column({ type: 'text' })
  instructions!: string;

  // آخر ميعاد للتسليم. Only a date the student sees; a late solution is not refused.
  @Column({ type: 'timestamp', nullable: true })
  dueAt!: Date | null;

  // الدرجة من كام. Empty = the teacher corrects with words only, no marks.
  @Column({ type: 'int', nullable: true })
  maxMark!: number | null;

  @OneToMany(() => HomeworkSubmissionEntity, (submission) => submission.homework)
  submissions!: HomeworkSubmissionEntity[];

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
