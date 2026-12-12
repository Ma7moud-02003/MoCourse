import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { BooksService } from './books.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const PDF = (over: any = {}) => ({
  publicId: 'course/pdfs/abc', secureUrl: 'https://res.cloudinary.com/x/raw/upload/course/pdfs/abc', bytes: 5000,
  folder: 'course/pdfs', resourceType: 'raw', type: 'upload', format: null, durationSeconds: null, ...over,
});
const COVER = (over: any = {}) => ({
  publicId: 'course/images/cov', secureUrl: 'https://res.cloudinary.com/x/image/upload/course/images/cov.jpg', bytes: 5000,
  folder: 'course/images', resourceType: 'image', type: 'upload', format: 'jpg', durationSeconds: null, ...over,
});

function build(opts: { pdf?: any; cover?: any; used?: boolean; saveFails?: boolean } = {}) {
  const rows: any[] = [];
  const repo: any = {
    create: (x: any) => ({ id: 9, ...x }),
    save: jest.fn(async (b: any) => { if (opts.saveFails) throw new Error('db'); rows.push(b); return b; }),
    find: jest.fn(async () => rows),
    findOne: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
    delete: jest.fn(async ({ id }: any) => { const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); }),
    manager: { query: jest.fn(async () => (opts.used ? [{ '?column?': 1 }] : [])) },
  };
  const cloud: any = {
    getAsset: jest.fn(async (id: string, type: string) => (type === 'raw' ? (opts.pdf ?? PDF()) : (opts.cover ?? COVER()))),
    destroyAsset: jest.fn(async () => true),
  };
  // the PDF header is read from the file's address: stub fetch with a real %PDF start
  (global as any).fetch = jest.fn(async (url: string) => ({
    ok: true, status: 206,
    arrayBuffer: async () => (url.includes('/raw/') ? Buffer.from('%PDF-1.7') : Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
  }));
  return { service: new BooksService(repo, cloud), repo, cloud, rows };
}

describe('BooksService.create', () => {
  it('saves a book with a verified PDF and cover', async () => {
    const { service, rows } = build();
    const book = await service.create(3, { title: '  كتاب الجبر  ', description: ' شرح ', pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' });
    expect(book.title).toBe('كتاب الجبر');
    expect(book.teacherId).toBe(3);
    expect(book.pdfPublicId).toBe('course/pdfs/abc');
    expect(book.coverUrl).toContain('/course/images/cov');
    expect(rows).toHaveLength(1);
  });

  it('works without a cover', async () => {
    const { service } = build();
    const book = await service.create(3, { title: 'كتاب بدون غلاف', pdfPublicId: 'course/pdfs/abc' });
    expect(book.coverUrl).toBeNull();
    expect(book.coverPublicId).toBeNull();
  });

  it('refuses a file that is not a PDF and deletes it at Cloudinary', async () => {
    const { service, cloud } = build();
    (global as any).fetch = jest.fn(async () => ({ ok: true, status: 206, arrayBuffer: async () => Buffer.from('<html>') }));
    await expect(service.create(3, { title: 'كتاب مزيف', pdfPublicId: 'course/pdfs/abc' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
  });

  it('refuses a PDF from another folder or over the size cap', async () => {
    await expect(build({ pdf: PDF({ publicId: 'other/abc', folder: 'other' }) }).service.create(3, { title: 'كتاب غلط', pdfPublicId: 'other/abc' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(build({ pdf: PDF({ bytes: 50_000_000 }) }).service.create(3, { title: 'كتاب كبير', pdfPublicId: 'course/pdfs/abc' })).rejects.toThrow();
  });

  it('refuses a file another lesson, course or book already uses, and touches nothing', async () => {
    const { service, cloud, repo } = build({ used: true });
    await expect(service.create(3, { title: 'كتاب مسروق', pdfPublicId: 'course/pdfs/abc' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.getAsset).not.toHaveBeenCalled();
    expect(cloud.destroyAsset).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('removes the PDF again when the cover is refused', async () => {
    const { service, cloud } = build({ cover: COVER({ folder: 'wrong', publicId: 'wrong/cov' }) });
    await expect(service.create(3, { title: 'كتاب غلاف غلط', pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' })).rejects.toBeInstanceOf(BadRequestException);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
  });

  it('removes both files when the row cannot be saved', async () => {
    const { service, cloud } = build({ saveFails: true });
    await expect(service.create(3, { title: 'كتاب فشل', pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' })).rejects.toThrow('db');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/images/cov', 'image');
  });
});

describe('BooksService read and remove', () => {
  async function withBook() {
    const ctx = build();
    await ctx.service.create(3, { title: 'كتاب الفيزياء', pdfPublicId: 'course/pdfs/abc', coverPublicId: 'course/images/cov' });
    return ctx;
  }

  it('says not found for a missing book', async () => {
    const { service } = build();
    await expect(service.getOne(5)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(5, 3, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets only the owner or an admin delete, and removes both files', async () => {
    const { service, rows, cloud } = await withBook();
    await expect(service.remove(9, 4, UserRoles.INSTRACTOR)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(9, 7, UserRoles.STUDENT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(rows).toHaveLength(1);
    cloud.destroyAsset.mockClear();
    await service.remove(9, 3, UserRoles.INSTRACTOR);
    expect(rows).toHaveLength(0);
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/pdfs/abc', 'raw');
    expect(cloud.destroyAsset).toHaveBeenCalledWith('course/images/cov', 'image');
  });

  it('lets an admin delete any book', async () => {
    const { service, rows } = await withBook();
    await service.remove(9, 1, UserRoles.ADMIN);
    expect(rows).toHaveLength(0);
  });
});
