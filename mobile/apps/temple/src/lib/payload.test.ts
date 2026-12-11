import { describe, expect, it } from "vitest";
import { payloadRows } from "./payload";

describe("payloadRows", () => {
  it("orders known fields first and types money, numbers and modes", () => {
    const rows = payloadRows({
      description: "A fine temple",
      pricePaise: 150_000,
      capacity: 40,
      viewingModes: ["live", "recording"],
      name: "Rudrabhishek",
    });
    expect(rows.map((r) => r.key)).toEqual([
      "name",
      "pricePaise",
      "capacity",
      "viewingModes",
      "description",
    ]);
    expect(rows[1]!.value).toEqual({ type: "money", paise: 150_000 });
    expect(rows[2]!.value).toEqual({ type: "number", value: 40 });
    expect(rows[3]!.value).toEqual({ type: "modes", modes: ["live", "recording"] });
  });
  it("a null amount means the devotee chooses (custom range)", () => {
    const rows = payloadRows({ amountPaise: null, minPaise: 1000, maxPaise: 5000 });
    expect(rows[0]).toEqual({ key: "amountPaise", value: { type: "custom" } });
    expect(rows.map((r) => r.key)).toEqual(["amountPaise", "minPaise", "maxPaise"]);
  });
  it("still shows a field this client does not know, as text, and skips blanks and objects", () => {
    const rows = payloadRows({
      futureField: "hello",
      empty: "  ",
      nested: { a: 1 },
      flag: true,
    });
    expect(rows).toEqual([
      { key: "futureField", value: { type: "text", text: "hello" } },
      { key: "flag", value: { type: "text", text: "true" } },
    ]);
  });
  it("is empty for a missing payload", () => {
    expect(payloadRows(undefined)).toEqual([]);
    expect(payloadRows({})).toEqual([]);
  });
});
