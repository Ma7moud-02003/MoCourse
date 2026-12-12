import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BookEntity } from './book.entity';
import { CreateBookDto } from './dtos/book.dto';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import { UserRoles } from 'src/utils/enums/userRole.enum';

// the teacher's name and photo next to a book (never his email or anything private)
const TEACHER_FIELDS = { id: true, fullName: true, avatar: true, slug: true } as const;

/**
 * مكتبة الكتب. A teacher uploads a PDF (and optionally a cover); every logged-in user can list the
 * books and open one to read. No prices, no purchases: the library is free reading.
 */
@Injectable()
export class BooksService {
  constructor(
    @InjectRepository(BookEntity) private readonly books: Repository<BookEntity>,
    @Optional() private readonly cloud?: CloudinaryService,
  ) {}

  /** Put a book in the library. The files are checked at Cloudinary first; a failed check deletes the upload. */
  public async create(teacherId: number, dto: CreateBookDto) {
    if (!this.cloud) throw new BadRequestException('Uploads are not available right now');
    const title = dto.title.trim();
    if (title.length < 3) throw new BadRequestException('Book title must be at least 3 characters');
    const pdfPublicId = dto.pdfPublicId.trim();
    const coverPublicId = dto.coverPublicId?.trim() || null;

    // a public_id is only a claim: a file already used by a lesson, a course or another book is not his to take
    await this.assertFileIsFree(pdfPublicId, coverPublicId);

    const pdfSpec = kindSpec('pdf');
    const pdfAsset = await this.cloud.getAsset(pdfPublicId, pdfSpec.resourceType);
    const pdf = await verifyUploadedAsset('pdf', pdfAsset, () => this.cloud!.destroyAsset(pdfPublicId, pdfSpec.resourceType));

    let cover: { secureUrl: string; publicId: string } | null = null;
    if (coverPublicId) {
      const coverSpec = kindSpec('cover');
      try {
        const coverAsset = await this.cloud.getAsset(coverPublicId, coverSpec.resourceType);
        cover = await verifyUploadedAsset('cover', coverAsset, () => this.cloud!.destroyAsset(coverPublicId, coverSpec.resourceType));
      } catch (e) {
        // the PDF already passed: do not leave it orphaned at Cloudinary because the cover was refused
        await this.cloud.destroyAsset(pdf.publicId, pdfSpec.resourceType);
        throw e;
      }
    }

    const book = this.books.create({
      teacherId,
      title,
      description: dto.description?.trim() || null,
      coverUrl: cover?.secureUrl ?? null,
      coverPublicId: cover?.publicId ?? null,
      pdfUrl: pdf.secureUrl,
      pdfPublicId: pdf.publicId,
      pdfBytes: pdf.bytes,
    });
    try {
      return await this.books.save(book);
    } catch (e) {
      await this.cloud.destroyAsset(pdf.publicId, pdfSpec.resourceType);
      if (cover) await this.cloud.destroyAsset(cover.publicId, 'image');
      throw e;
    }
  }

  /** Every book, newest first. Only what the list shows: the PDF address comes with one book. */
  public async list() {
    return this.books.find({
      relations: { teacher: true },
      select: {
        id: true, title: true, description: true, coverUrl: true, pdfBytes: true, createdAt: true,
        teacher: TEACHER_FIELDS,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
  }

  /** The books of one teacher (his own page). */
  public async listMine(teacherId: number) {
    return this.books.find({
      where: { teacherId },
      select: { id: true, title: true, description: true, coverUrl: true, pdfBytes: true, createdAt: true },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
  }

  /** One book with its PDF address, for the reader. */
  public async getOne(id: number) {
    const book = await this.books.findOne({
      where: { id },
      relations: { teacher: true },
      select: {
        id: true, title: true, description: true, coverUrl: true, pdfUrl: true, pdfBytes: true, createdAt: true,
        teacher: TEACHER_FIELDS,
      },
    });
    if (!book) throw new NotFoundException('Book not found');
    return book;
  }

  /** The teacher who added it (or an admin) takes it out of the library; its files go from Cloudinary too. */
  public async remove(id: number, userId: number, role: UserRoles | undefined) {
    const book = await this.books.findOne({ where: { id } });
    if (!book) throw new NotFoundException('Book not found');
    if (role !== UserRoles.ADMIN && book.teacherId !== userId) {
      throw new ForbiddenException('This book is not yours');
    }
    await this.books.delete({ id });
    // best effort, after the row is gone: a provider problem is logged and never turns this into an error
    if (this.cloud) {
      await this.cloud.destroyAsset(book.pdfPublicId, 'raw');
      if (book.coverPublicId) await this.cloud.destroyAsset(book.coverPublicId, 'image');
    }
    return { deleted: true };
  }

  private async assertFileIsFree(pdfPublicId: string, coverPublicId: string | null) {
    const used = await this.books.manager.query(
      `SELECT 1 FROM "books" WHERE "pdfPublicId" = $1 OR ($2::text IS NOT NULL AND "coverPublicId" = $2)
       UNION ALL SELECT 1 FROM "lessons" WHERE "pdfPublicId" = $1
       UNION ALL SELECT 1 FROM "courses" WHERE $2::text IS NOT NULL AND "publicId" = $2
       LIMIT 1`,
      [pdfPublicId, coverPublicId],
    );
    if (used.length > 0) throw new BadRequestException('This file is already used somewhere else');
  }
}
