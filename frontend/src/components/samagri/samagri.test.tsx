import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { SamagriKitCard } from "./kit-card";
import { KitScanView } from "./kit-scan-view";
import { VerifyView } from "./verify-view";

const payload = `TK1.ABCDEFGHJKMN.${"A".repeat(86)}`;
const kit = {
  name: "Ganesh kit",
  nameEn: "Ganesh kit",
  nameHi: "गणेश किट",
  items: [{ nameEn: "Roli", nameHi: "रोली", qty: 2, unit: "pack" }],
};
const result = (over = {}) => ({
  alreadyCollected: false,
  unit: { id: "u1", code: "ABCDEFGHJKMN", status: "picked_up", pickedUpAt: null },
  kit,
  ...over,
});

describe("KitScanView", () => {
  it("falls back to manual entry when the browser cannot scan, validates the format, and scans", async () => {
    const api = { scan: vi.fn().mockResolvedValue(result()) };
    renderWithIntl(<KitScanView bookingId="b1" api={api} cameraSupported={false} />);
    expect(screen.getByTestId("no-camera")).toBeInTheDocument();
    expect(screen.queryByTestId("camera-card")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Kit code/), "hello");
    await userEvent.click(screen.getByRole("button", { name: "Collect kit" }));
    expect(await screen.findByText(/does not look like a kit code/)).toBeInTheDocument();
    expect(api.scan).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText(/Kit code/));
    await userEvent.type(screen.getByLabelText(/Kit code/), ` ${payload} `);
    await userEvent.click(screen.getByRole("button", { name: "Collect kit" }));
    await waitFor(() =>
      expect(api.scan).toHaveBeenCalledWith({ payload, bookingId: "b1" }),
    );
    expect(await screen.findByTestId("scan-result")).toHaveTextContent("Kit collected");
    expect(screen.getByTestId("scan-result")).toHaveTextContent("Roli");
  });

  it("explains a kit that was already taken", async () => {
    const api = {
      scan: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 409, code: "KIT_ALREADY_TAKEN", message: "x" }),
        ),
    };
    renderWithIntl(<KitScanView bookingId="b1" api={api} cameraSupported={false} />);
    await userEvent.type(screen.getByLabelText(/Kit code/), payload);
    await userEvent.click(screen.getByRole("button", { name: "Collect kit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already been collected");
  });
});

describe("KitScanView camera", () => {
  const realDetector = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  afterEach(() => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = realDetector;
    vi.useRealTimers();
  });

  it("reads a QR with BarcodeDetector, stops the camera and submits the payload", async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = class {
      detect = vi.fn().mockResolvedValue([{ rawValue: payload }]);
    };
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
      configurable: true,
      get: () => 4,
    });
    const api = { scan: vi.fn().mockResolvedValue(result()) };
    renderWithIntl(<KitScanView bookingId="b1" api={api} cameraSupported />);
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    await waitFor(
      () => expect(api.scan).toHaveBeenCalledWith({ payload, bookingId: "b1" }),
      { timeout: 3000 },
    );
    expect(stop).toHaveBeenCalled();
    expect(await screen.findByTestId("scan-result")).toBeInTheDocument();
    await act(async () => undefined);
  });

  it("tells the pandit when camera access is denied", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi
          .fn()
          .mockRejectedValue(new DOMException("no", "NotAllowedError")),
      },
    });
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = class {
      detect = vi.fn();
    };
    renderWithIntl(
      <KitScanView bookingId="b1" api={{ scan: vi.fn() }} cameraSupported />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    expect(await screen.findByText(/Camera access was blocked/)).toBeInTheDocument();
    expect(screen.getByTestId("manual-card")).toBeInTheDocument();
  });
});

describe("VerifyView", () => {
  it("shows the kit for a valid code and looks up by the bare code when given a full payload", async () => {
    const api = {
      verify: vi
        .fn()
        .mockResolvedValue({
          valid: true,
          data: {
            status: "VALID",
            kit,
            pickupPoint: { city: "Varanasi" },
            issuedAt: "2026-12-01T00:00:00Z",
          },
        }),
    };
    renderWithIntl(<VerifyView code={payload} api={api} />);
    expect(await screen.findByTestId("verify-valid")).toHaveTextContent("Ganesh kit");
    expect(screen.getByTestId("verify-valid")).toHaveTextContent("Varanasi");
    expect(api.verify).toHaveBeenCalledWith("ABCDEFGHJKMN");
  });
  it("shows one neutral answer for anything invalid", async () => {
    renderWithIntl(
      <VerifyView
        code="NOPE"
        api={{ verify: vi.fn().mockResolvedValue({ valid: false }) }}
      />,
    );
    expect(await screen.findByTestId("verify-invalid")).toHaveTextContent(
      "Not a valid kit",
    );
  });
});

describe("SamagriKitCard", () => {
  it("shows the status and the items", () => {
    renderWithIntl(<SamagriKitCard kit={{ ...kit, status: "pending" }} />);
    expect(screen.getByTestId("samagri-kit")).toHaveTextContent("To be collected");
    expect(screen.getByTestId("samagri-kit")).toHaveTextContent("Roli");
    expect(screen.getByTestId("samagri-kit")).toHaveTextContent("2 pack");
  });
});
