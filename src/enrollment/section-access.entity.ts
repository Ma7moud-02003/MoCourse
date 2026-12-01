import { CourseEntity } from "src/course/course.entity";
import { PurchaseEntity } from "src/Purchase/purchase.entity";
import { SectionEntity } from "src/section/section.entity";
import { UserEntity } from "src/User/user.entity";
import { CURRENT_TIMESTAMP } from "src/utils/constants";
import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn, Unique } from "typeorm";

/**
 * One paid section grant: the student may open this section's lessons and exams.
 * A whole-course purchase does not create rows here; it sets enrollments.wholeCourseAccess instead,
 * so sections added later are included automatically.
 * expiresAt stays empty under today's rule (access never expires); a future monthly renewal sets it.
 */
@Entity({ name: 'section_access' })
@Unique('UQ_section_access_user_section', ['user', 'section'])
export class SectionAccessEntity {
    @PrimaryGeneratedColumn()
    id!: number;

    @Index('IDX_section_access_user')
    @ManyToOne(() => UserEntity, { nullable: false, onDelete: 'CASCADE' })
    user!: UserEntity

    @Index('IDX_section_access_section')
    @ManyToOne(() => SectionEntity, { nullable: false, onDelete: 'CASCADE' })
    section!: SectionEntity

    // kept on the row so course-wide lookups do not have to join the section
    @Index('IDX_section_access_course')
    @ManyToOne(() => CourseEntity, { nullable: false, onDelete: 'CASCADE' })
    course!: CourseEntity

    // the transfer this access came from (kept for the record; the purchase may be cleaned up later)
    @ManyToOne(() => PurchaseEntity, { nullable: true, onDelete: 'SET NULL' })
    purchase!: PurchaseEntity | null

    // empty = forever (today's rule); a future monthly renewal would store the end date here
    @Column({ type: 'timestamp', nullable: true })
    expiresAt!: Date | null

    @CreateDateColumn({ type: 'timestamp', default: () => CURRENT_TIMESTAMP })
    createdAt!: Date
}
