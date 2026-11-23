import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatStat, StatCounter } from "./stat-counter";

function mockMatchMedia(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("reduce") ? reduce : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("StatCounter", () => {
  it("renders the FINAL value immediately (server HTML / no JS)", () => {
    mockMatchMedia(false);
    render(<StatCounter value={1234} suffix="+" label="Things" />);
    expect(screen.getByText("Things")).toBeInTheDocument();
    // visible text and the screen-reader text both carry the final value
    expect(screen.getAllByText("1,234", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByTestId("stat-counter")).toHaveTextContent("1,234+");
  });

  it("shows the final value with no animation under prefers-reduced-motion", () => {
    mockMatchMedia(true);
    const io = vi.fn();
    vi.stubGlobal("IntersectionObserver", io);
    render(<StatCounter value={500} label="Pandits" />);
    expect(screen.getByTestId("stat-counter")).toHaveTextContent("500");
    expect(io).not.toHaveBeenCalled();
  });

  it("keeps the final value when IntersectionObserver is missing", () => {
    mockMatchMedia(false);
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<StatCounter value={42} decimals={1} label="Rating" />);
    expect(screen.getByTestId("stat-counter")).toHaveTextContent("42.0");
  });

  it("counts up on intersection and lands exactly on the final value", () => {
    mockMatchMedia(false);
    vi.useFakeTimers();
    let cb: ((e: { isIntersecting: boolean }[]) => void) | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(c: typeof cb) {
          cb = c;
        }
        observe() {}
        disconnect() {}
      },
    );
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) =>
      setTimeout(() => f(now), 16),
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));

    render(<StatCounter value={100} durationMs={1000} label="Count" />);
    act(() => cb?.([{ isIntersecting: true }]));
    now = 400;
    act(() => void vi.advanceTimersByTime(20));
    const mid = Number(
      screen.getByTestId("stat-counter").querySelector("[aria-hidden] span")?.textContent,
    );
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);
    now = 1200;
    act(() => void vi.advanceTimersByTime(20));
    expect(
      screen.getByTestId("stat-counter").querySelector("[aria-hidden] span"),
    ).toHaveTextContent("100");
  });

  it("formats numbers per locale", () => {
    expect(formatStat(1234567, "en-IN", 0)).toBe("12,34,567");
    expect(formatStat(4.9, "en-IN", 1)).toBe("4.9");
  });
});
