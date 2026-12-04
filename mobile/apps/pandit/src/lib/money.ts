/** Integer paise to a rupee string for the earnings page. Never uses floats for the arithmetic. */
export function formatPaise(paise: number, locale: "hi" | "en" = "hi"): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  // Indian digit grouping: 12,34,567
  const s = String(rupees);
  const grouped = s.length > 3 ? `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${s.slice(-3)}` : s;
  const body = `₹${grouped}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
  void locale; // Same digits in both languages: payouts are reconciled against bank statements in ASCII digits.
  return neg ? `-${body}` : body;
}
