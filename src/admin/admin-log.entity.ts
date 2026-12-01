import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One row for every action an admin takes (who, what, on what, when). */
@Entity({ name: 'admin_logs' })
export class AdminLogEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  adminId!: number;

  @Column({ length: 60 })
  action!: string;

  @Column({ length: 30 })
  targetType!: string;

  @Column({ type: 'int', nullable: true })
  targetId!: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  details!: string | null;

  @Index('IDX_admin_logs_createdAt')
  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;
}
