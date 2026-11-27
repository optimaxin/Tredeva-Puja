import { describe, expect, it } from "vitest";
import {
  DEFAULT_AFTER_SIGN_IN,
  panditSignInHref,
  safeNextPath,
  signInHref,
} from "./safe-redirect";

describe("safeNextPath", () => {
  it("accepts same-origin relative paths, keeping the query", () => {
    expect(safeNextPath("/account")).toBe("/account");
    expect(safeNextPath("/account/addresses")).toBe("/account/addresses");
    expect(safeNextPath("/pujas?city=delhi&x=1")).toBe("/pujas?city=delhi&x=1");
    expect(safeNextPath("/")).toBe("/");
  });

  it("drops the fragment", () => {
    expect(safeNextPath("/account#top")).toBe("/account");
  });

  it("strips a leading locale because the router adds it", () => {
    expect(safeNextPath("/hi/account")).toBe("/account");
    expect(safeNextPath("/en")).toBe("/");
  });

  it.each([
    "//evil.test",
    "//evil.test/path",
    "/\\evil.test",
    "\\\\evil.test",
    "/\\/evil.test",
    "https://evil.test",
    "http://evil.test/account",
    "javascript:alert(1)",
    "data:text/html,<script>1</script>",
    "evil.test/account",
    "account",
    "",
    "   ",
    "/%2F/evil.test",
    "/%2f/evil.test",
    "/%5Cevil.test",
    "/account\nSet-Cookie: x=1",
    "/account\r\n",
    "/\t/evil.test",
    "\t//evil.test",
  ])("rejects %j", (value) => {
    expect(safeNextPath(value)).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("rejects non-strings and absurdly long values", () => {
    expect(safeNextPath(null)).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath(undefined)).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath(`/${"a".repeat(3000)}`)).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("never sends people back to the sign-in page (redirect loop)", () => {
    expect(safeNextPath("/sign-in")).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath("/hi/sign-in?next=/account")).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("uses a custom fallback", () => {
    expect(safeNextPath("//evil.test", "/")).toBe("/");
    expect(safeNextPath(null, "")).toBe("");
  });

  it("does not treat a path whose segment merely starts with the locale as prefixed", () => {
    expect(safeNextPath("/english")).toBe("/english");
  });
});

describe("signInHref", () => {
  it("builds a sign-in URL that carries an encoded, validated next path", () => {
    expect(signInHref("/account/family")).toBe("/sign-in?next=%2Faccount%2Ffamily");
    expect(signInHref("/pujas?a=1&b=2")).toBe("/sign-in?next=%2Fpujas%3Fa%3D1%26b%3D2");
  });

  it("omits next when it is missing or unsafe", () => {
    expect(signInHref()).toBe("/sign-in");
    expect(signInHref("//evil.test")).toBe("/sign-in");
    expect(signInHref("/sign-in")).toBe("/sign-in");
  });
});

describe("pandit login path", () => {
  it("is never a valid next destination (it would loop)", () => {
    expect(safeNextPath("/pandit/sign-in")).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath("/hi/pandit/sign-in?next=/pandit")).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath("/pandit/sign-in", "/pandit")).toBe("/pandit");
  });

  it("still allows the rest of the portal", () => {
    expect(safeNextPath("/pandit/training")).toBe("/pandit/training");
    expect(safeNextPath("/en/pandit/bank")).toBe("/pandit/bank");
  });

  it("builds a pandit login URL that carries an encoded, validated next path", () => {
    expect(panditSignInHref("/pandit/training")).toBe(
      "/pandit/sign-in?next=%2Fpandit%2Ftraining",
    );
    expect(panditSignInHref()).toBe("/pandit/sign-in");
    expect(panditSignInHref("//evil.test")).toBe("/pandit/sign-in");
    expect(panditSignInHref("/pandit/sign-in")).toBe("/pandit/sign-in");
  });
});
