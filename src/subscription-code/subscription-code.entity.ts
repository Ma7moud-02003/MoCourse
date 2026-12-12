import { CourseEntity } from 'src/course/course.entity';
import { SectionEntity } from 'src/section/section.entity';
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

/**
 * One subscription code the teacher made for one student.
 *
 * A code is single use, belongs to one course, can be revoked, and may carry a date after which
 * it stops working. It can also be tied to one student's email, so a code read out on the phone
 * only works for that student.
 *
 * Using a code does not move money: the teacher gave the course away for free. What the code does
 * is record the course price as one of that teacher's earnings, so the platform's monthly
 * percentage counts it like any other accepted subscription.
 */
@Entity({ name: 'subscription_codes' })
export class SubscriptionCodeEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  /** the eight characters the student types; stored in capitals */
  @Index('UQ_subscription_codes_code', { unique: true })
  @Column({ type: 'varchar', length: 16 })
  code!: string;

  @Index('IDX_subscription_codes_course')
  @Column({ type: 'int' })
  courseId!: number;

  @ManyToOne(() => CourseEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'courseId' })
  course?: CourseEntity;

  /**
   * What the code opens: empty = the whole course, set = this one section only.
   * The teacher chooses when he makes the code, and the price of what it opens is what the
   * platform counts as the earning.
   */
  @Index('IDX_subscription_codes_section')
  @Column({ type: 'int', nullable: true })
  sectionId!: number | null;

  @ManyToOne(() => SectionEntity, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sectionId' })
  section?: SectionEntity | null;

  /** who made it, so a course handed to an assistant still shows the right owner */
  @Index('IDX_subscription_codes_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher?: UserEntity;

  /** when set, only this student's email may use the code */
  @Column({ type: 'varchar', length: 190, nullable: true })
  studentEmail!: string | null;

  /** the last moment the code works; null = no date */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  /** the teacher cancelled it before anyone used it */
  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ type: 'int', nullable: true })
  usedById!: number | null;

  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'usedById' })
  usedBy?: UserEntity | null;

  /** the PAID row the code wrote, which is what the monthly commission counts */
  @Column({ type: 'int', nullable: true })
  purchaseId!: number | null;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;
}
