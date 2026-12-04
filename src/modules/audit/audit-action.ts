/** Audit action codes stored in `document_logs.action` (TOR §5.1). */
export const AuditAction = {
  // Employee (mobile)
  VIEW: 'VIEW',
  STREAM: 'STREAM',
  DOWNLOAD: 'DOWNLOAD',
  // Admin: documents
  CREATE: 'CREATE',
  UPDATE: 'UPDATE',
  PUBLISH: 'PUBLISH',
  SUPERSEDE: 'SUPERSEDE',
  DELETE: 'DELETE',
  // Admin: authentication
  LOGIN: 'LOGIN',
  LOGIN_FAILED: 'LOGIN_FAILED',
  LOGOUT: 'LOGOUT',
  TOKEN_REUSE: 'TOKEN_REUSE',
  // Admin: management
  USER_CREATE: 'USER_CREATE',
  USER_UPDATE: 'USER_UPDATE',
  CATEGORY_CREATE: 'CATEGORY_CREATE',
  CATEGORY_UPDATE: 'CATEGORY_UPDATE',
  PUSH_MANUAL: 'PUSH_MANUAL',
} as const;

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];
