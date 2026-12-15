import type { UnitLabel } from "@/lib/api/samagri";
import { qrSvg } from "./qr";

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * A self-contained printable label page: the QR, the kit name, the code, the verify URL and the
 * payload as text (the manual-entry fallback of the scan screen). Every dynamic value is escaped.
 */
export function labelHtml(label: UnitLabel, origin: string, locale: string): string {
  const name = label.kit ? (locale === "hi" ? label.kit.nameHi : label.kit.nameEn) : "";
  const where = label.pickupPoint
    ? `${label.pickupPoint.name}, ${label.pickupPoint.city}`
    : "";
  const url = `${origin}/${locale}/verify/${label.code}`;
  return `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><title>${escapeHtml(label.code)}</title>
<style>body{font-family:system-ui,sans-serif;margin:16px}.label{width:80mm;border:1px solid #000;padding:8px;text-align:center}
.code{font:700 18px/1.2 monospace;letter-spacing:.15em}.small{font:10px/1.3 monospace;word-break:break-all;margin-top:6px}
h1{font-size:14px;margin:4px 0}p{margin:2px 0;font-size:11px}</style></head><body><div class="label">
<h1>${escapeHtml(name)}</h1>${qrSvg(label.payload, { scale: 4 })}
<p class="code">${escapeHtml(label.code)}</p><p>${escapeHtml(where)}</p><p>${escapeHtml(url)}</p>
<p class="small">${escapeHtml(label.payload)}</p></div></body></html>`;
}

/** Opens the label in a new window and prints it. Returns false when the browser blocked the window. */
export function printLabel(label: UnitLabel, origin: string, locale: string): boolean {
  const w = window.open("", "_blank", "width=420,height=560");
  if (!w) return false;
  w.document.open();
  w.document.write(labelHtml(label, origin, locale));
  w.document.close();
  w.focus();
  w.print();
  return true;
}
