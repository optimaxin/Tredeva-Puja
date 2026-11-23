import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: null as { currentUser: unknown; languageCode?: string } | null,
  verifierClear: vi.fn(),
  verifierArgs: [] as unknown[][],
  linkWithPhoneNumber: vi.fn(),
  signInWithPhoneNumber: vi.fn(),
  confirm: vi.fn(),
  getIdToken: vi.fn(),
}));

vi.mock("./client", () => ({ getFirebaseAuth: async () => h.auth }));
vi.mock("firebase/auth", () => ({
  RecaptchaVerifier: class {
    constructor(...args: unknown[]) {
      h.verifierArgs.push(args);
    }
    clear() {
      h.verifierClear();
    }
  },
  linkWithPhoneNumber: h.linkWithPhoneNumber,
  signInWithPhoneNumber: h.signInWithPhoneNumber,
}));

import { mapAuthError } from "./auth-errors";
import { startPhoneLink, startPhoneSignIn } from "./sign-in";

let user: { uid: string; getIdToken: typeof h.getIdToken };

beforeEach(() => {
  h.verifierClear.mockReset();
  h.verifierArgs.length = 0;
  h.confirm.mockReset().mockResolvedValue({});
  h.getIdToken.mockReset().mockResolvedValue("fresh-token");
  user = { uid: "u1", getIdToken: h.getIdToken };
  h.auth = { currentUser: user };
  h.linkWithPhoneNumber.mockReset().mockResolvedValue({ confirm: h.confirm });
  h.signInWithPhoneNumber.mockReset().mockResolvedValue({ confirm: h.confirm });
});

describe("startPhoneLink", () => {
  it("links the phone to the signed-in user with an invisible reCAPTCHA in a fresh child", async () => {
    const container = document.createElement("div");
    container.appendChild(document.createElement("span")); // stale widget
    await startPhoneLink("+919876543210", container, "hi");

    expect(h.linkWithPhoneNumber).toHaveBeenCalledTimes(1);
    const [linkedUser, phone, verifier] = h.linkWithPhoneNumber.mock.calls[0];
    expect(linkedUser).toBe(user);
    expect(phone).toBe("+919876543210");
    expect(verifier).toBeDefined();
    expect(h.signInWithPhoneNumber).not.toHaveBeenCalled();

    expect(h.verifierArgs[0][2]).toEqual({ size: "invisible" });
    expect(container.children).toHaveLength(1);
    expect(container.contains(h.verifierArgs[0][1] as Node)).toBe(true);
    expect(h.auth?.languageCode).toBe("hi");
  });

  it("throws a clear error, without touching reCAPTCHA, when nobody is signed in", async () => {
    h.auth = { currentUser: null };
    const error = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(mapAuthError(error, "link")).toBe("notSignedIn");
    expect(h.linkWithPhoneNumber).not.toHaveBeenCalled();
    expect(h.verifierArgs).toHaveLength(0);
  });

  it("throws auth-unavailable when Firebase is not configured", async () => {
    h.auth = null;
    await expect(
      startPhoneLink("+919876543210", document.createElement("div")),
    ).rejects.toThrow("auth-unavailable");
  });

  it("confirm(code) completes the link, THEN force-refreshes the ID token", async () => {
    const order: string[] = [];
    h.confirm.mockImplementation(async () => void order.push("confirm"));
    h.getIdToken.mockImplementation(async () => void order.push("getIdToken"));
    const challenge = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    );
    expect(h.getIdToken).not.toHaveBeenCalled();
    await challenge.confirm("123456");
    expect(h.confirm).toHaveBeenCalledWith("123456");
    expect(h.getIdToken).toHaveBeenCalledWith(true);
    expect(order).toEqual(["confirm", "getIdToken"]);
  });

  it("does not refresh the token when the code is wrong, and rethrows the Firebase error", async () => {
    h.confirm.mockRejectedValue({ code: "auth/invalid-verification-code" });
    const challenge = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    );
    const error = await challenge.confirm("000000").catch((e: unknown) => e);
    expect(mapAuthError(error, "link")).toBe("invalidCode");
    expect(h.getIdToken).not.toHaveBeenCalled();
  });

  it("does not fail the link when only the token refresh fails (verifyPhone refreshes again)", async () => {
    h.getIdToken.mockRejectedValue({ code: "auth/network-request-failed" });
    const challenge = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    );
    await expect(challenge.confirm("123456")).resolves.toBeUndefined();
  });

  it("disposes the reCAPTCHA and rethrows when sending the code fails", async () => {
    h.linkWithPhoneNumber.mockRejectedValue({ code: "auth/credential-already-in-use" });
    const error = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    ).catch((e: unknown) => e);
    expect(mapAuthError(error, "link")).toBe("numberInUse");
    expect(h.verifierClear).toHaveBeenCalledTimes(1);
  });

  it("dispose() clears the widget once and tolerates repeat calls", async () => {
    const challenge = await startPhoneLink(
      "+919876543210",
      document.createElement("div"),
    );
    challenge.dispose();
    challenge.dispose();
    expect(h.verifierClear).toHaveBeenCalledTimes(1);
  });
});

describe("startPhoneSignIn (shared reCAPTCHA helper still works)", () => {
  it("signs in with the number and does not touch the current user", async () => {
    const challenge = await startPhoneSignIn(
      "+919876543210",
      document.createElement("div"),
      "en",
    );
    expect(h.signInWithPhoneNumber).toHaveBeenCalledWith(
      h.auth,
      "+919876543210",
      expect.anything(),
    );
    await challenge.confirm("123456");
    expect(h.confirm).toHaveBeenCalledWith("123456");
    expect(h.getIdToken).not.toHaveBeenCalled();
    expect(h.linkWithPhoneNumber).not.toHaveBeenCalled();
  });
});
