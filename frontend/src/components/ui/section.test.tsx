import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Section } from "./section";

describe("Section", () => {
  it("dark variant sets the dark surface context and adds grain by default", () => {
    const { container } = render(
      <Section variant="dark">
        <p>Hi</p>
      </Section>,
    );
    const section = container.querySelector("section")!;
    expect(section).toHaveClass("surface-dark", "bg-indigo-deep");
    expect(container.querySelector(".grain-layer")).toBeInTheDocument();
    expect(screen.getByText("Hi")).toBeInTheDocument();
  });

  it("light variants have no grain unless asked", () => {
    const { container, rerender } = render(<Section variant="ivory">x</Section>);
    expect(container.querySelector("section")).toHaveClass("surface-light", "bg-ivory");
    expect(container.querySelector(".grain-layer")).toBeNull();
    rerender(
      <Section variant="cream" noise>
        x
      </Section>,
    );
    expect(container.querySelector(".grain-layer")).toBeInTheDocument();
  });

  it("never renders a bare gradient: grain is forced on", () => {
    const { container } = render(
      <Section variant="dark" gradient noise={false}>
        x
      </Section>,
    );
    expect(container.querySelector("section")).toHaveClass("bg-grad-hero");
    expect(container.querySelector(".grain-layer")).toBeInTheDocument();
  });

  it("clamps pattern opacity to the 3-8% range", () => {
    const { container } = render(
      <Section variant="dark" pattern="mandala" patternOpacity={0.9}>
        x
      </Section>,
    );
    const el = container.querySelector("svg")!.parentElement as HTMLElement;
    expect(el.style.opacity).toBe("0.08");
  });

  it("dark sections get the light starfield by default; light ones do not", () => {
    const { container, rerender } = render(<Section variant="dark">x</Section>);
    expect(container.querySelector(".starfield")).toHaveAttribute(
      "data-density",
      "section",
    );
    expect(container.querySelectorAll(".star").length).toBe(36);
    rerender(<Section variant="indigo">x</Section>);
    expect(container.querySelector(".starfield")).toBeInTheDocument();
    rerender(<Section variant="ivory">x</Section>);
    expect(container.querySelector(".starfield")).toBeNull();
    // light sections can still opt in
    rerender(
      <Section variant="cream" stars="sparse">
        x
      </Section>,
    );
    expect(container.querySelector(".starfield")).toHaveAttribute(
      "data-density",
      "sparse",
    );
  });

  it("stars={false} opts out, expansive sections get the fuller sky", () => {
    const { container, rerender } = render(
      <Section variant="dark" stars={false}>
        x
      </Section>,
    );
    expect(container.querySelector(".starfield")).toBeNull();
    rerender(
      <Section variant="dark" size="expansive">
        x
      </Section>,
    );
    expect(container.querySelector(".starfield")).toHaveAttribute("data-density", "hero");
  });

  it("stars and the decorative pattern are aria-hidden and never take focus", () => {
    const { container } = render(
      <Section variant="dark" pattern="mandala">
        <p>Hi</p>
      </Section>,
    );
    expect(container.querySelector(".starfield")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".star-layer")?.querySelector("a,button")).toBeNull();
  });

  it("mandala/yantra patterns turn by default (alternating by side) and can be frozen", () => {
    const { container, rerender } = render(
      <Section variant="dark" pattern="mandala" patternPosition="right">
        x
      </Section>,
    );
    expect(container.querySelector("svg.pattern-spin")).toHaveAttribute("data-dir", "cw");
    rerender(
      <Section variant="dark" pattern="yantra" patternPosition="left">
        x
      </Section>,
    );
    expect(container.querySelector("svg.pattern-spin")).toHaveAttribute(
      "data-dir",
      "ccw",
    );
    rerender(
      <Section variant="dark" pattern="mandala" patternMotion={false}>
        x
      </Section>,
    );
    expect(container.querySelector(".pattern-spin")).toBeNull();
  });
});
