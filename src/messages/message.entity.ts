import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/** One line of a conversation. The receiver reads it when he opens the conversation (readAt). */
@Entity({ name: 'messages' })
export class MessageEntity {
    @PrimaryGeneratedColumn()
    id!: number;

    @Index('IDX_messages_conversation')
    @Column({ type: 'int' })
    conversationId!: number;

    @Column({ type: 'int' })
    senderId!: number;

    @Column({ type: 'text' })
    body!: string;

    // empty = the other side has not opened the conversation yet (this is what the unread badge counts)
    @Column({ type: 'timestamp', nullable: true })
    readAt!: Date | null;

    @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
    createdAt!: Date;
}
