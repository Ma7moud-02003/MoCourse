import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A complaint or suggestion a teacher sends to the admin. One row per message; the admin's
 * answer lives on the same row. There is no delete: the admin can only mark it resolved.
 */
@Entity({ name: 'feedback_messages' })
export class FeedbackEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_feedback_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  /** 'complaint' or 'suggestion' */
  @Column({ type: 'varchar', length: 12 })
  type!: string;

  /** 'teacher' or 'student': who sent it. The sender's id lives in "teacherId". */
  @Column({ type: 'varchar', length: 10, default: 'teacher' })
  senderRole!: string;

  @Column({ type: 'varchar', length: 150 })
  subject!: string;

  @Column({ type: 'text' })
  body!: string;

  /** 'new' (nobody opened it), 'read' or 'resolved' */
  @Index('IDX_feedback_status')
  @Column({ type: 'varchar', length: 10, default: 'new' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  adminReply!: string | null;

  @Column({ type: 'timestamp', nullable: true })
  repliedAt!: Date | null;

  @Column({ type: 'int', nullable: true })
  repliedById!: number | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;
}
