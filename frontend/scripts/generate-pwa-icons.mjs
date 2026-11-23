#!/usr/bin/env node
/**
 * Renders the PWA icons for the pandit portal from src/app/icon.svg (run from frontend/):
 *
 *   node scripts/generate-pwa-icons.mjs
 *
 * Output (committed, so a deploy never needs sharp): public/icons/pandit-192.png,
 * pandit-512.png, and pandit-maskable-512.png. The maskable icon has the artwork inside the
 * central 70% on a full-bleed background, so Android can crop it to any shape.
 */
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(resolve(root, "src/app/icon.svg"));
const out = resolve(root, "public/icons");
mkdirSync(out, { recursive: true });

const BACKGROUND = "#0d0a2e";

const render = (size) =>
  sharp(svg, { density: Math.ceil((72 * size) / 64) * 2 })
    .resize(size, size)
    .png();

await render(192).toFile(resolve(out, "pandit-192.png"));
await render(512).toFile(resolve(out, "pandit-512.png"));

const inner = Math.round(512 * 0.7);
const art = await render(inner).toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: BACKGROUND } })
  .composite([{ input: art, gravity: "centre" }])
  .png()
  .toFile(resolve(out, "pandit-maskable-512.png"));

console.log("wrote public/icons/pandit-192.png, pandit-512.png, pandit-maskable-512.png");
