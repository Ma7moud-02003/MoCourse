import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';

/**
 * كتاب: a book (a PDF) a teacher puts in the library.
 *
 * A book belongs to ONE course the teacher picks: only the students who have a purchase in that course see it
 * (a purchase of one section counts too, because it writes an enrollment row as well). A student the teacher
 * suspended is out. A book with no course is one added before this rule: it stays visible to every logged-in
 * student until its teacher picks a course for it.
 *
 * `price` empty (or zero) means free: anyone in the audience opens it. A price is paid once per student, the
 * same manual way a course is bought (transfer + screenshot + the teacher's approval, see book_purchase).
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

  // the course this book belongs to: its students are the book's audience (empty only on books added before this rule)
  @Index('IDX_books_course')
  @Column({ type: 'int', nullable: true })
  courseId!: number | null;

  @ManyToOne(() => CourseEntity, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'courseId' })
  course!: CourseEntity | null;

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

  // the price of the book in whole pounds. Empty (or 0) = free, no purchase needed
  @Column({ type: 'int', nullable: true })
  price!: number | null;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
