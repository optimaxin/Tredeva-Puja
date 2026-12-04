/**
 * Prints a fresh Ed25519 kit-signing keypair to STDOUT only (nothing is written to disk or the repo):
 *   npx tsx scripts/generate-kit-keypair.ts
 * Put KIT_SIGNING_PRIVATE_KEY in the backend's secret store (Render env) and KIT_SIGNING_PUBLIC_KEY wherever kits are
 * verified. Both values are base64-wrapped PEM so they fit on one env line.
 */
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const b64 = (pem: string | Buffer) => Buffer.from(pem).toString('base64');
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
const pub = publicKey.export({ type: 'spki', format: 'pem' });

process.stdout.write(
  [
    '# Ed25519 kit signing keypair (keep the private key secret; it is shown once)',
    `KIT_SIGNING_PRIVATE_KEY=${b64(priv)}`,
    `KIT_SIGNING_PUBLIC_KEY=${b64(pub)}`,
    '',
  ].join('\n'),
);
