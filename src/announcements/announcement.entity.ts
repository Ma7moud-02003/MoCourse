import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";

/**
 * A message an admin sends to the teachers: to one teacher or to all of them. Each recipient gets
 * it as a notification; this row keeps what was sent and to how many people.
 */
@Entity({ name: 'announcements' })
export class AnnouncementEntity {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 150 })
    title!: string;

    @Column({ type: 'text' })
    body!: string;

    /** 'all' (every teacher) or 'one' (the teacherId below) */
    @Column({ type: 'varchar', length: 10, default: 'all' })
    audience!: string;

    @Column({ type: 'int', nullable: true })
    teacherId!: number | null;

    // how many teachers it actually reached
    @Column({ type: 'int', default: 0 })
    recipients!: number;

    // the admin who sent it
    @Column({ type: 'int' })
    sentById!: number;

    @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
    createdAt!: Date;
}
