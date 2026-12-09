import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';
import { HomeworkEntity } from './homework.entity';

/** One photo of a solution, as it sits in Cloudinary. */
export interface HomeworkPhoto {
  url: string;
  publicId: string;
}

/**
 * What one student handed in for one homework: the photos of his solution (up to four), an optional
 * word from him, and the teacher's correction once he wrote it.
 *
 * One row per student per homework (the unique rule below): handing in again replaces the photos
 * until the teacher corrects it, and is refused after that.
 */
@Entity({ name: 'homework_submission' })
@Unique('UQ_homework_submission_homework_student', ['homeworkId', 'studentId'])
export class HomeworkSubmissionEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_homework_submission_homework')
  @Column({ type: 'int' })
  homeworkId!: number;

  @ManyToOne(() => HomeworkEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'homeworkId' })
  homework!: HomeworkEntity;

  @Index('IDX_homework_submission_student')
  @Column({ type: 'int' })
  studentId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'studentId' })
  student!: UserEntity;

  // the photos of his solution, checked at Cloudinary before they are saved here
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  images!: HomeworkPhoto[];

  // كلمة من الطالب مع الحل (اختياري)
  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @Column({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  submittedAt!: Date;

  // اتصحح: when the teacher read it and wrote the correction. Empty = waiting for him.
  @Column({ type: 'timestamp', nullable: true })
  reviewedAt!: Date | null;

  @Column({ type: 'int', nullable: true })
  mark!: number | null;

  // تصحيح المدرس: what was right, what was wrong, what to redo
  @Column({ type: 'text', nullable: true })
  feedback!: string | null;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
