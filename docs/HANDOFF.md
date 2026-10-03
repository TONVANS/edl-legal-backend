# EDL Legal Backend — Handoff for the Next Coding Agent

> **Status as of 2026-10-02.**
> **Phases 1–3 Backend Implementation: 100% Code Complete.**
> All core backend tasks (Tasks 1 through 15) have been implemented, including mobile endpoints, streaming, bookmarks, and Swagger documentation.
> Read this document to resume, verify, commit, and proceed to subsequent phases.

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
- **Testing:** Jest unit tests (29 suites, 274 tests) & Supertest e2e tests (13 suites, 208+ tests)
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
| **14** | Mobile documents browsing, range streaming, attachment downloads, employee bookmarks | §2.3, §6.5 | **Implemented** (Staged) ✅ |
| **15** | Swagger OpenAPI annotations polish across all controllers, root `README.md` documentation | §3.2 | **Implemented** (Working tree) ✅ |

---

## 3. Current Working Tree & State

Run `git status` inside `D:\EDMS\edl-legal-backend`:

### Staged for Commit (Task 14):
- `src/app.module.ts`: Registered `MobileModule` and `BookmarksModule`.
- `src/modules/mobile/`:
  - `mobile.module.ts`
  - `mobile-documents.controller.ts`
  - `mobile-documents.service.ts`
  - `dto/search-mobile-documents.dto.ts`
  - `mobile-documents.service.spec.ts` (8 unit tests)
- `src/modules/bookmarks/`:
  - `bookmarks.module.ts`
  - `bookmarks.controller.ts`
  - `bookmarks.service.ts`
  - `dto/list-bookmarks-query.dto.ts`
  - `bookmarks.service.spec.ts` (5 unit tests)
- `test/mobile-documents.e2e-spec.ts` (9 comprehensive e2e tests)

### Unstaged Changes (Task 15):
- `src/modules/admin-users/admin-users.controller.ts`: Added `@ApiOperation` and response decorators.
- `src/modules/auth/auth.controller.ts`: Added Swagger decorators for `login`, `refresh`, `logout`, `me`, `changePassword`.
- `src/modules/categories/categories.controller.ts`: Added Swagger decorators for all endpoints.
- `src/modules/categories/document-types.controller.ts`: Added Swagger decorators for `update`, `remove`.
- `src/modules/categories/mobile-categories.controller.ts`: Added Swagger decorators for `list`.
- `src/modules/documents/admin-stats.controller.ts`: Added `@ApiOkResponse`.
- `src/modules/documents/documents.controller.ts`: Added missing `@ApiOperation` and response decorators.
- `src/modules/health/health.controller.ts`: Added Swagger decorators.
- `src/modules/notifications/notifications.controller.ts`: Added Swagger decorators.

### Untracked Files:
- `README.md`: Complete root project README.
- `docs/HANDOFF.md`: This file.

---

## 4. Verification Commands

Before taking any action, run the verification scripts from `D:\EDMS\edl-legal-backend`:

```powershell
# 1. Code quality & type safety
pnpm lint
pnpm build

# 2. Unit test suite (29 suites, 274 tests - takes ~5s)
pnpm test

# 3. End-to-end integration test suite (13 suites, 208+ tests - takes ~50s)
pnpm test:e2e
```

All commands must complete with exit code 0.

---

## 5. Next Steps for the Incoming Agent

### Immediate Action 1: Commit Tasks 14 and 15
1. Commit Task 14:
   ```powershell
   git commit -m "feat(mobile): add mobile documents search, byte-range streaming, download, and bookmarks

   - GET /api/v1/mobile/documents with keyword pg_trgm search, category/year filters, and bookmark flags
   - GET /api/v1/mobile/documents/:id with atomic viewCount increment and VIEW audit
   - GET /api/v1/mobile/documents/:id/stream with 206 Partial Content range streaming and STREAM audit
   - GET /api/v1/mobile/documents/:id/download with attachment header, downloadCount increment, and DOWNLOAD audit
   - GET /api/v1/mobile/bookmarks listing only currently visible documents
   - POST /api/v1/mobile/bookmarks/:documentId and DELETE (idempotent)
   - Enforce MOBILE_VISIBLE_DOCUMENT_WHERE (PUBLISHED, not deleted, PUBLIC/INTERNAL) on all mobile routes
   - Add unit tests (13) and e2e integration tests (9)

   Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
   ```
2. Stage and commit Task 15:
   ```powershell
   git add README.md docs/HANDOFF.md src/modules/
   git commit -m "docs: polish swagger openapi annotations across controllers and add readme

   - Add @ApiOperation, @ApiOkResponse, @ApiCreatedResponse, @ApiNotFoundResponse across all domain controllers
   - Document both 'admin' and 'employee' bearer security schemes
   - Add root README.md covering architecture, dual auth model, setup, scripts, dev tokens, and Swagger UI

   Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
   ```

### Immediate Action 2: Whole-Branch Review
Review all changes across `19d1e20..HEAD`:
1. **Token Isolation:** Ensure `AdminJwtGuard` and `EmployeeJwtGuard` are strictly segregated. Employee tokens cannot access `/api/v1/admin/*` or `/api/v1/documents/*` (admin CRUD); admin tokens cannot access `/api/v1/mobile/*`.
2. **Confidentiality:** Confirm that `MOBILE_VISIBLE_DOCUMENT_WHERE` is applied on every single query in `mobile-documents.service.ts` and `bookmarks.service.ts`. CONFIDENTIAL and SECRET documents must never be returned to mobile clients.
3. **FCM Safety:** Verify that `notifications.service.ts` rejects any attempt to push non-published, confidential, or secret documents.
4. **Git Hygiene:** Verify that `.env`, `.env.test`, and `credentials/*.json` are not tracked by git (`git status --ignored`).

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
