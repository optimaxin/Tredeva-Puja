/** Money display. Amounts are integer paise everywhere; Indian digit grouping, whole rupees unless paise exist. */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

export function formatMoney(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const fraction = rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`;
  return `${safe < 0 ? "-" : ""}₹${groupIndian(String(rupees))}${fraction}`;
}

export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(2))}%`;
}
