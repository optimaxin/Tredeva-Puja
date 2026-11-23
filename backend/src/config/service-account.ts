export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Parses FIREBASE_SERVICE_ACCOUNT_JSON, which may be raw JSON or base64-encoded JSON
 * (base64 is easier to pass through env files and CI). Returns null when the value is not a
 * usable service account. Never includes the value in any error: it contains a private key.
 */
export function parseServiceAccount(raw: string): ServiceAccount | null {
  const text = raw.trim();
  const candidates = text.startsWith('{') ? [text] : [Buffer.from(text, 'base64').toString('utf8')];
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed !== 'object' || parsed === null) continue;
      const { project_id, client_email, private_key } = parsed as Record<string, unknown>;
      if (
        typeof project_id === 'string' &&
        project_id !== '' &&
        typeof client_email === 'string' &&
        client_email !== '' &&
        typeof private_key === 'string' &&
        private_key.includes('PRIVATE KEY')
      ) {
        return { project_id, client_email, private_key };
      }
    } catch {
      // fall through
    }
  }
  return null;
}
