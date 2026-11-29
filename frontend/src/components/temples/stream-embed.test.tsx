import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { TempleBookingView } from "@/lib/temples/types";
import { RecordingLink, StreamEmbed } from "./stream-embed";

const booking = (over: Partial<TempleBookingView> = {}): TempleBookingView => ({
  id: "b1",
  reference: "TB-ABC123",
  status: "confirmed",
  viewingMode: "live",
  temple: {
    id: "t1",
    slug: "kashi",
    name: "Kashi Temple",
    nameHi: null,
    city: "Varanasi",
  },
  puja: { id: "p1", name: "Rudrabhishek", nameHi: null },
  slot: {
    id: "s1",
    startsAt: "2026-12-01T06:00:00.000Z",
    endsAt: "2026-12-01T07:00:00.000Z",
  },
  pricePaise: 150_000,
  sankalpNames: null,
  holdExpiresAt: null,
  streamUrl: null,
  recordingUrl: null,
  createdAt: "2026-11-25T05:00:00.000Z",
  ...over,
});
const url = "https://www.youtube.com/embed/abcDEF12345";
const during = new Date("2026-12-01T06:10:00.000Z");

describe("StreamEmbed gating", () => {
  it("embeds a sandboxed iframe only when the API returned an allowed streamUrl", () => {
    renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: url })}
        now={during}
        liveKitHost={null}
      />,
    );
    const frame = screen.getByTitle("Live stream of your puja") as HTMLIFrameElement;
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("src", url);
    const sandbox = frame.getAttribute("sandbox") ?? "";
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-top-navigation");
    expect(sandbox).not.toContain("allow-popups");
    expect(sandbox).not.toContain("allow-forms");
    expect(frame).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    expect(screen.queryByTestId("stream-pending")).toBeNull();
  });

  it("renders no iframe and a friendly 'appears 30 minutes before' state when there is no streamUrl", () => {
    const before = new Date("2026-12-01T04:00:00.000Z");
    const { container } = renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: null })}
        now={before}
        liveKitHost={null}
      />,
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByTestId("stream-pending")).toHaveTextContent(
      "The stream link appears 30 minutes before",
    );
    expect(screen.getByTestId("stream-pending")).toHaveTextContent(
      "Come back to this page 30 minutes before",
    );
  });

  it("tells the booker the temple has not shared the link yet once the window is open without one", () => {
    const { container } = renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: null })}
        now={during}
        liveKitHost={null}
      />,
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByTestId("stream-pending")).toHaveTextContent(
      "has not shared the stream link yet",
    );
  });

  it("says the stream has ended long after the puja, with no frame", () => {
    const { container } = renderWithIntl(
      <StreamEmbed
        booking={booking()}
        now={new Date("2026-12-02T00:00:00.000Z")}
        liveKitHost={null}
      />,
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByTestId("stream-pending")).toHaveTextContent(
      "The stream has ended",
    );
  });

  it.each([
    ["an http link", "http://www.youtube.com/embed/abcDEF12345"],
    ["a watch page", "https://www.youtube.com/watch?v=abcDEF12345"],
    ["another host", "https://evil.example/embed/abcDEF12345"],
    ["a look-alike host", "https://www.youtube.com.evil.example/embed/abcDEF12345"],
    ["a script URL", "javascript:alert(1)"],
  ])("never frames %s even if the API sent it", (_label, bad) => {
    const { container } = renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: bad })}
        now={during}
        liveKitHost={null}
      />,
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByTestId("stream-pending")).toBeInTheDocument();
  });

  it("renders nothing for an in-person, recording or unpaid booking, even with a streamUrl", () => {
    for (const over of [
      { viewingMode: "in_person" as const },
      { viewingMode: "recording" as const },
      { status: "held" as const },
      { status: "refunded" as const },
    ]) {
      const { container, unmount } = renderWithIntl(
        <StreamEmbed
          booking={booking({ ...over, streamUrl: url })}
          now={during}
          liveKitHost={null}
        />,
      );
      expect(container.querySelector("iframe"), JSON.stringify(over)).toBeNull();
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("allows the configured LiveKit host only", () => {
    const live = "https://live.example.org/room/x";
    const ok = renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: live })}
        now={during}
        liveKitHost="live.example.org"
      />,
    );
    expect(ok.container.querySelector("iframe")).not.toBeNull();
    ok.unmount();
    const no = renderWithIntl(
      <StreamEmbed
        booking={booking({ streamUrl: live })}
        now={during}
        liveKitHost={null}
      />,
    );
    expect(no.container.querySelector("iframe")).toBeNull();
  });
});

describe("RecordingLink", () => {
  it("shows a plain link in recording mode and never an iframe", () => {
    const { container } = renderWithIntl(
      <RecordingLink
        booking={booking({
          viewingMode: "recording",
          recordingUrl: "https://example.org/r.mp4",
        })}
      />,
    );
    const link = screen.getByRole("link", { name: /Watch the recording/ });
    expect(link).toHaveAttribute("href", "https://example.org/r.mp4");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(container.querySelector("iframe")).toBeNull();
  });
  it("waits quietly without a recording link, and is absent for other modes", () => {
    renderWithIntl(<RecordingLink booking={booking({ viewingMode: "recording" })} />);
    expect(screen.getByTestId("recording")).toHaveTextContent(
      "The recording will appear here",
    );
  });

  it("renders nothing for a live booking", () => {
    const { container } = renderWithIntl(
      <RecordingLink
        booking={booking({
          viewingMode: "live",
          recordingUrl: "https://example.org/r.mp4",
        })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
