import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button, buttonVariants } from "./button";

describe("Button", () => {
  it("defaults to the gold primary pill (type=button, shimmer class)", () => {
    render(<Button>Book</Button>);
    const btn = screen.getByRole("button", { name: "Book" });
    expect(btn).toHaveAttribute("type", "button");
    expect(btn).toHaveAttribute("data-variant", "primary");
    expect(btn).toHaveClass("bg-gold", "text-indigo-deep", "rounded-pill", "btn-sheen");
  });

  it.each([
    ["secondary", ["border-gold", "text-gold"]],
    ["primary-light", ["bg-indigo", "text-warm-white"]],
    ["secondary-light", ["border-indigo", "text-indigo"]],
    ["ghost", ["bg-transparent"]],
    ["link", ["hover:underline"]],
  ] as const)("variant %s applies its own styles", (variant, classes) => {
    render(<Button variant={variant}>x</Button>);
    expect(screen.getByRole("button")).toHaveClass(...classes);
  });

  it("has touch-friendly sizes: sm 44, md 48, lg 56", () => {
    const { rerender } = render(<Button size="sm">x</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-11");
    rerender(<Button size="md">x</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-12");
    rerender(<Button size="lg">x</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-14");
  });

  it("fullWidthMobile is full width until the sm breakpoint", () => {
    render(<Button fullWidthMobile>x</Button>);
    expect(screen.getByRole("button")).toHaveClass("w-full", "sm:w-auto");
  });

  it("loading disables the button, sets aria-busy and announces the label", async () => {
    const onClick = vi.fn();
    render(
      <Button loading loadingLabel="Saving" onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole("button");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Saving")).toHaveClass("sr-only");
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("asChild styles the child element instead of rendering a button", () => {
    render(
      <Button asChild variant="secondary-light">
        <a href="https://example.test/p">Pujas</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Pujas" });
    expect(link).toHaveAttribute("href", "https://example.test/p");
    expect(link).toHaveClass("border-indigo", "rounded-pill");
  });

  it("buttonVariants can style anything", () => {
    expect(buttonVariants({ variant: "primary", size: "lg" })).toContain("min-h-14");
  });
});
