import { Asset, findOrphans, referencedPublicIds } from './cloudinary-orphans';

const asset = (publicId: string, folder = 'user/avatars'): Asset => ({ publicId, folder });

describe('cloudinary orphan cleanup', () => {
  it('flags only the assets no row points at', () => {
    const assets = [asset('user/avatars/a'), asset('user/avatars/b'), asset('course/images/c', 'course/images')];
    const orphans = findOrphans(assets, new Set(['user/avatars/a', 'course/images/c']));
    expect(orphans.map((o) => o.publicId)).toEqual(['user/avatars/b']);
  });

  it('leaves everything alone when every file is still used', () => {
    const assets = [asset('user/avatars/a')];
    expect(findOrphans(assets, new Set(['user/avatars/a']))).toEqual([]);
  });

  it('skips empty ids and does not change the input list', () => {
    const assets = [asset(''), asset('   '), asset('user/avatars/a')];
    const before = JSON.parse(JSON.stringify(assets));
    expect(findOrphans(assets, new Set()).map((o) => o.publicId)).toEqual(['user/avatars/a']);
    expect(assets).toEqual(before);
  });

  it('reads ids from the stored URLs as well as from the id columns', async () => {
    const ds: any = {
      query: jest
        .fn()
        .mockResolvedValueOnce([
          { url: 'https://res.cloudinary.com/demo/image/upload/v1712345678/user/avatars/x.jpg' },
          { url: 'https://api.dicebear.com/9.x/initials/svg?seed=Student' },
          { url: null },
        ])
        .mockResolvedValueOnce([{ id: 'course/images/p1' }, { id: null }]),
    };
    const ids = await referencedPublicIds(ds);
    expect(ids).toEqual(new Set(['user/avatars/x', 'course/images/p1']));
  });
});
