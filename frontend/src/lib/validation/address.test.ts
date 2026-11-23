import { describe, expect, it } from "vitest";
import {
  emptyAddressForm,
  parseCoordinate,
  roundCoordinate,
  toAddressInput,
  validateAddressForm,
  type AddressFormValues,
} from "./address";

const valid: AddressFormValues = {
  label: "Home",
  line1: "12 Temple Road",
  line2: "",
  landmark: "",
  city: "Varanasi",
  state: "Uttar Pradesh",
  pincode: "221001",
  latitude: "",
  longitude: "",
  isDefault: false,
};
const check = (over: Partial<AddressFormValues>) =>
  validateAddressForm({ ...valid, ...over });

describe("validateAddressForm", () => {
  it("accepts a complete address with no pin", () => {
    expect(check({})).toEqual({});
  });

  it("requires label, line1 and pincode, and a chosen state and city", () => {
    expect(validateAddressForm(emptyAddressForm())).toEqual({
      label: "required",
      line1: "required",
      city: "pickCity",
      state: "pickState",
      pincode: "required",
    });
    expect(check({ label: "   " }).label).toBe("required");
  });

  it("enforces the contract length limits", () => {
    expect(check({ label: "x".repeat(41) }).label).toBe("tooLong");
    expect(check({ label: "x".repeat(40) }).label).toBeUndefined();
    expect(check({ line1: "x".repeat(201) }).line1).toBe("tooLong");
    expect(check({ line2: "x".repeat(201) }).line2).toBe("tooLong");
    expect(check({ landmark: "x".repeat(121) }).landmark).toBe("tooLong");
  });

  it("only accepts a state from the list of states and union territories", () => {
    expect(check({ state: "Maharashtra" }).state).toBeUndefined();
    expect(check({ state: "Ladakh" }).state).toBeUndefined();
    expect(check({ state: "MH" }).state).toBe("pickState"); // free text is not a choice
    expect(check({ state: "maharashtra" }).state).toBe("pickState");
    expect(check({ state: "" }).state).toBe("pickState");
  });

  it("checks the state and city against what the PIN code lookup returned", () => {
    const ctx = { pincodeState: "Maharashtra", cityOptions: ["Camp", "Pune"] };
    expect(
      validateAddressForm({ ...valid, state: "Maharashtra", city: "Pune" }, ctx),
    ).toEqual({});
    expect(
      validateAddressForm({ ...valid, state: "Kerala", city: "Pune" }, ctx).state,
    ).toBe("stateMismatch");
    expect(
      validateAddressForm({ ...valid, state: "Maharashtra", city: "Varanasi" }, ctx).city,
    ).toBe("cityNotInList");
    // Without lookup data (offline), any non-empty selection passes this check.
    expect(check({ city: "Varanasi" }).city).toBeUndefined();
  });

  it("validates the pincode with /^[1-9][0-9]{5}$/", () => {
    for (const bad of ["012345", "12345", "1234567", "12345a", "000000"]) {
      expect(check({ pincode: bad }).pincode, bad).toBe("pincode");
    }
    expect(check({ pincode: "110001" }).pincode).toBeUndefined();
    expect(check({ pincode: " 110001 " }).pincode).toBeUndefined();
  });

  it("requires latitude and longitude together", () => {
    expect(check({ latitude: "28.6" }).longitude).toBe("coordinatesPair");
    expect(check({ longitude: "77.2" }).latitude).toBe("coordinatesPair");
    expect(check({ latitude: "28.6", longitude: "77.2" })).toEqual({});
  });

  it("validates coordinate ranges and format", () => {
    expect(check({ latitude: "90", longitude: "180" })).toEqual({});
    expect(check({ latitude: "-90", longitude: "-180" })).toEqual({});
    expect(check({ latitude: "90.0001", longitude: "10" }).latitude).toBe("latitude");
    expect(check({ latitude: "10", longitude: "180.5" }).longitude).toBe("longitude");
    expect(check({ latitude: "abc", longitude: "10" }).latitude).toBe("latitude");
    expect(check({ latitude: "1e3", longitude: "10" }).latitude).toBe("latitude");
    expect(check({ latitude: "10", longitude: "NaN" }).longitude).toBe("longitude");
  });
});

describe("toAddressInput", () => {
  it("trims, nulls empty optionals and parses coordinates", () => {
    expect(
      toAddressInput({
        ...valid,
        label: " Home ",
        line2: "  ",
        landmark: " Near temple ",
        latitude: "25.3176",
        longitude: " 82.9739 ",
        isDefault: true,
      }),
    ).toEqual({
      label: "Home",
      line1: "12 Temple Road",
      line2: null,
      landmark: "Near temple",
      city: "Varanasi",
      state: "Uttar Pradesh",
      pincode: "221001",
      latitude: 25.3176,
      longitude: 82.9739,
      isDefault: true,
    });
  });

  it("sends null coordinates when there is no pin", () => {
    const input = toAddressInput(valid);
    expect(input.latitude).toBeNull();
    expect(input.longitude).toBeNull();
  });
});

describe("coordinates", () => {
  it("parseCoordinate accepts plain decimals only", () => {
    expect(parseCoordinate("12.5")).toBe(12.5);
    expect(parseCoordinate("-0.25")).toBe(-0.25);
    expect(parseCoordinate(".5")).toBe(0.5);
    expect(parseCoordinate("")).toBeNull();
    expect(parseCoordinate("1,5")).toBeNull();
    expect(parseCoordinate("0x10")).toBeNull();
  });
  it("roundCoordinate keeps 6 decimals", () => {
    expect(roundCoordinate(28.61389123456)).toBe("28.613891");
    expect(roundCoordinate(77)).toBe("77");
  });
});
