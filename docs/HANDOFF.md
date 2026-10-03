# EDL Legal Backend — Handoff for the Next Coding Agent

> **Status as of 2026-10-03.**
> **Phases 1–3 Backend: complete, committed and reviewed.** Tasks 1–15 are committed and the
> whole-branch security review (§5) is done, with two fixes committed. The working tree is clean.
> Next up is Phase 4 (HR Web Admin portal).

---

## 1. Project Overview & Authorities

The backend service for the **EDL Legal & Internal Regulations Management Portal and Mobile App**. It serves:
- The HR Web Admin portal (Phase 4, Next.js).
- The existing EDL Mobile Check-in application (Phase 5).

| Item | Location |
|---|---|
| **Spec (Binding Authority)** | `D:\EDMS\terms_of_reference_tor.md` (TOR) |
| **Backend Repository** | `D:\EDMS\edl-legal-backend` |
| **Git Branch** | `feat/backend-phase-1-3` (base commit `19d1e20` on `main`) |
| **Firebase Service Account** | `D:\EDMS\notifications-34d5e-firebase-adminsdk-fbsvc-98da0f419d.json` (local reference only; never commit) |
| **Project Documentation** | `D:\EDMS\edl-legal-backend\README.md` |

### Tech Stack
- **Framework:** NestJS 11 (CommonJS mode for Jest compatibility) & TypeScript strict
- **Database & ORM:** PostgreSQL 17 / 16 (UTF-8, non-C/POSIX collation) with `pg_trgm`, Prisma **7.10** with `@prisma/adapter-pg`
- **Package Manager & Runtime:** pnpm 10, Node.js 20+ / 24
- **Testing:** Jest unit tests (29 suites, 275 tests) & Supertest e2e tests (13 suites, 210 tests)
- **Push Notifications:** Firebase Cloud Messaging (`firebase-admin`)
- **Storage:** Pluggable `StorageService` (Local disk driver & S3 / MinIO driver with optional AES256 SSE)

---

## 2. Completed Scope Summary (Tasks 1 – 15)

| # | Task & Description | TOR Ref | Status & Commit |
|---|---|---|---|
| **1** | NestJS scaffold, config + Joi, `configureApp`, `HttpExceptionFilter`, `TransformInterceptor`, Swagger setup, `/api/v1/health` | §3.1, §3.2 | `c798ea4` ✅ |
| **2** | Prisma 7 schema, migrations, trigram indexes, CHECK constraints, seed, e2e infrastructure, locale check | §5.1, §5.2 | `3c20ba0` ✅ |
| **3** | Global `AuditService`, admin JWT auth, refresh-token rotation, reuse detection, login rate throttling | §4.1, §4.3 | `b29eb45` ✅ |
| **4** | Federated employee JWT auth (resource server), JWKS / PEM / HS256 verification, JIT employee sync | §4.2, §4.4 | `40b8260` ✅ |
| **5** | Admin user management (`/api/v1/admin/users`), last-admin protection, self-service password change | §4.1 | `b720670`, `bcdb3a3`, `affe3e7` ✅ |
| **7** | Storage module (Local & S3 drivers), `assertValidPdf` magic-bytes check, `sanitizeFileName`, `parseRange` | §5.3 | `d41cde3` ✅ |
| **8** | Document categories and sub-types CRUD, `GET /api/v1/mobile/categories`, `MOBILE_VISIBLE_DOCUMENT_WHERE` | §2.1, §6.5 | `f8136b7` ✅ |
| **9** | Admin documents API: upload, CRUD, `pg_trgm` ILIKE search, preview stream (206 Range), admin stats | §2.2, §2.5 | `ba90d80`, `54a4f5a` ✅ |
| **10** | Publish & archive status transitions, Multer upload limits, date validation, publish hook seam | §2.2, §5.4 | `e32ac1e`, `b68be84` ✅ |
| **11** | Lao full-text search acceptance suite, tone marks/vowels tests, `EXPLAIN` query plan verification | §2.2 items 3–5 | `7ab497b` ✅ |
| **12** | Firebase Cloud Messaging integration, auto-broadcast on publish, notification history, manual push | §2.4, §6.1–6.3 | `0bb1493` ✅ |
| **13** | Mobile device sync (`POST /api/v1/mobile/sync-device`), FCM topic subscription (`all_employees`) | §6.4 | `fdb275c` ✅ |
| **14** | Mobile documents browsing, range streaming, attachment downloads, employee bookmarks | §2.3, §6.5 | `177082c` ✅ |
| **15** | Swagger OpenAPI annotations polish across all controllers, root `README.md` documentation | §3.2 | `3428a2e` ✅ |
| **R** | Whole-branch review fixes: mobile search visibility composed as AND clause; publish hook no longer broadcasts CONFIDENTIAL/SECRET | §2.1, §6.5.1 | `6b9e736`, `02f7a1f` ✅ |

