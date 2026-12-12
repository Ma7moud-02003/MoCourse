import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One wrong code a student typed. Kept as rows (not a counter on the user) so the hourly limit
 * is exact and needs no reset job: the last hour is simply counted.
 */
@Entity({ name: 'subscription_code_attempts' })
@Index('IDX_subscription_code_attempts_user_time', ['userId', 'attemptedAt'])
export class SubscriptionCodeAttemptEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  userId!: number;

  @Column({ type: 'timestamptz', default: () => CURRENT_TIMESTAMP })
  attemptedAt!: Date;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;
}
