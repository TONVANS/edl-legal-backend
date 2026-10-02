import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import {
  AdminRole,
  ConfidentialityLevel,
  DocumentStatus,
} from '../src/generated/prisma/client';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const DOCUMENTS = '/api/v1/documents';

interface DocItem {
  id: string;
  documentNumber: string;
  title: string;
  summary: string | null;
}

interface ListResponse {
  success: boolean;
  data: DocItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

describe('Lao Search Acceptance (e2e - TOR §2.2 items 3-5)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let officerToken: string;
  let ipCounter = 0;

  let doc1Id: string;
  let doc2Id: string;
  let doc3Id: string;

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.11.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function loginToken(username: string): Promise<string> {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ username, password: PASSWORD })
      .expect(200);
    return (res.body as { data: { accessToken: string } }).data.accessToken;
  }

  async function searchDocs(keyword: string): Promise<DocItem[]> {
    const res = await http()
      .get(DOCUMENTS)
      .query({ keyword })
      .set(auth(officerToken))
      .expect(200);
    return (res.body as ListResponse).data;
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);

    const officer = await prisma.adminUser.create({
      data: {
        username: 'officer',
        email: 'officer@example.com',
        fullName: 'Officer User',
        role: AdminRole.OFFICER,
        passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      },
    });
    officerToken = await loginToken('officer');

    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    const catId = categories[0].id;

    // Seed realistic Lao documents with tone marks, above/below vowels, mixed Lao/English
    const d1 = await prisma.document.create({
      data: {
        documentNumber: '0123/ຟຟລ.ນຕ',
        title: 'ຂໍ້ຕົກລົງວ່າດ້ວຍການຄຸ້ມຄອງເອກະສານ ແລະ ຂໍ້ມູນຂ່າວສານ',
        summary: 'ລະບຽບການພາຍໃນກ່ຽວກັບການຈັດເກັບ ແລະ ຮັກສາເອກະສານທາງລັດຖະການ',
        storageKey: 'documents/2026/test-lao-1.pdf',
        fileName: 'doc1.pdf',
        fileSize: 1024,
        mimeType: 'application/pdf',
        publishedYear: 2026,
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
        effectiveDate: new Date('2026-01-01T00:00:00Z'),
        categoryId: catId,
        createdById: officer.id,
      },
    });
    doc1Id = d1.id;

    const d2 = await prisma.document.create({
      data: {
        documentNumber: '0456/EDL.HR',
        title: 'ລະບຽບການຄຸ້ມຄອງພະນັກງານ ໄຟຟ້າລາວ ປະຈຳປີ 2026',
        summary: 'ກົດລະບຽບແຮງງານ Internal Employee Regulations for EDL staff',
        storageKey: 'documents/2026/test-lao-2.pdf',
        fileName: 'doc2.pdf',
        fileSize: 1024,
        mimeType: 'application/pdf',
        publishedYear: 2026,
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
        effectiveDate: new Date('2026-02-01T00:00:00Z'),
        categoryId: catId,
        createdById: officer.id,
      },
    });
    doc2Id = d2.id;

    const d3 = await prisma.document.create({
      data: {
        documentNumber: '0789/EDL.LEGAL',
        title: 'ແຈ້ງການນິຕິກຳກ່ຽວກັບສັນຍາຊື້ຂາຍໄຟຟ້າ Power Purchase Agreement',
        summary: 'ຂໍ້ກຳນົດ ແລະ ເງື່ອນໄຂສຳລັບ PPA contract compliance',
        storageKey: 'documents/2026/test-lao-3.pdf',
        fileName: 'doc3.pdf',
        fileSize: 1024,
        mimeType: 'application/pdf',
        publishedYear: 2026,
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
        effectiveDate: new Date('2026-03-01T00:00:00Z'),
        categoryId: catId,
        createdById: officer.id,
      },
    });
    doc3Id = d3.id;
  });

  describe('Lao scriptio continua and tone marks substring matching', () => {
    it('matches substrings in the middle of Lao words without whitespace boundaries', async () => {
      // "ຄຸ້ມຄອງ" appears inside "ການຄຸ້ມຄອງ" (doc 1) and "ຄຸ້ມຄອງພະນັກງານ" (doc 2)
      const results = await searchDocs('ຄຸ້ມຄອງ');
      const ids = results.map((r) => r.id);
      expect(ids).toContain(doc1Id);
      expect(ids).toContain(doc2Id);
      expect(ids).not.toContain(doc3Id);
    });

    it('matches complex Lao tone marks and above/below vowels (ນິຕິກຳ, ຈັດເກັບ, ໄຟຟ້າລາວ)', async () => {
      // "ນິຕິກຳ" has tone mark (ໍ) and vowels (ິ, ຳ)
      const nittikam = await searchDocs('ນິຕິກຳ');
      expect(nittikam.map((r) => r.id)).toEqual([doc3Id]);

      // "ຈັດເກັບ" in summary of doc 1
      const jatkeb = await searchDocs('ຈັດເກັບ');
      expect(jatkeb.map((r) => r.id)).toEqual([doc1Id]);

      // "ໄຟຟ້າລາວ" in title of doc 2
      const edlLao = await searchDocs('ໄຟຟ້າລາວ');
      expect(edlLao.map((r) => r.id)).toEqual([doc2Id]);
    });
  });

  describe('Document number search', () => {
    it('matches Lao text in documentNumber', async () => {
      const results = await searchDocs('ຟຟລ');
      expect(results.map((r) => r.id)).toEqual([doc1Id]);
    });

    it('matches numeric and alphanumeric substrings in documentNumber', async () => {
      const results = await searchDocs('0456');
      expect(results.map((r) => r.id)).toEqual([doc2Id]);

      const legal = await searchDocs('LEGAL');
      expect(legal.map((r) => r.id)).toEqual([doc3Id]);
    });
  });

  describe('Case-insensitive English and mixed Lao/English search', () => {
    it('matches English case-insensitively', async () => {
      const lower = await searchDocs('regulations');
      expect(lower.map((r) => r.id)).toEqual([doc2Id]);

      const upper = await searchDocs('POWER PURCHASE');
      expect(upper.map((r) => r.id)).toEqual([doc3Id]);

      const acronym = await searchDocs('ppa');
      expect(acronym.map((r) => r.id)).toEqual([doc3Id]);
    });
  });

  describe('Short keywords (1-2 characters)', () => {
    it('correctly matches 1-2 character keywords even though trigram index requires >= 3 chars', async () => {
      // 2 Lao characters: "ຂໍ້"
      const resKhor = await searchDocs('ຂໍ້');
      const khorIds = resKhor.map((r) => r.id);
      expect(khorIds).toContain(doc1Id);
      expect(khorIds).toContain(doc3Id);

      // 2 English characters: "HR"
      const resHr = await searchDocs('HR');
      expect(resHr.map((r) => r.id)).toEqual([doc2Id]);

      // 2 English characters: "ED"
      const resEd = await searchDocs('ED');
      const edIds = resEd.map((r) => r.id);
      expect(edIds).toContain(doc2Id);
      expect(edIds).toContain(doc3Id);
    });
  });

  describe('Negative searches (no false positives)', () => {
    it('returns empty results when keyword is not present', async () => {
      const results = await searchDocs('ບໍ່ມີໃນລະບົບ');
      expect(results).toHaveLength(0);

      const noEnglish = await searchDocs('NONEXISTENT_WORD_XYZ');
      expect(noEnglish).toHaveLength(0);
    });
  });

  describe('PostgreSQL pg_trgm GIN index verification', () => {
    it('uses documents_title_trgm_idx via Bitmap Index Scan on Lao ILIKE queries', async () => {
      // Force PostgreSQL to use indexes rather than seq scan on small test table
      await prisma.$executeRawUnsafe('SET enable_seqscan = off;');
      try {
        const plan = await prisma.$queryRawUnsafe<
          Array<{ ['QUERY PLAN']: string }>
        >(
          `EXPLAIN SELECT id, title, document_number, summary
           FROM documents
           WHERE title ILIKE '%ຂໍ້ຕົກລົງ%';`,
        );

        const planText = plan.map((p) => p['QUERY PLAN']).join('\n');
        expect(planText).toMatch(/Bitmap (Index )?Scan/);
        expect(planText).toContain('documents_title_trgm_idx');
      } finally {
        await prisma.$executeRawUnsafe('SET enable_seqscan = on;');
      }
    });

    it('uses documents_number_trgm_idx on document_number ILIKE queries', async () => {
      await prisma.$executeRawUnsafe('SET enable_seqscan = off;');
      try {
        const plan = await prisma.$queryRawUnsafe<
          Array<{ ['QUERY PLAN']: string }>
        >(
          `EXPLAIN SELECT id, title, document_number, summary
           FROM documents
           WHERE document_number ILIKE '%ຟຟລ%';`,
        );

        const planText = plan.map((p) => p['QUERY PLAN']).join('\n');
        expect(planText).toMatch(/Bitmap (Index )?Scan/);
        expect(planText).toContain('documents_number_trgm_idx');
      } finally {
        await prisma.$executeRawUnsafe('SET enable_seqscan = on;');
      }
    });

    it('uses documents_summary_trgm_idx on summary ILIKE queries', async () => {
      await prisma.$executeRawUnsafe('SET enable_seqscan = off;');
      try {
        const plan = await prisma.$queryRawUnsafe<
          Array<{ ['QUERY PLAN']: string }>
        >(
          `EXPLAIN SELECT id, title, document_number, summary
           FROM documents
           WHERE summary ILIKE '%ຈັດເກັບ%';`,
        );

        const planText = plan.map((p) => p['QUERY PLAN']).join('\n');
        expect(planText).toMatch(/Bitmap (Index )?Scan/);
        expect(planText).toContain('documents_summary_trgm_idx');
      } finally {
        await prisma.$executeRawUnsafe('SET enable_seqscan = on;');
      }
    });
  });
});
