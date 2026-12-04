"use client";

import { useMemo } from "react";
import { encodeQr } from "@/lib/samagri/qr";

/** A QR code drawn client side from `value` (no network, no library). Falls back to nothing if it cannot fit. */
export function QrCode({
  value,
  label,
  size = 192,
  className,
}: {
  value: string;
  label: string;
  size?: number;
  className?: string;
}) {
  const drawn = useMemo(() => {
    try {
      const matrix = encodeQr(value);
      const quiet = 4;
      const parts: string[] = [];
      matrix.forEach((row, y) =>
        row.forEach((dark, x) => {
          if (dark) parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
        }),
      );
      return { total: matrix.length + quiet * 2, d: parts.join("") };
    } catch {
      return null;
    }
  }, [value]);
  if (!drawn) return null;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${drawn.total} ${drawn.total}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={drawn.total} height={drawn.total} fill="#fff" />
      <path d={drawn.d} fill="#000" />
    </svg>
  );
}
