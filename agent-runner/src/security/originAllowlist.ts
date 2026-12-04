const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

export function getAllowedOrigins(): Set<string> {
  const raw = process.env.CORS_ALLOWED_ORIGINS;
  if (!raw || !raw.trim()) {
    return new Set(DEFAULT_ALLOWED_ORIGINS);
  }
  const origins = raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0 && entry !== '*');

  return new Set(origins.length > 0 ? origins : DEFAULT_ALLOWED_ORIGINS);
}

export function isOriginAllowed(
  origin: string | undefined,
  allowMissingOrigin: boolean = true
): boolean {
  if (!origin) {
    return allowMissingOrigin;
  }
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedOrigins().has(normalized);
}
