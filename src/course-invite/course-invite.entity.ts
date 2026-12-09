import { CourseEntity } from 'src/course/course.entity';
import { UserEntity } from 'src/User/user.entity';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Where a free enrolment stands. */
export const INVITE_PENDING = 'pending';
export const INVITE_ACCEPTED = 'accepted';
export const INVITE_REVOKED = 'revoked';

/**
 * A teacher adds a student to one of his courses by email, for free.
 *
 * When the email already has an account the student is enrolled at once. When it has none, the
 * invite waits: the person gets an email with a link, and the moment that email has a confirmed
 * account the course opens for it without the teacher doing anything again.
 */
@Entity({ name: 'course_invites' })
@Index('IDX_course_invites_email', ['email'])
export class CourseInviteEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_course_invites_course')
  @Column({ type: 'int' })
  courseId!: number;

  @ManyToOne(() => CourseEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'courseId' })
  course?: CourseEntity;

  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher?: UserEntity;

  /** always stored in small letters, so the same address in any case is the same student */
  @Column({ type: 'varchar', length: 190 })
  email!: string;

  /** the account that took the invite, once it exists */
  @Column({ type: 'int', nullable: true })
  userId!: number | null;

  @Column({ type: 'varchar', length: 20, default: INVITE_PENDING })
  status!: string;

  /** the random part of the sign-up link that was emailed */
  @Index('UQ_course_invites_token', { unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true })
  token!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  acceptedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;
}
