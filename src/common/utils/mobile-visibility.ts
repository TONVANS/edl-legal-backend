import {
  ConfidentialityLevel,
  DocumentStatus,
  Prisma,
} from '../../generated/prisma/client';

/** Confidentiality levels employees/mobile may ever see: PUBLIC only (INTERNAL is admin-only). */
export const MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS: readonly ConfidentialityLevel[] =
  Object.freeze([ConfidentialityLevel.PUBLIC]);

/** Statuses employees may open: in force, or replaced by a newer version. */
export const MOBILE_VISIBLE_STATUSES: readonly DocumentStatus[] = Object.freeze(
  [DocumentStatus.PUBLISHED, DocumentStatus.SUPERSEDED],
);

/**
 * Mobile visibility rule: a document is visible on mobile / general users
 * only when it is PUBLISHED or SUPERSEDED, not soft-deleted and PUBLIC.
 * Every mobile query must include this fragment (or MOBILE_CURRENT_DOCUMENT_WHERE,
 * which narrows it).
 */
export const MOBILE_VISIBLE_DOCUMENT_WHERE: Prisma.DocumentWhereInput =
  Object.freeze({
    status: Object.freeze({
      in: MOBILE_VISIBLE_STATUSES as DocumentStatus[],
    }),
    deletedAt: null,
    confidentialityLevel: Object.freeze({
      in: MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS as ConfidentialityLevel[],
    }),
  });

/** Visible and in force (PUBLISHED): default listings and category counts. */
export const MOBILE_CURRENT_DOCUMENT_WHERE: Prisma.DocumentWhereInput =
  Object.freeze({
    ...MOBILE_VISIBLE_DOCUMENT_WHERE,
    status: DocumentStatus.PUBLISHED,
  });
