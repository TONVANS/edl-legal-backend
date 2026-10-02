import type { IncomingHttpHeaders } from 'http';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

const MAX_IP_LENGTH = 45; // column width of document_logs.ip_address

/** Client ip (Express `trust proxy` is already configured) and user agent. */
export function getRequestMeta(req: {
  ip?: string;
  headers: IncomingHttpHeaders;
}): RequestMeta {
  const userAgent = req.headers['user-agent'];
  return {
    ipAddress: req.ip ? req.ip.slice(0, MAX_IP_LENGTH) : undefined,
    userAgent: typeof userAgent === 'string' ? userAgent : undefined,
  };
}
