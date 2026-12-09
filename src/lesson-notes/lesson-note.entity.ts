import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { UserEntity } from 'src/User/user.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';

/** A note a student wrote on a lesson. Private: only the student who wrote it can read it. */
@Entity({ name: 'lesson_notes' })
@Index('IDX_lesson_notes_user_lesson', ['userId', 'lessonId'])
export class LessonNoteEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  userId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'int' })
  lessonId!: number;

  @ManyToOne(() => LessonsEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lessonId' })
  lesson!: LessonsEntity;

  @Column({ type: 'text' })
  body!: string;

  // the second of the video the note is about; empty for a note on a pdf or a written lesson
  @Column({ type: 'int', nullable: true })
  second!: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
