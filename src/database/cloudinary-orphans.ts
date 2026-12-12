import { v2 as cloudinary } from 'cloudinary';
import { DataSource } from 'typeorm';
import base from './data-source';
import { publicIdFromUrl } from '../common/cloudinary/cloudinary-public-id';

/**
 * One-time cleanup for the files a deleted account used to leave behind.
 *
 * Deleting an account now removes its avatar and its payment screenshots from Cloudinary, but accounts
 * deleted before that change left their files in place: nothing points at them, and nothing will ever
 * delete them. This script finds those files and, only with --apply, deletes them.
 *
 * It is a dry run by default: it lists and counts, and deletes nothing.
 *
 *   npm run cleanup:cloudinary-orphans            # dry run, prints what would go
 *   npm run cleanup:cloudinary-orphans -- --apply # deletes them
 *
 * Only the two folders that hold account-related images are looked at. Lesson videos and PDFs live in
 * their own folders and belong to lessons, not to accounts, so they are deliberately out of scope here.
 */
export const UPLOAD_FOLDERS = ['user/avatars', 'course/images'];

export interface Asset {
  publicId: string;
  folder: string;
  createdAt?: string;
}

/**
 * The assets no row points at any more. Pure on purpose, so the dry run and the real run share the same
 * decision: an asset is an orphan only when its exact public id appears nowhere in the database.
 */
export function findOrphans(assets: Asset[], referenced: Set<string>): Asset[] {
  const orphans: Asset[] = [];
  for (const asset of assets) {
    const publicId = String(asset.publicId ?? '').trim();
    if (!publicId) continue;
    if (!referenced.has(publicId)) orphans.push({ ...asset, publicId });
  }
  return orphans;
}

/** Every public id the database still points at, from the id columns and from the stored URLs. */
export async function referencedPublicIds(ds: DataSource): Promise<Set<string>> {
  const ids = new Set<string>();
  const urls: { url: string | null }[] = await ds.query(
    `SELECT avatar AS url FROM users WHERE avatar IS NOT NULL
     UNION ALL SELECT thumbnail AS url FROM courses WHERE thumbnail IS NOT NULL`,
  );
  for (const row of urls) {
    const id = publicIdFromUrl(row.url);
    if (id) ids.add(id);
  }
  const direct: { id: string | null }[] = await ds.query(
    `SELECT "publicId" AS id FROM purchase WHERE "publicId" IS NOT NULL
     UNION ALL SELECT "publicId" AS id FROM book_purchase WHERE "publicId" IS NOT NULL
     UNION ALL SELECT "publicId" AS id FROM courses WHERE "publicId" IS NOT NULL`,
  );
  for (const row of direct) {
    const id = String(row.id ?? '').trim();
    if (id) ids.add(id);
  }
  return ids;
}

/** Every asset in one folder, following the provider's pages. */
async function listFolder(folder: string): Promise<Asset[]> {
  const assets: Asset[] = [];
  let cursor: string | undefined;
  do {
    const page: any = await cloudinary.api.resources({
      type: 'upload',
      resource_type: 'image',
      prefix: `${folder}/`,
      max_results: 500,
      ...(cursor ? { next_cursor: cursor } : {}),
    });
    for (const r of page?.resources ?? []) {
      assets.push({ publicId: String(r.public_id ?? ''), folder, createdAt: r.created_at });
    }
    cursor = page?.next_cursor || undefined;
  } while (cursor);
  return assets;
}

async function main() {
  const apply = process.argv.includes('--apply');
  cloudinary.config({
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    cloud_name: process.env.CLOUDINARY_NAME,
  });

  const ds = new DataSource({ ...(base.options as any) });
  await ds.initialize();
  try {
    const referenced = await referencedPublicIds(ds);
    const assets: Asset[] = [];
    for (const folder of UPLOAD_FOLDERS) assets.push(...(await listFolder(folder)));
    const orphans = findOrphans(assets, referenced);

    console.log(
      `${assets.length} image(s) in ${UPLOAD_FOLDERS.join(', ')}; ${referenced.size} id(s) still used by a row; ${orphans.length} orphan(s).`,
    );
    for (const folder of UPLOAD_FOLDERS) {
      console.log(`  ${folder}: ${orphans.filter((o) => o.folder === folder).length} orphan(s)`);
    }
    for (const o of orphans.slice(0, 20)) {
      console.log(`  orphan ${o.publicId}${o.createdAt ? ` (created ${o.createdAt})` : ''}`);
    }
    if (orphans.length > 20) console.log(`  ... and ${orphans.length - 20} more`);

    if (!apply) {
      console.log('Dry run: nothing was deleted. Run again with --apply to delete these files.');
      return;
    }

    let deleted = 0;
    let failed = 0;
    for (let i = 0; i < orphans.length; i += 100) {
      const batch = orphans.slice(i, i + 100).map((o) => o.publicId);
      const res: any = await cloudinary.api.delete_resources(batch, { resource_type: 'image', type: 'upload' });
      for (const id of batch) {
        if (res?.deleted?.[id] === 'deleted') deleted++;
        else {
          failed++;
          console.log(`  could not delete ${id}: ${res?.deleted?.[id] ?? 'unknown'}`);
        }
      }
    }
    console.log(`Deleted ${deleted} file(s); ${failed} failed.`);
  } finally {
    await ds.destroy();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
