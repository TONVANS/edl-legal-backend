import {
  ConfidentialityLevel,
  DocumentStatus,
  Prisma,
} from '../../generated/prisma/client';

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
      in: Object.freeze([
        ConfidentialityLevel.PUBLIC,
        ConfidentialityLevel.INTERNAL,
      ]) as ConfidentialityLevel[],
    }),
  });
