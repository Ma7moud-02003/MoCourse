import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { CURRENT_TIMESTAMP } from 'src/utils/constants';
import { UserEntity } from 'src/User/user.entity';
import { BookEntity } from './book.entity';
import { PaymentMethoeEnum } from 'src/utils/enums/paymentMethode.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';

/**
 * طلب شراء كتاب: one student's request to buy one paid book.
 *
 * The steps are the course ones: the student asks, transfers the money to the teacher's number, sends a
 * screenshot, and the teacher accepts it. `paidAt` is the instant the money was accepted, which is the month
 * the platform commission counts the sale in.
 *
 * A separate table, not a row in `purchase`: everything that reads `purchase` joins it to a course, and a book
 * row there would either break those joins or be counted as a course sale.
 */
@Entity({ name: 'book_purchase' })
// one request per student and book
@Index('UQ_book_purchase_book_user', ['book', 'user'], { unique: true })
export class BookPurchaseEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('IDX_book_purchase_book')
  @ManyToOne(() => BookEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bookId' })
  book!: BookEntity;

  // the row outlives the account: a deleted student keeps his payment row for accounting, with no link to a person
  @Index('IDX_book_purchase_user')
  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity | null;

  // the two enum columns reuse the types the course transfers already use (enumName): a type of its own
  // name (`book_purchase_status_enum`) does not exist in the database, so a query that filters on the
  // status has to name the real type
  @Index('IDX_book_purchase_status')
  @Column({ type: 'enum', enum: StatusEnum, enumName: 'purchase_status_enum', default: StatusEnum.PENDING })
  status!: StatusEnum;

  @Column({ type: 'enum', enum: PaymentMethoeEnum, enumName: 'purchase_paymentmethod_enum', nullable: true })
  paymentMethod!: PaymentMethoeEnum | null;

  @Index('IDX_book_purchase_transactionId')
  @Column({ type: 'varchar', nullable: true })
  transactionId!: string | null;

  // what the book cost when the student asked (the teacher may change the price later)
  @Column({ type: 'int' })
  amount!: number;

  // the transfer screenshot: its address and its Cloudinary public id
  @Column({ type: 'varchar', nullable: true })
  thumbnail!: string | null;

  @Column({ type: 'varchar', nullable: true })
  publicId!: string | null;

  // sha256 of the screenshot: the same picture can never back two requests
  @Index('IDX_book_purchase_proofHash')
  @Column({ type: 'varchar', length: 64, nullable: true })
  proofHash!: string | null;

  // when the student sent the payment proof (empty until he does)
  @Column({ type: 'timestamp', nullable: true })
  submittedAt!: Date | null;

  // a mark for the teacher when something is worth a second look (e.g. the price changed after the request)
  @Column({ type: 'boolean', default: false })
  suspicious!: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  suspiciousReason!: string | null;

  // why the teacher refused the proof: the student is shown this so he can fix it
  @Column({ type: 'varchar', length: 500, nullable: true })
  rejectionReason!: string | null;

  // who accepted or refused the transfer
  @Column({ type: 'int', nullable: true })
  reviewedById!: number | null;

  // the moment the money was accepted: the month this sale belongs to for the platform commission
  @Index('IDX_book_purchase_paidAt')
  @Column({ type: 'timestamptz', nullable: true })
  paidAt!: Date | null;

  @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP, onUpdate: CURRENT_TIMESTAMP })
  updatedAt!: Date;
}
