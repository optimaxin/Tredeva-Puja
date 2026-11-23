import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Reveal, RevealStagger } from "./reveal";

type IOCallback = (entries: { isIntersecting: boolean }[]) => void;
let ioCallback: IOCallback | null = null;
const observe = vi.fn();
const disconnect = vi.fn();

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

function mockIntersectionObserver() {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: IOCallback) {
        ioCallback = cb;
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
    },
  );
}

beforeEach(() => {
  ioCallback = null;
  observe.mockClear();
  disconnect.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Reveal", () => {
  it("content is in the DOM and untouched by default (no JS needed to read it)", () => {
    mockMatchMedia(false);
    render(<Reveal data-testid="r">Hello</Reveal>);
    expect(screen.getByTestId("r")).toHaveTextContent("Hello");
  });

  it("does nothing under prefers-reduced-motion: never hidden, never observed", () => {
    mockMatchMedia(true);
    mockIntersectionObserver();
    render(<Reveal data-testid="r">Hello</Reveal>);
    expect(screen.getByTestId("r")).not.toHaveAttribute("data-reveal");
    expect(observe).not.toHaveBeenCalled();
  });

  it("does nothing when IntersectionObserver is unavailable", () => {
    mockMatchMedia(false);
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<Reveal data-testid="r">Hello</Reveal>);
    expect(screen.getByTestId("r")).not.toHaveAttribute("data-reveal");
  });

  it("hides below-the-fold content, then reveals it when it intersects", () => {
    mockMatchMedia(false);
    mockIntersectionObserver();
    // Position before the effect runs: render, then re-run via a fresh mount.
    const proto = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ top: 5000, bottom: 5100, left: 0, right: 0, width: 0, height: 100 }) as DOMRect;
    render(<Reveal data-testid="r">Hello</Reveal>);
    HTMLElement.prototype.getBoundingClientRect = proto;
    const el = screen.getByTestId("r");
    expect(el).toHaveAttribute("data-reveal", "pending");
    ioCallback?.([{ isIntersecting: true }]);
    expect(el).toHaveAttribute("data-reveal", "in");
    expect(disconnect).toHaveBeenCalled();
  });

  it("leaves content that is already on screen alone (no flash)", () => {
    mockMatchMedia(false);
    mockIntersectionObserver();
    render(<Reveal data-testid="r">Hello</Reveal>); // jsdom rect top = 0: in view
    expect(screen.getByTestId("r")).not.toHaveAttribute("data-reveal");
  });
});

describe("RevealStagger", () => {
  it("renders the stagger container with the step as a CSS variable", () => {
    mockMatchMedia(true);
    render(
      <RevealStagger data-testid="s" step={150}>
        <span>a</span>
        <span>b</span>
      </RevealStagger>,
    );
    const el = screen.getByTestId("s");
    expect(el).toHaveClass("reveal-stagger");
    expect(el.style.getPropertyValue("--stagger")).toBe("150ms");
    expect(el).not.toHaveAttribute("data-reveal");
  });

  it("direction sets data-reveal-dir (default up leaves it off)", () => {
    mockMatchMedia(true);
    render(
      <>
        <RevealStagger data-testid="d" direction="scale">
          <span>a</span>
        </RevealStagger>
        <RevealStagger data-testid="u">
          <span>a</span>
        </RevealStagger>
      </>,
    );
    expect(screen.getByTestId("d")).toHaveAttribute("data-reveal-dir", "scale");
    expect(screen.getByTestId("u")).not.toHaveAttribute("data-reveal-dir");
  });
});

describe("Reveal direction", () => {
  it("maps direction to data-reveal-dir", () => {
    mockMatchMedia(true);
    render(
      <Reveal data-testid="l" direction="left">
        x
      </Reveal>,
    );
    expect(screen.getByTestId("l")).toHaveAttribute("data-reveal-dir", "left");
  });
});
