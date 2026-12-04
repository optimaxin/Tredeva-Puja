import { describe, expect, it } from "vitest";
import { labelHtml } from "./label";

const label = {
  unitId: "u1",
  code: "ABCDEFGHJKMN",
  payload: `TK1.ABCDEFGHJKMN.${"x".repeat(86)}`,
  status: "issued" as const,
  kit: { sku: "K1", nameEn: "Ganesh <kit>", nameHi: "गणेश किट" },
  pickupPoint: { name: "Store & Co", city: "Varanasi" },
  issuedAt: "2026-12-01T00:00:00.000Z",
};

describe("labelHtml", () => {
  it("escapes dynamic text and prints the QR, code, verify url and payload", () => {
    const html = labelHtml(label, "https://app.example", "en");
    expect(html).toContain("Ganesh &lt;kit&gt;");
    expect(html).toContain("Store &amp; Co, Varanasi");
    expect(html).toContain("https://app.example/en/verify/ABCDEFGHJKMN");
    expect(html).toContain("<svg");
    expect(html).toContain(label.payload);
    expect(html).not.toContain("<kit>");
  });
  it("uses the Hindi kit name in Hindi", () => {
    expect(labelHtml(label, "https://a", "hi")).toContain("गणेश किट");
  });
});
