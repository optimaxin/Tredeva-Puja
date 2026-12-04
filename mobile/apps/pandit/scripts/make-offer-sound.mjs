// Generates assets/sounds/offer.wav: a two-note temple-bell style chime (about 2.4 s, mono, 22.05 kHz, 16-bit).
// Placeholder audio synthesised here so the repo has no licensed sound; replace with a recorded bell if wanted.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rate = 22050;
const notes = [
  { f: 880, at: 0.0 },
  { f: 660, at: 0.45 },
  { f: 880, at: 1.2 },
  { f: 660, at: 1.65 },
];
const seconds = 2.4;
const n = Math.floor(rate * seconds);
const samples = new Float32Array(n);
for (const { f, at } of notes) {
  const start = Math.floor(at * rate);
  for (let i = 0; start + i < n; i++) {
    const t = i / rate;
    const env = Math.exp(-t * 5.5) * Math.min(1, t * 400);
    // fundamental + two bell-ish partials
    const v = Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 2.76 * t) + 0.25 * Math.sin(2 * Math.PI * f * 5.4 * t);
    samples[start + i] += env * v * 0.35;
  }
}
const pcm = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.max(-1, Math.min(1, samples[i])) * 32767, i * 2);
const header = Buffer.alloc(44);
header.write("RIFF", 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(pcm.length, 40);
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "sounds", "offer.wav");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, pcm]));
console.log("wrote", out, pcm.length + 44, "bytes");
