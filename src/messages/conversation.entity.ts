import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from "typeorm";

/**
 * One conversation per student and teacher pair. Text only: the messages themselves live in
 * "messages". The pair is unique, so opening the messages page twice never makes a second
 * conversation between the same two people.
 */
@Entity({ name: 'conversations' })
@Unique('UQ_conversations_student_teacher', ['studentId', 'teacherId'])
export class ConversationEntity {
    @PrimaryGeneratedColumn()
    id!: number;

    @Index('IDX_conversations_student')
    @Column({ type: 'int' })
    studentId!: number;

    @Index('IDX_conversations_teacher')
    @Column({ type: 'int' })
    teacherId!: number;

    // the time of the newest message (empty until somebody writes), used to sort the list
    @Column({ type: 'timestamp', nullable: true })
    lastMessageAt!: Date | null;

    @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
    createdAt!: Date;
}
