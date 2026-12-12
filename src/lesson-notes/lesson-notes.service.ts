import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ProgressService } from 'src/progress/progress.service';
import { LessonNoteEntity } from './lesson-note.entity';

/** a student writes at most this many notes on one lesson */
export const MAX_NOTES_PER_LESSON = 100;

export interface NoteView {
  id: number;
  lessonId: number;
  body: string;
  second: number | null;
  createdAt: string;
  updatedAt: string;
}

export function toView(n: LessonNoteEntity): NoteView {
  return {
    id: n.id,
    lessonId: n.lessonId,
    body: n.body,
    second: n.second,
    createdAt: new Date(n.createdAt).toISOString(),
    updatedAt: new Date(n.updatedAt).toISOString(),
  };
}

/** the text without the spaces around it, so a note of only spaces is refused */
export function cleanBody(text: string): string {
  const body = (text ?? '').trim();
  if (!body) throw new BadRequestException('اكتب الملاحظة الأول');
  return body;
}

@Injectable()
export class LessonNotesService {
  constructor(
    @InjectRepository(LessonNoteEntity) private readonly notes: Repository<LessonNoteEntity>,
    private readonly progress: ProgressService,
    private readonly db: DataSource,
  ) {}

  // a note belongs to a lesson the student can open: he has to be in the course (or own the section)
  private async assertCanOpen(lessonId: number, userId: number) {
    const ok = await this.progress.verifyStudentEnrollment(lessonId, userId);
    if (!ok) throw new ForbiddenException('اشترك في الكورس الأول عشان تكتب ملاحظات على دروسه');
  }

  async forLesson(lessonId: number, userId: number): Promise<NoteView[]> {
    await this.assertCanOpen(lessonId, userId);
    const list = await this.notes.find({ where: { userId, lessonId }, order: { createdAt: 'ASC' } });
    // notes at a second of the video first, in video order; the rest after them in writing order
    const timed = list.filter((n) => n.second !== null).sort((a, b) => (a.second ?? 0) - (b.second ?? 0));
    const plain = list.filter((n) => n.second === null);
    return [...timed, ...plain].map(toView);
  }

  async create(lessonId: number, userId: number, body: string, second?: number): Promise<NoteView> {
    await this.assertCanOpen(lessonId, userId);
    const text = cleanBody(body);
    const count = await this.notes.count({ where: { userId, lessonId } });
    if (count >= MAX_NOTES_PER_LESSON) throw new BadRequestException('وصلت لأقصى عدد ملاحظات على الدرس ده');
    const saved = await this.notes.save(
      this.notes.create({ userId, lessonId, body: text, second: second === undefined ? null : Math.floor(second) }),
    );
    return toView(saved);
  }

  async update(id: number, userId: number, body: string): Promise<NoteView> {
    const note = await this.own(id, userId);
    note.body = cleanBody(body);
    return toView(await this.notes.save(note));
  }

  async remove(id: number, userId: number) {
    const note = await this.own(id, userId);
    await this.notes.delete({ id: note.id });
    return { deleted: true };
  }

  // someone else's note is reported as missing, so its id tells nothing
  private async own(id: number, userId: number) {
    const note = await this.notes.findOne({ where: { id, userId } });
    if (!note) throw new NotFoundException('الملاحظة مش موجودة');
    return note;
  }

  /** every note he wrote, newest lesson first, with the lesson and the course it belongs to */
  async mine(userId: number, courseId?: number) {
    const rows: {
      id: number; lessonId: number; body: string; second: number | null; createdAt: Date; updatedAt: Date;
      lessonTitle: string; courseId: number; courseTitle: string;
    }[] = await this.db.query(
      `SELECT n.id, n."lessonId", n.body, n.second, n."createdAt", n."updatedAt",
              l.title AS "lessonTitle", c.id AS "courseId", c.title AS "courseTitle"
         FROM lesson_notes n
         JOIN lessons l ON l.id = n."lessonId"
         JOIN sections s ON s.id = l."sectionId"
         JOIN courses c ON c.id = s."courseId"
        WHERE n."userId" = $1 AND ($2::int IS NULL OR c.id = $2::int)
        ORDER BY n."updatedAt" DESC
        LIMIT 500`,
      [userId, courseId ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      lessonId: r.lessonId,
      lessonTitle: r.lessonTitle,
      courseId: Number(r.courseId),
      courseTitle: r.courseTitle,
      body: r.body,
      second: r.second,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    }));
  }
}
