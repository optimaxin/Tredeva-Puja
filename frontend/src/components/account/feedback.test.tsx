import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { useIdentityErrorMessage } from "./feedback";

function Message({ error }: { error: unknown }) {
  const describe = useIdentityErrorMessage();
  return <p>{describe(error)}</p>;
}

const forbidden = (details?: unknown) =>
  new IdentityApiError({ status: 403, code: "FORBIDDEN", message: "no", details });

describe("useIdentityErrorMessage: 403 FORBIDDEN with details.required", () => {
  it("names the missing feature", () => {
    renderWithIntl(<Message error={forbidden({ required: ["pandits.approve"] })} />);
    expect(
      screen.getByText("You don’t have access to this. It needs: Approve pandits."),
    ).toBeInTheDocument();
  });

  it("lists several, in the catalogue's order", () => {
    renderWithIntl(
      <Message error={forbidden({ required: ["users.view", "pandits.view"] })} />,
    );
    expect(
      screen.getByText(
        "You don’t have access to this. It needs: See pandit applications, See the user list.",
      ),
    ).toBeInTheDocument();
  });

  it("falls back to the generic message without details or with unknown ones", () => {
    const { unmount } = renderWithIntl(<Message error={forbidden()} />);
    expect(screen.getByText("You don’t have permission to do that.")).toBeInTheDocument();
    unmount();
    renderWithIntl(<Message error={forbidden({ required: ["mystery.feature"] })} />);
    expect(screen.getByText("You don’t have permission to do that.")).toBeInTheDocument();
  });

  it("speaks Hindi", () => {
    renderWithIntl(<Message error={forbidden({ required: ["users.view"] })} />, {
      locale: "hi",
    });
    expect(screen.getByText(/उपयोगकर्ता सूची देखना/)).toBeInTheDocument();
  });

  it("the new staff error codes have messages", () => {
    for (const code of [
      "ALREADY_STAFF",
      "ALREADY_ADMIN",
      "STAFF_NOT_FOUND",
      "SLUG_TAKEN",
    ] as const) {
      const { unmount } = renderWithIntl(
        <Message error={new IdentityApiError({ status: 409, code, message: "x" })} />,
      );
      expect(
        screen.queryByText("Something went wrong. Please try again."),
      ).not.toBeInTheDocument();
      unmount();
    }
  });
});
