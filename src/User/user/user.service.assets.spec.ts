import { ConflictException, NotFoundException } from '@nestjs/common';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { BookPurchaseEntity } from 'src/books/book-purchase.entity';
import { UserService } from './user.service';

const CLOUD = 'https://res.cloudinary.com/demo';
const OLD_AVATAR = `${CLOUD}/image/upload/v1712345678/user/avatars/old1.jpg`;
const OLD_AVATAR_ID = 'user/avatars/old1';
const NEW_AVATAR = `${CLOUD}/image/upload/v1712345679/user/avatars/new1.png`;
const DICEBEAR = 'https://api.dicebear.com/9.x/initials/svg?seed=Student';

function png() {
  return {
    mimetype: 'image/png',
    size: 1024,
    originalname: 'me.png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  } as unknown as Express.Multer.File;
}

function setup(
  opts: {
    avatar?: string | null;
    attempts?: number;
    destroyError?: Error;
    missing?: boolean;
    proofs?: { id: number; publicId: string | null }[];
  } = {},
) {
  const user: any = { id: 4, avatar: opts.avatar === undefined ? OLD_AVATAR : opts.avatar };
  const manager: any = {
    findOne: jest.fn(async () => (opts.missing ? null : user)),
    count: jest.fn(async () => opts.attempts ?? 0),
    find: jest.fn(async () => opts.proofs ?? []),
    update: jest.fn(async () => ({ affected: 1 })),
    delete: jest.fn(async () => ({ affected: 1 })),
  };
  const repo: any = {
    manager: { transaction: async (fn: any) => fn(manager) },
    findOne: jest.fn(async () => (opts.missing ? null : user)),
    save: jest.fn(async (u: any) => u),
  };
  const cloudinary: any = {
    destroyAsset: jest.fn(async () => {
      if (opts.destroyError) throw opts.destroyError;
      return true;
    }),
    uploadFile: jest.fn(async () => ({ secure_url: NEW_AVATAR })),
  };
  const service = new UserService(repo, {} as any, {} as any, cloudinary);
  return { service, repo, manager, cloudinary };
}

describe('deleteUser and the files it leaves in Cloudinary', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('removes the profile photo once the account row is gone', async () => {
    const { service, manager, cloudinary } = setup();

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith(OLD_AVATAR_ID, 'image');
    // the file must go after the row, never before: a failed delete would otherwise leave a broken avatar
    expect(manager.delete.mock.invocationCallOrder[0]).toBeLessThan(
      cloudinary.destroyAsset.mock.invocationCallOrder[0],
    );
  });

  it('keeps the account when it cannot be deleted, and touches no file', async () => {
    const { service, manager, cloudinary } = setup({ attempts: 2 });

    await expect(service.deleteUser(4)).rejects.toBeInstanceOf(ConflictException);

    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });

  it('still deletes the account when Cloudinary fails, so a provider problem cannot block deletion', async () => {
    const { service, manager, cloudinary } = setup({ destroyError: new Error('cloudinary is down') });

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(manager.delete).toHaveBeenCalled();
    expect(cloudinary.destroyAsset).toHaveBeenCalledWith(OLD_AVATAR_ID, 'image');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('skips the dicebear default avatar, which is not ours to delete', async () => {
    const { service, cloudinary } = setup({ avatar: DICEBEAR });

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });

  it('copes with an account that never had a photo', async () => {
    const { service, cloudinary } = setup({ avatar: null });

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });

  it('removes the payment screenshots the student sent', async () => {
    const { service, cloudinary } = setup({
      avatar: null,
      proofs: [
        { id: 1, publicId: 'course/images/proof1' },
        { id: 2, publicId: 'course/images/proof2' },
      ],
    });

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/proof1', 'image');
    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/proof2', 'image');
  });

  it('removes the other files even when one of them fails', async () => {
    const { service, cloudinary } = setup({
      avatar: null,
      proofs: [
        { id: 1, publicId: 'course/images/bad' },
        { id: 2, publicId: 'course/images/good' },
      ],
    });
    cloudinary.destroyAsset.mockImplementation(async (id: string) => {
      if (id === 'course/images/bad') throw new Error('cloudinary is down');
      return true;
    });

    await expect(service.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });

    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/good', 'image');
  });

  it('keeps the payment rows but cuts them loose from the account', async () => {
    const { service, manager } = setup({ proofs: [{ id: 1, publicId: 'course/images/proof1' }] });

    await service.deleteUser(4);

    // the row keeps its amount and transfer number, and loses the screenshot and the link to the person
    const purchaseCalls = manager.update.mock.calls.filter((call: any[]) => call[0] === PurchaseEntity);
    const [entity, criteria, values] = purchaseCalls[0];
    expect(entity).toBe(PurchaseEntity);
    expect(criteria).toEqual({ user: { id: 4 } });
    expect(values).toMatchObject({ thumbnail: expect.any(Function), publicId: expect.any(Function) });
    // a request still waiting for a teacher is closed, not left in his queue for a student who is gone
    expect(purchaseCalls[1][1]).toEqual({ user: { id: 4 }, status: 'WAITING_APPROVAL' });
    expect(purchaseCalls[1][2]).toEqual({ status: 'FAILED', rejectionReason: 'تم حذف حساب الطالب' });
    // the account row goes only after the payment rows stop pointing at it
    const lastUpdate = manager.update.mock.invocationCallOrder[manager.update.mock.calls.length - 1];
    expect(lastUpdate).toBeLessThan(manager.delete.mock.invocationCallOrder[0]);
  });

  it('gives a book purchase the same treatment as a course one', async () => {
    const { service, manager, cloudinary } = setup({ proofs: [{ id: 1, publicId: 'course/images/proof1' }] });

    await service.deleteUser(4);

    // the screenshot of a book he asked to buy is his own picture: it goes too, and the row stops pointing at him
    const bookCalls = manager.update.mock.calls.filter((call: any[]) => call[0] === BookPurchaseEntity);
    expect(bookCalls).toHaveLength(2);
    expect(bookCalls[0][1]).toEqual({ user: { id: 4 } });
    expect(bookCalls[0][2]).toMatchObject({ thumbnail: expect.any(Function), publicId: expect.any(Function) });
    // and a book request still waiting for the teacher is closed with it
    expect(bookCalls[1][1]).toEqual({ user: { id: 4 }, status: 'WAITING_APPROVAL' });
    expect(bookCalls[1][2]).toEqual({ status: 'FAILED', rejectionReason: 'تم حذف حساب الطالب' });
    expect(cloudinary.destroyAsset).toHaveBeenCalledWith('course/images/proof1', 'image');
  });

  it('leaves the screenshots alone when the account is kept', async () => {
    const { service, cloudinary } = setup({ attempts: 1, proofs: [{ id: 1, publicId: 'course/images/proof1' }] });

    await expect(service.deleteUser(4)).rejects.toBeInstanceOf(ConflictException);

    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });

  it('reports a missing account without calling Cloudinary', async () => {
    const { service, cloudinary } = setup({ missing: true });

    await expect(service.deleteUser(4)).rejects.toBeInstanceOf(NotFoundException);

    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });
});

describe('updateAvatar and the photo it replaces', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('stores the new photo and removes the old one', async () => {
    const { service, repo, cloudinary } = setup();

    await expect(service.updateAvatar(4, png())).resolves.toEqual({
      message: 'Avatar Updated Successfully',
      avatar: NEW_AVATAR,
    });

    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ avatar: NEW_AVATAR }));
    expect(cloudinary.destroyAsset).toHaveBeenCalledWith(OLD_AVATAR_ID, 'image');
  });

  it('keeps the new avatar when the old file cannot be removed', async () => {
    const { service, cloudinary } = setup({ destroyError: new Error('cloudinary is down') });

    await expect(service.updateAvatar(4, png())).resolves.toMatchObject({ avatar: NEW_AVATAR });

    expect(cloudinary.destroyAsset).toHaveBeenCalled();
  });

  it('does not try to delete anything when the account had a default avatar', async () => {
    const { service, cloudinary } = setup({ avatar: DICEBEAR });

    await service.updateAvatar(4, png());

    expect(cloudinary.destroyAsset).not.toHaveBeenCalled();
  });
});
