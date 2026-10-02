import { App, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Initializes the Firebase Admin SDK if not already initialized.
 * Reads credentials from FIREBASE_SERVICE_ACCOUNT_PATH (if present and exists)
 * or from FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.
 * Returns the initialized app or null if credentials are not configured.
 */
export function initFirebaseAdmin(): App | null {
  if (getApps().length > 0) {
    return getApp();
  }

  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (serviceAccountPath) {
    const resolvedPath = path.isAbsolute(serviceAccountPath)
      ? serviceAccountPath
      : path.resolve(process.cwd(), serviceAccountPath);

    if (fs.existsSync(resolvedPath)) {
      return initializeApp({
        credential: cert(resolvedPath),
      });
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, '\n'),
      }),
    });
  }

  return null;
}
