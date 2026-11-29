import { CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToOne, PrimaryGeneratedColumn, Index } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';

/**
 * Links an assistant account to ONE teacher.
 * The assistant column is unique: one assistant works for one teacher.
 */
@Entity({ name: 'teacher_assistants' })
export class TeacherAssistantEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_teacher_assistants_teacher')
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher!: UserEntity;

  @OneToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'assistantId' })
  assistant!: UserEntity;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt!: Date;
}
