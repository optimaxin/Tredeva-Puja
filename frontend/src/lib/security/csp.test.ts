import { afterEach, describe, expect, it, vi } from "vitest";
import { contentSecurityPolicy, cspHeaderName } from "./csp";

afterEach(() => vi.unstubAllEnvs());

describe("csp", () => {
  it("is report-only by default and enforcing with CSP_ENFORCE=true", () => {
    expect(cspHeaderName()).toBe("Content-Security-Policy-Report-Only");
    vi.stubEnv("CSP_ENFORCE", "true");
    expect(cspHeaderName()).toBe("Content-Security-Policy");
    vi.stubEnv("CSP_ENFORCE", "1");
    expect(cspHeaderName()).toBe("Content-Security-Policy-Report-Only");
  });

  it("locks down objects, framing, base and forms", () => {
    const p = contentSecurityPolicy(false);
    for (const d of [
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "default-src 'self'",
    ])
      expect(p).toContain(d);
  });

  it("allows eval and localhost only in dev", () => {
    expect(contentSecurityPolicy(false)).not.toContain("'unsafe-eval'");
    expect(contentSecurityPolicy(false)).not.toContain("http://localhost:*");
    expect(contentSecurityPolicy(true)).toContain("'unsafe-eval'");
  });

  it("allows the configured API origin for connect-src, with a ws variant", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.com");
    const p = contentSecurityPolicy(false);
    expect(p).toContain("https://api.example.com");
    expect(p).toContain("wss://api.example.com");
  });

  it("appends the report-uri when configured", () => {
    vi.stubEnv("CSP_REPORT_URI", "https://r.example.com/csp");
    expect(contentSecurityPolicy(false)).toContain(
      "report-uri https://r.example.com/csp",
    );
  });

  it("allows blob media, and the library CDN and Cloudflare Stream hosts only when opted in", () => {
    const off = contentSecurityPolicy(false);
    expect(off).toContain("media-src 'self' blob:");
    expect(off).not.toContain("cloudflarestream.com");
    vi.stubEnv("NEXT_PUBLIC_LIBRARY_CDN_URL", "https://cdn.example.com/some/path");
    vi.stubEnv("NEXT_PUBLIC_LIBRARY_STREAM_ENABLED", "true");
    const on = contentSecurityPolicy(false);
    expect(on).toMatch(
      /media-src [^;]*https:\/\/cdn\.example\.com[^;]*https:\/\/\*\.cloudflarestream\.com/,
    );
    expect(on).toMatch(/connect-src [^;]*https:\/\/cdn\.example\.com/);
    expect(on).not.toContain("/some/path");
  });
});
