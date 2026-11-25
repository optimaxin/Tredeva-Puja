import type { AuditMeta } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { PERMISSIONS } from '../../../db/schema/permissions.js';
import { CatalogAdminService } from '../catalog-admin.service.js';
import { CatalogPublicService } from '../catalog-public.service.js';
import { InMemoryImageStorage } from '../storage/image-storage.js';
import { InMemoryCatalogRepository } from './in-memory.js';

/** Smallest bytes that sniff as each image type (same idea as pandits/testing/kit). */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 2),
]);
export const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4, 0),
  Buffer.from('WEBP'),
  Buffer.alloc(16, 3),
]);

export const ADMIN: AuthUser = {
  id: '00000000-0000-4000-8000-0000000000a1',
  firebaseUid: 'admin-uid',
  roles: ['admin'],
  permissions: [...PERMISSIONS],
  phoneVerified: true,
  mustChangePassword: false,
};
export const META: AuditMeta = { requestId: 'req-1', ip: '203.0.113.9' };

export function createCatalogKit() {
  const repo = new InMemoryCatalogRepository();
  const storage = new InMemoryImageStorage();
  const admin = new CatalogAdminService(repo, storage);
  const pub = new CatalogPublicService(repo, storage);
  return { repo, storage, admin, pub };
}

/** A small realistic catalog: two categories, two deities, five published pujas with Hindi + aliases. */
export function seedCatalog(repo: InMemoryCatalogRepository) {
  const vrat = repo.seedTaxonomy('categories', 'katha-vrat', 'Katha & Vrat', 'कथा और व्रत');
  const grih = repo.seedTaxonomy('categories', 'griha', 'Home & Property', 'गृह और संपत्ति');
  const vishnu = repo.seedTaxonomy('deities', 'vishnu', 'Vishnu', 'विष्णु');
  const shiva = repo.seedTaxonomy('deities', 'shiva', 'Shiva', 'शिव');
  const base = { categoryId: vrat.id };
  const satya = repo.seedPuja(
    {
      ...base,
      slug: 'satyanarayan-katha',
      nameEn: 'Satyanarayan Katha',
      nameHi: 'सत्यनारायण कथा',
      deityId: vishnu.id,
      position: 1,
    },
    { aliases: ['satya narayan', 'satyanarayana', 'सत्यनारायण', 'satyanarayan puja'] },
  );
  const griha = repo.seedPuja(
    {
      categoryId: grih.id,
      slug: 'griha-pravesh',
      nameEn: 'Griha Pravesh',
      nameHi: 'गृह प्रवेश',
      position: 2,
    },
    {
      aliases: ['housewarming', 'grihpravesh', 'गृहप्रवेश'],
      modes: [
        { mode: 'offline', durationMinutes: 180, basePricePaise: 500_000 },
        { mode: 'online', durationMinutes: 120, basePricePaise: 300_000 },
      ],
    },
  );
  const rudra = repo.seedPuja(
    {
      categoryId: vrat.id,
      deityId: shiva.id,
      slug: 'rudrabhishek',
      nameEn: 'Rudrabhishek',
      nameHi: 'रुद्राभिषेक',
      position: 3,
    },
    { aliases: ['rudra abhishek', 'रुद्र अभिषेक'] },
  );
  const ganesh = repo.seedPuja(
    {
      categoryId: vrat.id,
      slug: 'ganesh-puja',
      nameEn: 'Ganesh Puja',
      nameHi: 'गणेश पूजा',
      position: 4,
    },
    {
      aliases: ['ganpati puja', 'गणपति पूजा'],
      modes: [{ mode: 'online', durationMinutes: 45, basePricePaise: null }],
    },
  );
  const draft = repo.seedPuja(
    { slug: 'secret-draft', nameEn: 'Secret Draft', status: 'draft', position: 5 },
    { aliases: ['hidden alias'] },
  );
  return { vrat, grih, vishnu, shiva, satya, griha, rudra, ganesh, draft };
}
