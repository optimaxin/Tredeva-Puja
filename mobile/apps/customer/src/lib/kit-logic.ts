/** Kit verification input rules, from frontend/src/lib/api/samagri.ts (the QR payload is `TK1.<code>.<signature>`). */
export const KIT_CODE_RE = /^[A-HJ-NP-Z2-9]{12}$/;

/** `TK1.<12-char code>.<base64url signature>`: the QR payload (backend kit-signing). */
export function parseKitPayload(payload: string): { code: string; signature: string } | null {
  const m = /^TK1\.([A-HJ-NP-Z2-9]{12})\.([A-Za-z0-9_-]{86})$/.exec(payload.trim());
  return m ? { code: m[1]!, signature: m[2]! } : null;
}

/** The code to look up: from a full QR payload, else the text as typed (the API answers "not valid" for anything unknown). */
export function lookupCode(input: string): string {
  const text = input.trim();
  return parseKitPayload(text)?.code ?? text;
}
