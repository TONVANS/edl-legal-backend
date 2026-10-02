const UNIT_SECONDS: Record<string, number> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
};

/** Accepts `900`, `30s`, `15m`, `2h`, `7d`; returns whole seconds. */
export function parseDurationSeconds(value: string | number): number {
  const match = /^(\d+)([smhd]?)$/.exec(String(value).trim());
  if (!match) {
    throw new Error(`Invalid duration "${value}" (expected e.g. 900, 15m, 2h)`);
  }
  return Number(match[1]) * UNIT_SECONDS[match[2] || 's'];
}
