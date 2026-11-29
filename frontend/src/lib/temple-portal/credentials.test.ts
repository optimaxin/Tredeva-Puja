import { describe, expect, it } from "vitest";
import { buildTempleLoginUrl, buildTempleShareText } from "./credentials";

describe("buildTempleLoginUrl", () => {
  it("points at the temple portal sign-in of the locale", () => {
    expect(buildTempleLoginUrl("https://tredeva.example/", "hi")).toBe(
      "https://tredeva.example/hi/temple-portal/sign-in",
    );
  });
});

describe("buildTempleShareText", () => {
  const input = {
    name: "Asha",
    loginEmail: "asha@temple.example",
    temporaryPassword: "Tmp-Pass-123",
    loginUrl: "https://x.example/en/temple-portal/sign-in",
    templeName: "Kashi Temple",
  };
  it("names the temple, the login, the email and the one-time password in English", () => {
    const text = buildTempleShareText({ ...input, locale: "en" });
    expect(text).toContain("Namaste Asha");
    expect(text).toContain("temple portal account for Kashi Temple");
    expect(text).toContain(input.loginUrl);
    expect(text).toContain("Email: asha@temple.example");
    expect(text).toContain("Temporary password: Tmp-Pass-123");
    expect(text).toContain("new password");
  });
  it("in Hindi, and leaves the email line out when there is none (a reset)", () => {
    const text = buildTempleShareText({ ...input, loginEmail: "", locale: "hi" });
    expect(text).toContain("नमस्ते Asha");
    expect(text).toContain("Kashi Temple");
    expect(text).toContain("अस्थायी पासवर्ड: Tmp-Pass-123");
    expect(text).not.toContain("ईमेल:");
  });
});
