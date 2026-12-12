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
 * One phone or browser that agreed to receive push notifications for one user.
 *
 * The row is what the browser's push service gave us: an endpoint (the address we send to) and the
 * two keys that encrypt the payload, so only that browser can read it. One user can have several
 * rows (his phone and his laptop); the endpoint is the identity, so the same browser that signs in
 * with another account takes the row over instead of getting a second copy.
 */
@Entity({ name: 'push_subscriptions' })
export class PushSubscriptionEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_push_subscriptions_user')
  @Column({ type: 'int' })
  userId!: number;

  @ManyToOne(() => UserEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user?: UserEntity;

  /** the push service URL of that browser; unique, because it identifies the device */
  @Index('UQ_push_subscriptions_endpoint', { unique: true })
  @Column({ type: 'text' })
  endpoint!: string;

  /** the browser's public key: the payload is encrypted with it and the browser decrypts it */
  @Column({ type: 'varchar', length: 255 })
  p256dh!: string;

  /** the shared secret of the same encryption */
  @Column({ type: 'varchar', length: 64 })
  auth!: string;

  /** what the browser said about itself, so a user could be shown his own devices later */
  @Column({ type: 'varchar', length: 255, nullable: true })
  userAgent!: string | null;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  /** the last time a notification was accepted for this device; null = never */
  @Column({ type: 'timestamptz', nullable: true })
  lastSentAt!: Date | null;
}
