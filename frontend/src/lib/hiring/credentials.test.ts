import { describe, expect, it } from "vitest";
import { buildLoginUrl, buildShareText } from "./credentials";

const base = {
  name: "Ravi",
  loginEmail: "ravi@example.com",
  temporaryPassword: "Temp-pass-9876",
  loginUrl: "https://app.example/en/sign-in",
};

describe("share text", () => {
  it("includes the login, email and password in English", () => {
    const text = buildShareText({ ...base, locale: "en" });
    expect(text).toContain("Namaste Ravi,");
    expect(text).toContain("Login: https://app.example/en/sign-in");
    expect(text).toContain("Email: ravi@example.com");
    expect(text).toContain("Temporary password: Temp-pass-9876");
    expect(text).toMatch(/set a new password/i);
  });

  it("is available in Hindi and works without a name", () => {
    const text = buildShareText({ ...base, name: null, locale: "hi" });
    expect(text.startsWith("नमस्ते,")).toBe(true);
    expect(text).toContain("Temp-pass-9876");
    expect(text).toContain("ravi@example.com");
  });
});

describe("login url", () => {
  it("builds a locale sign-in link that returns to the pandit portal", () => {
    expect(buildLoginUrl("https://app.example/", "hi")).toBe(
      "https://app.example/hi/sign-in?next=%2Fpandit",
    );
  });
});
