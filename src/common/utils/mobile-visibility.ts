import {
  ConfidentialityLevel,
  DocumentStatus,
  Prisma,
} from '../../generated/prisma/client';

/** Confidentiality levels employees may ever see (TOR §2.1, §6.5.1). */
export const MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS: readonly ConfidentialityLevel[] =
  Object.freeze([ConfidentialityLevel.PUBLIC, ConfidentialityLevel.INTERNAL]);

/**
 * Mobile visibility rule (TOR §6.5.1): a document is visible to employees only
 * when it is PUBLISHED, not soft-deleted and PUBLIC or INTERNAL. Every mobile
 * query must include this fragment.
 */
export const MOBILE_VISIBLE_DOCUMENT_WHERE: Prisma.DocumentWhereInput =
  Object.freeze({
    status: DocumentStatus.PUBLISHED,
    deletedAt: null,
    confidentialityLevel: Object.freeze({
      in: MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS as ConfidentialityLevel[],
    }),
  });