---

## 3. Current Working Tree & State

Clean. All work is committed on `feat/backend-phase-1-3` (not pushed, not merged).

### Whole-branch review results (2026-10-03, `19d1e20..HEAD`)
1. **Token isolation: OK.** Admin tokens are HS256 with `JWT_ADMIN_SECRET`, audience `edms-admin` and `typ: admin`.
   The employee strategy uses a separate key source and rejects `typ: admin`. Joi config refuses
   `EDL_CORE_JWT_SECRET === JWT_ADMIN_SECRET`. Every controller has the correct guard.
2. **Confidentiality: OK after fix `6b9e736`.** Every mobile and bookmark query applies
   `MOBILE_VISIBLE_DOCUMENT_WHERE`. Mobile search used to assign `where.OR` onto the spread
   fragment, which would silently drop any future `OR` in the rule. It is now an `AND` of clauses.
3. **FCM safety: bug fixed in `02f7a1f`.** `manualSend` already refused classified documents, but
   the auto-broadcast on publish pushed the title and number of CONFIDENTIAL/SECRET documents to `all_employees`.
   `FcmDocumentPublishHook` now skips any level outside `MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS`.
4. **Git hygiene: OK.** `.env`, `.env.test` and `credentials/` are ignored and untracked.

### Known issue
- `test/admin-users.e2e-spec.ts` failed once in 5 full `pnpm test:e2e` runs and passed in 3 isolated runs.
  The failure was not reproduced, so its message wasn't captured. Investigate if it recurs.

---

## 4. Verification Commands

Before taking any action, run the verification scripts from `D:\EDMS\edl-legal-backend`:

```powershell
# 1. Code quality & type safety
pnpm lint
pnpm build

# 2. Unit test suite (29 suites, 275 tests - takes ~5s)
pnpm test

# 3. End-to-end integration test suite (13 suites, 210 tests - takes ~50s)
pnpm test:e2e
```

All commands must complete with exit code 0.

---

## 5. Next Steps for the Incoming Agent

### Immediate Actions
1. Decide integration: open a PR from `feat/backend-phase-1-3` to `main`, or merge locally.
2. Start Phase 4 (below). It is a separate Next.js project, so agree on the location and design first.

### Next Project Phases (Roadmap)
1. **Phase 4 — HR Web Admin Portal (Frontend):**
   - Technology: Next.js (App Router), Tailwind CSS / modern component library.
   - Modules: Authentication & session management, Dashboard & stats, Document CRUD & PDF upload, Categories & Types management, User management & RBAC, Notification dispatch & history.
2. **Phase 5 — Mobile App Integration:**
   - Integrate endpoints with the existing EDL Mobile Check-in application.
   - Contract verification for device sync (`POST /api/v1/mobile/sync-device`), document list/detail, PDF inline streaming, offline caching, and bookmarks.
3. **Phase 6 — Production Deployment & DevOps:**
   - Dockerfile & Docker Compose setup.
   - Nginx reverse proxy with TLS termination.
   - Production MinIO / S3 setup with bucket policies.
   - PostgreSQL production backup and migration pipeline.
