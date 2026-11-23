import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { avatarInitial, UserAvatar } from "./user-avatar";

describe("avatarInitial", () => {
  it("prefers the display name, then email, then phone", () => {
    expect(avatarInitial({ displayName: "asha", email: "z@x.test", phone: "+91" })).toBe(
      "A",
    );
    expect(avatarInitial({ displayName: " ", email: "ravi@x.test", phone: null })).toBe(
      "R",
    );
    expect(
      avatarInitial({ displayName: null, email: null, phone: "+919876543210" }),
    ).toBe("9");
  });
  it("handles Devanagari and missing data", () => {
    expect(avatarInitial({ displayName: "आशा", email: null, phone: null })).toBe("आ");
    expect(avatarInitial(null)).toBe("?");
  });
});

describe("UserAvatar", () => {
  it("renders the initial, hidden from assistive tech", () => {
    const { container } = render(
      <UserAvatar
        me={{ displayName: "Asha", email: null, phone: null, photoUrl: null }}
      />,
    );
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveTextContent("A");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
