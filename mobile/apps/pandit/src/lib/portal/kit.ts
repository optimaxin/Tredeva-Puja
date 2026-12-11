/** `TK1.<12-char code>.<base64url signature>`: the kit QR payload (port of parseKitPayload in lib/api/samagri.ts). */
export function parseKitPayload(payload: string): { code: string; signature: string } | null {
  const m = /^TK1\.([A-HJ-NP-Z2-9]{12})\.([A-Za-z0-9_-]{86})$/.exec(payload.trim());
  return m ? { code: m[1]!, signature: m[2]! } : null;
}
