# Document Versioning

For backend and Web Admin (Phase 4) developers. Mobile behaviour is in `MOBILE_INTEGRATION_GUIDE.md` §5.4.

Added 2026-10-04, outside the original TOR, at the request of the HR/legal owner: regulations are revised
(typically yearly), and the earlier version and its PDF must be kept so that employees can compare old and new.

## Decisions (from the product owner)

1. A revision is a **new document with a new `documentNumber`**. `documentNumber` stays globally unique.
2. The latest published version is **ມີຜົນບັງຄັບໃຊ້** (`PUBLISHED`); earlier ones become **ຖືກລົບລ້າງ** (`SUPERSEDED`).
3. The switch happens **when the new version is published**, not on its `effectiveDate`.
4. Mobile employees can open superseded versions.
5. A change summary is optional (the legal team does not always write one).
6. A revision push uses the title `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: <new number>`.

## Data model

| Column | Meaning |
|---|---|
| `series_id` | Shared by every version of one regulation. Set to the id of version 1 by the API. |
| `version_no` | 1, 2, 3, … within the series. `UNIQUE (series_id, version_no)`. Never reused, even after a delete. |
| `change_summary` | Optional free text: what changed compared with the previous version. |
| `status` | New value `SUPERSEDED`. |

The partial unique index `documents_one_published_per_series_idx` (on `series_id`, where `status = 'PUBLISHED'`
and `deleted_at IS NULL`) allows **at most one version in force per series**. It lives only in the migration
SQL, because Prisma cannot express partial indexes, and `prisma migrate diff` reports no drift.

Migration `20261004090000_document_versioning` makes every existing document version 1 of its own series.

## Status rules

| From | Action | To |
|---|---|---|
| `DRAFT` | publish | `PUBLISHED` |
| `PUBLISHED` | a newer version of the series is published | `SUPERSEDED` (automatic) |
| `PUBLISHED`, `SUPERSEDED` | archive | `ARCHIVED` |
| `ARCHIVED`, `SUPERSEDED` | publish (only if no newer version is in force) | `PUBLISHED` |

- **Publish** (DRAFT, ARCHIVED or SUPERSEDED → PUBLISHED): in one transaction, every older `PUBLISHED`
  version of the series becomes `SUPERSEDED` (audited as `SUPERSEDE` with `supersededBy`). Refused with
  `409` while a **newer** version is in force.
- **Restore**: if a new version was published by mistake, archive it, then publish the old version again.
- **Archive** (PUBLISHED or SUPERSEDED → ARCHIVED): withdraws the version from employees. It does **not**
  restore the previous version automatically.
- **Replace PDF** (`PATCH` with a file): **DRAFT only**. Once a document has been published, its PDF is the
  legal record of that version (`409` otherwise). Metadata, including `changeSummary`, can still be corrected.
- **Soft delete**: the row is kept (with `deletedAt`) and its PDF is deleted from storage, whatever the status.

## Admin API

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/v1/documents/:id/revisions` | Multipart. `:id` must be the version in force. Required: `documentNumber`, `effectiveDate`, `file`. Optional: `changeSummary` and any create field. Unspecified fields are copied from the source, except `expiryDate` (none) and `typeId` (cleared when `categoryId` changes). Creates a `DRAFT`. `409` if the source is not `PUBLISHED`, a draft revision already exists in the series, or the number is taken. |
| `GET` | `/api/v1/documents/:id/versions` | Every non-deleted version of the series, any status, newest first. `:id` can be any version. |
| `PATCH` | `/api/v1/documents/:id` | Accepts `changeSummary`. File replacement only on `DRAFT`. |
| `GET` | `/api/v1/admin/stats` | `totals.superseded` added. |

Document responses now include `seriesId`, `versionNo` and `changeSummary`.

**Suggested admin UI (Phase 4):** a "ສ້າງສະບັບປັບປຸງ" (create revision) action on a published document, which
opens the create form pre-filled from the source; a "versions" tab on the detail page; and a two-pane PDF
compare view using the existing `/documents/:id/stream` preview.

## Push notifications

The FCM publish hook now sends only on a **first publication** (from `DRAFT`). Re-publishing an archived
document or restoring a superseded one sends nothing; admins can still use `POST /api/v1/notifications/send`.

| Version | Title | Body | Extra `data` |
|---|---|---|---|
| 1 | `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: <number>` | `<title>` | `type: NEW` |
| > 1 | `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: <number>` | `<title> (ແທນສະບັບ <previous number>)` | `type: REVISION`, `previousDocumentId`, `previousDocNumber` |

"Previous" is the nearest earlier version that was in force (`PUBLISHED`/`SUPERSEDED`). When it is
CONFIDENTIAL or SECRET, the previous fields and the "(ແທນສະບັບ …)" part are left out. Manual sends use the
same format.

## Not done / open points

- **No automatic switch on `effectiveDate`** (decision 3). If HR publishes a revision before it takes
  effect, the old version shows as ຖືກລົບລ້າງ early. To change this later, compute the status from dates.
- **No text diff.** Comparison is by viewing the two PDFs side by side.
- **The TOR is not updated.** This document is the addendum; fold it into the TOR when it is next revised.
