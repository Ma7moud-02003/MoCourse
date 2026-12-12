import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';

/**
 * كتاب: a book (a PDF) a teacher puts in the library. Every logged-in student can open it and read it
 * on his phone. Free: there is no price, no purchase and no enrollment behind it.
 *
 * The PDF and the optional cover were uploaded by the browser straight to Cloudinary; the API checked
 * them (folder, size, real PDF / real image) before saving the row. Deleting a book deletes both files.
 */
@Entity({ name: 'books' })
export class BookEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_books_teacher')
  @Column({ type: 'int' })
  teacherId!: number;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'teacherId' })
  teacher!: UserEntity;

  @Column({ type: 'varchar', length: 150 })
  title!: string;

  // a line or two about the book, in the teacher's words
  @Column({ type: 'varchar', length: 1000, nullable: true })
  description!: string | null;

  // empty = the library shows a plain book picture instead
  @Column({ type: 'varchar', nullable: true })
  coverUrl!: string | null;

  @Column({ type: 'varchar', nullable: true })
  coverPublicId!: string | null;

  @Column({ type: 'varchar' })
  pdfUrl!: string;

  // one file belongs to one book: nobody can attach someone else's file and delete it later
  @Index('UQ_books_pdf_public_id', { unique: true })
  @Column({ type: 'varchar', length: 300 })
  pdfPublicId!: string;

  @Column({ type: 'int', default: 0 })
  pdfBytes!: number;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
