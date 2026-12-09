import { UserEntity } from 'src/User/user.entity';
import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import { COMMISSION_RATE_PERCENT } from './commission.config';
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

/**
 * What one teacher owes the platform for one month.
 * One row per teacher and month: the monthly calculation recalculates an unpaid row and never touches a settled one.
 */
@Entity({ name: 'commission_invoices' })
@Unique('UQ_commission_invoice_teacher_period', ['teacherId', 'period'])
export class CommissionInvoiceEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_commission_invoices_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher?: UserEntity;

  /** 'YYYY-MM' in the platform timezone (Africa/Cairo) */
  @Index('IDX_commission_invoices_period')
  @Column({ length: 7 })
  period!: string;

  /** the teacher's accepted subscriptions in that month, before the platform's cut */
  @Column({ type: 'int', default: 0 })
  earnings!: number;

  /** what he owes for that month, in whole pounds */
  @Column({ type: 'int', default: 0 })
  amount!: number;

  @Column({ type: 'int', default: COMMISSION_RATE_PERCENT })
  ratePercent!: number;

  // varchar, so adding a state later is not a database enum migration
  @Column({ type: 'varchar', length: 20, default: CommissionInvoiceStatus.PENDING })
  status!: CommissionInvoiceStatus;

  /** when the invoice becomes overdue and adding courses and lessons is blocked */
  @Column({ type: 'timestamptz', nullable: true })
  dueAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt!: Date | null;

  /** when the "due in a few days" reminder went out; null = never, and a new month never inherits it */
  @Column({ type: 'timestamptz', nullable: true })
  remindedAt!: Date | null;

  /** the admin who confirmed the transfer */
  @Column({ type: 'int', nullable: true })
  markedPaidById!: number | null;

  /** the teacher said he paid: when, and the transfer reference he typed */
  @Column({ type: 'timestamptz', nullable: true })
  submittedAt!: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  teacherNote!: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  adminNote!: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt!: Date;
}
