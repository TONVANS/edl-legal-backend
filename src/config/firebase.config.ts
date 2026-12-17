import { Logger } from '@nestjs/common';
import { App, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import * as fs from 'fs';
import * as path from 'path';

const logger = new Logger('FirebaseConfig');

/**
 * Normalizes a PEM private key loaded from environment variables:
 * strips matching surrounding quotes (e.g. Docker env_file) and converts
 * escaped `\n` sequences into real newlines.
 */
export function normalizeFirebasePrivateKey(raw: string): string {
  return raw
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')
    .replace(/\\n/g, '\n');
}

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
      logger.log(
        `Initializing Firebase Admin SDK from service account file: ${resolvedPath}`,
      );
      return initializeApp({
        credential: cert(resolvedPath),
      });
    }
    logger.warn(
      `FIREBASE_SERVICE_ACCOUNT_PATH is set but file does not exist: ${resolvedPath}`,
    );
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    logger.log(
      `Initializing Firebase Admin SDK from env vars (projectId=${projectId}, clientEmail=${clientEmail})`,
    );
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: normalizeFirebasePrivateKey(privateKey),
      }),
    });
  }

  logger.warn(
    'Firebase Admin SDK not initialized: no valid service account file or FIREBASE_* env vars found',
  );
  return null;
}
