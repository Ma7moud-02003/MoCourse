import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { AnnouncementEntity } from './announcement.entity';
import { SendAnnouncementDto } from './announcements.dto';

/** An admin writes to the teachers: one of them, or all of them. */
@Injectable()
export class AnnouncementsService {
  constructor(
    @InjectRepository(AnnouncementEntity) private repo: Repository<AnnouncementEntity>,
    private db: DataSource,
    private notifications: NotificationsService,
  ) {}

  public async send(adminId: number, dto: SendAnnouncementDto) {
    const title = dto.title.trim();
    const body = dto.body.trim();
    if (title.length < 3 || body.length < 3) throw new BadRequestException('Title or message is too short');

    let recipients: { id: number }[];
    if (dto.teacherId) {
      const [teacher] = await this.db.query(`SELECT id FROM users WHERE id = $1 AND role = $2`, [
        dto.teacherId,
        UserRoles.INSTRACTOR,
      ]);
      if (!teacher) throw new NotFoundException('Teacher not found');
      recipients = [teacher];
    } else {
      recipients = await this.db.query(`SELECT id FROM users WHERE role = $1`, [UserRoles.INSTRACTOR]);
    }
    if (!recipients.length) throw new BadRequestException('There is no teacher to send to yet');

    const saved = await this.repo.save(
      this.repo.create({
        title,
        body,
        audience: dto.teacherId ? 'one' : 'all',
        teacherId: dto.teacherId ?? null,
        recipients: recipients.length,
        sentById: adminId,
      }),
    );

    let delivered = 0;
    for (const r of recipients) {
      // one teacher's failure never stops the others
      try {
        await this.notifications.creatNotification(
          saved.id,
          r.id,
          title,
          body,
          NotificationType.ANNOUNCEMENT,
        );
        delivered++;
      } catch (e) {
        console.error('announcement notification failed', e);
      }
    }
    return { ...this.view(saved), delivered };
  }

  /** what the admins sent lately, newest first */
  public async list() {
    const items = await this.repo.find({ order: { createdAt: 'DESC', id: 'DESC' }, take: 50 });
    return { items: items.map((a) => this.view(a)), total: items.length };
  }

  private view(a: AnnouncementEntity) {
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      audience: a.audience,
      teacherId: a.teacherId,
      recipients: a.recipients,
      createdAt: a.createdAt,
    };
  }
}
