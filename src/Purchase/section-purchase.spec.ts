import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PurchaseService } from './purchase.service';
import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { StatusEnum } from 'src/utils/enums/purchaseStatus.enum';
import { normalizeSectionPrices } from 'src/section/section-price';

function make(opts: { sellMode?: CourseSellMode; section?: any; paidSections?: number; ownSection?: boolean; wholeAccess?: boolean; existing?: any }) {
  const manager: any = {
    findOne: jest.fn().mockResolvedValue(opts.section === undefined ? { id: 8, price: 60, discountPrice: null } : opts.section),
    query: jest.fn().mockResolvedValue([{ paid: String(opts.paidSections ?? 0) }]),
  };
  const repo: any = {
    findOne: jest.fn().mockResolvedValue(opts.existing ?? null),
    create: jest.fn((x) => x),
    save: jest.fn().mockResolvedValue({ id: 1 }),
    manager,
  };
  const course: any = { hasContent: jest.fn().mockResolvedValue(true), getSingleCourse: jest.fn().mockResolvedValue({ id: 5, isPublished: true, price: 300, discountPrice: null, sellMode: opts.sellMode ?? CourseSellMode.BOTH }) };
  const enroll: any = {
    isSuspended: jest.fn().mockResolvedValue(false),
    hasWholeCourseAccess: jest.fn().mockResolvedValue(!!opts.wholeAccess),
    verifyStudentSectionAccess: jest.fn().mockResolvedValue(!!opts.ownSection),
  };
  return { svc: new PurchaseService(repo, course, enroll, {} as any, {} as any), repo };
}

describe('section purchases', () => {
  it('a section request costs the section price and is linked to the section', async () => {
    const { svc, repo } = make({});
    await svc.buyCourse(3, 5, 8);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 60, section: { id: 8 }, status: StatusEnum.PENDING }));
  });
  it('uses the section discount price when there is one', async () => {
    const { svc, repo } = make({ section: { id: 8, price: 60, discountPrice: 45 } });
    await svc.buyCourse(3, 5, 8);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 45 }));
  });
  it('refuses a section of a course sold as a whole only', async () => {
    const { svc, repo } = make({ sellMode: CourseSellMode.COURSE });
    await expect(svc.buyCourse(3, 5, 8)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('refuses a section with no price', async () => {
    const { svc } = make({ section: { id: 8, price: null, discountPrice: null } });
    await expect(svc.buyCourse(3, 5, 8)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('refuses a section that is not in this course', async () => {
    const { svc } = make({ section: null });
    await expect(svc.buyCourse(3, 5, 8)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('refuses a section the student already owns', async () => {
    const { svc, repo } = make({ ownSection: true });
    await expect(svc.buyCourse(3, 5, 8)).rejects.toThrow(/own this section/);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('refuses the whole course when it is sold by section only', async () => {
    const { svc } = make({ sellMode: CourseSellMode.SECTION });
    await expect(svc.buyCourse(3, 5)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('whole course after paying sections deducts what was paid', async () => {
    const { svc, repo } = make({ paidSections: 100 });
    await svc.buyCourse(3, 5);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 200, section: null }));
  });
  it('whole course with nothing paid costs the full price', async () => {
    const { svc, repo } = make({});
    await svc.buyCourse(3, 5);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 300 }));
  });
  it('refuses the whole course when sections already cover its price', async () => {
    const { svc, repo } = make({ paidSections: 300 });
    await expect(svc.buyCourse(3, 5)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('a student with the whole course gets no new request', async () => {
    const { svc } = make({ wholeAccess: true });
    await expect(svc.buyCourse(3, 5)).rejects.toThrow(/alrealdy own/);
  });
});

describe('normalizeSectionPrices', () => {
  it('empty or 0 means not sold alone', () => {
    expect(normalizeSectionPrices(undefined, 20)).toEqual({ price: null, discountPrice: null });
    expect(normalizeSectionPrices(0, null)).toEqual({ price: null, discountPrice: null });
  });
  it('keeps a valid price and discount', () => {
    expect(normalizeSectionPrices(50, 40)).toEqual({ price: 50, discountPrice: 40 });
  });
  it('rejects a discount that is not lower', () => {
    expect(() => normalizeSectionPrices(50, 50)).toThrow(BadRequestException);
  });
});
