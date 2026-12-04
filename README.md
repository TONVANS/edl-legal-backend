# EDL Legal Documents Backend (`edl-legal-backend`)

The backend API service for Electricite du Laos (EDL) Legal & Internal Regulations Management Portal and Employee Mobile App.

Built with **NestJS 11**, **TypeScript**, **PostgreSQL**, **Prisma ORM**, and **Firebase Cloud Messaging (FCM)**.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Dual Authentication Model](#dual-authentication-model)
- [Document Lifecycle & Security](#document-lifecycle--security)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Available Scripts](#available-scripts)
- [Minting Dev Employee Tokens](#minting-dev-employee-tokens)
- [API Documentation (Swagger)](#api-documentation-swagger)
- [Testing](#testing)

---

## Architecture Overview

The system is organized into modular NestJS domain packages:

```
src/
├── common/                  # Guards, decorators, interceptors, filters, utilities
│   ├── decorators/          # @CurrentUser(), @Roles()
│   ├── filters/             # HttpExceptionFilter, PrismaClientExceptionFilter
│   ├── guards/              # AdminJwtGuard, EmployeeJwtGuard, RolesGuard
│   ├── interceptors/        # Logging, TransformInterceptor (BigInt serialization)
│   └── utils/               # Pagination, Lao text sanitization, request metadata
├── config/                  # Validated Joi configurations (app, database, auth, storage, firebase)
├── generated/prisma/        # Type-safe Prisma Client code
├── modules/
│   ├── admin-users/         # Admin account management and RBAC
│   ├── audit/               # Immutable audit logging engine (async flushed)
│   ├── auth/                # Dual auth strategies (Admin HS256 & Employee federated)
│   ├── bookmarks/           # Employee document bookmarks with visibility filtering
│   ├── categories/          # Hierarchical document categories and types
│   ├── documents/           # Document CRUD, PDF upload, publish/versioning lifecycle, stats
│   ├── employees/           # Device synchronization & FCM topic subscription
│   ├── health/              # Health check endpoint (/api/v1/health)
│   ├── mobile/              # Employee mobile read, search, stream, and download
│   ├── notifications/       # FCM push dispatch, history, and publish hooks
│   ├── prisma/              # Database access service with soft-delete extensions
│   └── storage/             # Abstract storage engine (Local disk & MinIO/S3 driver)
└── main.ts                  # Application bootstrap and Swagger setup
```

---

## Dual Authentication Model

The backend operates two distinct, isolated authentication realms:

### 1. Admin & Legal Officer Portal (`AdminJwtGuard`)
- **Token Type:** HS256 JWT issued and verified internally by this backend.
- **Delivery:** Dual transport via `httpOnly`, `SameSite=Strict` cookies and `Authorization: Bearer <token>` headers.
- **Credentials:** Username and password hashed using **Argon2id**.
- **Roles (RBAC):** `ADMIN` and `OFFICER`.
- **Sessions:** Stateful refresh token rotation with database persistence and immediate revocation capability.

### 2. Employee Mobile App (`EmployeeJwtGuard`)
- **Token Type:** Federated JWT issued by the EDL Core corporate identity service.
- **Verification Modes:**
  - **Production (Preferred):** RS256/ES256 via dynamic `EDL_CORE_JWKS_URL` or static `EDL_CORE_JWT_PUBLIC_KEY`.
  - **Development:** HS256 via shared `EDL_CORE_JWT_SECRET`.
- **Anti-Spoofing & JIT Sync:** Identity is **never** accepted from request bodies. When an employee accesses mobile endpoints with a valid token, their profile (`employeeId`, `fullName`, `department`, `branch`, `email`, `phone`) is automatically synchronized (Just-In-Time) into the local `Employee` database.

---

## Document Lifecycle & Security

### Lifecycle States
```
[ Upload PDF ] ──> DRAFT ──(Publish)──> PUBLISHED ──(New Revision Published)──> SUPERSEDED
                     │                      │                                      │
                     └──────────────────────┴──────(Soft Delete / Trash)───────────┘
```
1. **DRAFT:** Newly created documents (or draft revisions) with uploaded PDF files. Only visible in the Admin Portal.
2. **PUBLISHED:** Active regulations (at most one per series). Pushed to employees via FCM (`all_employees` topic) when `PUBLIC`.
3. **SUPERSEDED:** Replaced by a newer published version of the same series. Still visible for reference and version history.
4. **Soft Delete:** Retains the database record (marked with `deletedAt`) for audit history; the stored PDF is deleted. Reusing `documentNumber` returns HTTP 409 Conflict.

### Confidentiality & Mobile Isolation
Documents carry a confidentiality classification:
- `PUBLIC`: Accessible and searchable by mobile app users and general employees once published.
- `INTERNAL`: Restricted strictly to authorized admin personnel (not visible on mobile and never broadcast).

> **Security Guarantee:** All mobile endpoints (`/api/v1/mobile/*`) enforce `MOBILE_VISIBLE_DOCUMENT_WHERE`:
> - `status IN ('PUBLISHED', 'SUPERSEDED')` (with default listings narrowed to `PUBLISHED`)
> - `isDeleted = false`
> - `confidentiality = 'PUBLIC'`
>
> Any request by an employee attempting to access a Draft, Deleted, or Internal document immediately returns `404 Not Found` (never leaking document existence).

### Inline Streaming & Byte-Range Support
- Documents support HTTP 206 Partial Content via `Range: bytes=start-end` headers.
- Allows mobile PDF viewers to stream large PDFs without waiting for full downloads.
- `VIEW` and `STREAM` audit entries are recorded without polluting logs on sub-chunk requests.

### Storage Drivers
- **Local Driver:** Recommended for development (`STORAGE_DRIVER=local`). Saves PDFs to an absolute path specified by `STORAGE_LOCAL_ROOT`.
- **S3 / MinIO Driver:** Recommended for production (`STORAGE_DRIVER=s3`). Supports custom endpoints, MinIO, AWS S3, and optional AES256 server-side encryption (`S3_SSE=AES256`).

---

## Prerequisites

- **Node.js:** v20+ LTS or v22+
- **Package Manager:** `pnpm` (v9+)
- **PostgreSQL:** v15+ or v16+
  - Must have the `pg_trgm` extension installed.
  - Database collation/ctype **must not** be `C` or `POSIX` (required for Lao full-text substring search). Run `pnpm db:check-locale` to verify.

---

## Getting Started

### 1. Clone & Install Dependencies
```bash
git clone <repository-url>
cd edl-legal-backend
pnpm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your database and security credentials:
```bash
cp .env.example .env
```
*(On Windows PowerShell: `Copy-Item .env.example .env`)*

### 3. Verify Database Locale & Run Migrations
```bash
# Verify database UTF-8 encoding & non-C collation
pnpm db:check-locale

# Run Prisma database migrations
pnpm db:migrate

# Seed default categories and initial administrator account
pnpm db:seed
```

### 4. Start the Development Server
```bash
pnpm start:dev
```
The server will start at `http://localhost:4000` (or the configured `PORT`).

---

## Environment Variables

| Variable | Description | Default / Example |
| :--- | :--- | :--- |
| `NODE_ENV` | Runtime environment (`development`, `test`, `production`) | `development` |
| `PORT` | HTTP port for the application | `4000` |
| `CORS_ORIGINS` | Comma-separated list of allowed CORS origins | `http://localhost:3000` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@localhost:5432/hr_legal_db?schema=public` |
| `JWT_ADMIN_SECRET` | HS256 secret for Admin portal (min 32 characters) | *Required* |
| `JWT_ADMIN_ACCESS_TTL` | Access token lifespan for admin (capped to the session end) | `8h` |
| `ADMIN_SESSION_TTL` | Absolute admin session lifespan; refresh tokens never extend it | `8h` |
| `COOKIE_SECURE` | Set `true` to require HTTPS for auth cookies | `false` (in dev) |
| `EDL_CORE_JWT_ISSUER` | Expected issuer (`iss`) for employee tokens | `edl-core-dev` |
| `EDL_CORE_JWT_AUDIENCE` | Expected audience (`aud`) for employee tokens | `edms` |
| `EDL_CORE_JWKS_URL` | URL to fetch JWKS public keys (Production) | *(optional)* |
| `EDL_CORE_JWT_PUBLIC_KEY`| Static RS256/ES256 public PEM | *(optional)* |
| `EDL_CORE_JWT_SECRET` | Shared HS256 secret for employee dev tokens | *(dev only)* |
| `STORAGE_DRIVER` | Document storage driver (`local` or `s3`) | `local` |
| `STORAGE_LOCAL_ROOT` | Absolute path on disk for local storage | `D:/EDMS/uploads` |
| `S3_ENDPOINT` | MinIO or S3 endpoint URL | `http://10.0.0.3:9000` |
| `S3_BUCKET` | S3 bucket name | `edl-legal-docs` |
| `MINIO_ACCESS_KEY` | MinIO / S3 access key | *(if s3)* |
| `MINIO_SECRET_KEY` | MinIO / S3 secret key | *(if s3)* |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Path to Firebase service account JSON | `credentials/service-account.json` |
| `FCM_DRY_RUN` | Validate notification payloads without sending | `true` (outside prod) |

---

## Available Scripts

- `pnpm start:dev`: Start NestJS in watch mode.
- `pnpm build`: Generate Prisma client and compile TypeScript to `dist/`.
- `pnpm lint`: Run ESLint and apply automatic fixes.
- `pnpm test`: Execute all unit tests (`*.spec.ts`).
- `pnpm test:e2e`: Deploy test migrations and run full end-to-end integration tests against the test database.
- `pnpm db:migrate`: Apply Prisma migrations in development mode.
- `pnpm db:seed`: Seed document categories and the initial admin user.
- `pnpm db:check-locale`: Validate database encoding and collation for Lao search support.
- `pnpm dev:employee-token`: Generate a signed employee test token for testing mobile endpoints.

---

## Minting Dev Employee Tokens

During development, you can generate valid employee JWTs for API testing using the built-in CLI utility:

```bash
pnpm dev:employee-token --employeeId=EDL-9901 --fullName="Somphone Keomany" --department="Legal Affairs" --branch="HQ"
```

### Options:
- `--employeeId`: Corporate employee ID (default: `EDL-0001`)
- `--fullName`: Full name (default: `Test Employee`)
- `--department`: Department name (default: `HR`)
- `--branch`: Office branch (default: `HQ`)
- `--email`: Employee email address
- `--phone`: Mobile phone number
- `--expiresIn`: Token expiry string (e.g. `12h`, `7d`, `30m`)

The script outputs only the raw JWT string, suitable for passing to `curl` or Postman:
```bash
TOKEN=$(pnpm dev:employee-token --employeeId=EDL-0042)
curl -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/v1/mobile/documents
```

---

## API Documentation (Swagger)

Interactive OpenAPI / Swagger documentation is available out of the box:

- **Swagger UI URL:** `http://localhost:4000/api/docs`
- **JSON Specification:** `http://localhost:4000/api/docs-json`

### Authentication in Swagger UI:
Click the **Authorize** button at the top right to authenticate:
1. **`admin` scheme:** Paste your admin JWT access token.
2. **`employee` scheme:** Paste your employee JWT (from `pnpm dev:employee-token`).

---

## Testing

### Unit Tests
```bash
pnpm test
```
Runs 29 test suites covering business logic, DTO validation, storage drivers, and token verification.

### End-to-End Tests
Ensure your `.env.test` file is configured with a dedicated PostgreSQL test database:
```bash
pnpm test:e2e
```
Executes complete e2e test suites covering admin login, document CRUD, PDF upload & streaming, Lao search verification, device FCM sync, and mobile document browsing & bookmarks.
