import { AdminRole } from '../../generated/prisma/client';

/** Shape of `req.user` after `AdminJwtGuard` (role is read from the DB). */
export interface AuthenticatedAdmin {
  id: string;
  username: string;
  fullName: string;
  role: AdminRole;
}

export interface AdminJwtPayload {
  sub: string;
  role: AdminRole;
  typ: 'admin';
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
}

export interface AdminProfile {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: AdminRole;
}

/** What AuthService hands to the controller (which maps it to the response + cookies). */
export interface AuthSession {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  /** Absolute end of the login (ADMIN_SESSION_TTL); also the refresh token expiry. */
  sessionExpiresAt: Date;
  user: AdminProfile;
}
