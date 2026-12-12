import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';

/**
 * A badge a student earned. A row is written the first time the rules say he has it and is never
 * taken back, so a badge stays earned even if a course is reopened later. `courseId` is 0 for a
 * badge that is not about one course (kept 0, not empty, so the unique rule below works).
 */
@Entity()
@Index('UQ_student_badge', ['userId', 'code', 'courseId'], { unique: true })
export class StudentBadgeEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  userId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'varchar', length: 40 })
  code!: string;

  @Column({ type: 'int', default: 0 })
  courseId!: number;

  // when the thing happened (the exam submitted, the course closed), not when we noticed
  @Column({ type: 'timestamptz' })
  earnedAt!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
