import { beforeEach, describe, expect, it } from "vitest";
import {
  clearStoredHiring,
  HIRING_STORAGE_KEY,
  loadStoredHiring,
  resetHiringMemoryForTests,
  saveStoredHiring,
} from "./token-store";

const value = { id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "tok" };

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
    removeItem: (k: string) => {
      delete data[k];
    },
  };
}

const blocked = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

beforeEach(() => resetHiringMemoryForTests());

describe("hiring token store", () => {
  it("round-trips through storage", () => {
    const s = fakeStorage();
    expect(saveStoredHiring(value, s)).toBe(true);
    expect(JSON.parse(s.data[HIRING_STORAGE_KEY])).toEqual(value);
    expect(loadStoredHiring(s)).toEqual(value);
  });

  it("returns null when nothing is stored", () => {
    expect(loadStoredHiring(fakeStorage())).toBeNull();
  });

  it("ignores corrupt or incomplete values", () => {
    for (const raw of ["not json", "{}", JSON.stringify({ ...value, accessToken: "" })]) {
      expect(loadStoredHiring(fakeStorage({ [HIRING_STORAGE_KEY]: raw }))).toBeNull();
    }
  });

  it("keeps working for this tab when storage is blocked, and says it was not saved", () => {
    expect(saveStoredHiring(value, blocked)).toBe(false);
    expect(loadStoredHiring(blocked)).toEqual(value);
  });

  it("clears both storage and the in-memory copy", () => {
    const s = fakeStorage();
    saveStoredHiring(value, s);
    clearStoredHiring(s);
    expect(loadStoredHiring(s)).toBeNull();
    expect(() => clearStoredHiring(blocked)).not.toThrow();
  });
});
