import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { BankQuestionEntity } from './bank-question.entity';

/** One answer choice of a bank question. Copied into the exam together with its question. */
@Entity()
export class BankChoiceEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('text')
  text!: string;

  @Column({ default: false })
  isCorrect!: boolean;

  @Column({ default: 1 })
  order!: number;

  @Index('IDX_bank_choices_question')
  @Column({ type: 'int' })
  questionId!: number;

  @ManyToOne(() => BankQuestionEntity, (question) => question.choices, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'questionId' })
  question!: BankQuestionEntity;
}
