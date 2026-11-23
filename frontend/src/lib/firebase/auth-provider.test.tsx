import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./auth-provider";
import { FIREBASE_ENV_NAMES } from "./config";

function Probe() {
  const { user, loading, enabled } = useAuth();
  return (
    <p data-testid="state">
      {String(enabled)}|{String(loading)}|{user ? "user" : "anon"}
    </p>
  );
}

afterEach(() => vi.unstubAllEnvs());

describe("AuthProvider with Firebase env missing", () => {
  it("renders children, is disabled, not loading, and has no user", async () => {
    for (const name of FIREBASE_ENV_NAMES) vi.stubEnv(name, "");
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("state")).toHaveTextContent("false|false|anon"),
    );
  });

  it("signOut and getIdToken are safe no-ops", async () => {
    for (const name of FIREBASE_ENV_NAMES) vi.stubEnv(name, "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await expect(result.current.signOut()).resolves.toBeUndefined();
    await expect(result.current.getIdToken()).resolves.toBeNull();
  });

  it("useAuth throws outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
  });
});
