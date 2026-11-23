import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSamplePuja } from "@/content/sample/pages";
import type { Me } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  auth: { user: null as unknown, loading: false, enabled: true, signOut: vi.fn() },
  session: {
    status: "anonymous" as string,
    me: null as Me | null,
    roles: [] as string[],
    error: null as unknown,
    signingOut: false,
    refresh: vi.fn(),
    verifyPhone: vi.fn(),
  },
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => "/pujas/satyanarayan/book",
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/firebase", () => ({ useAuth: () => h.auth }));
vi.mock("@/lib/firebase/sign-in", () => ({ startPhoneLink: vi.fn() }));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { BookingGate } from "./booking-gate";

const puja = getSamplePuja("satyanarayan")!;
const me: Me = {
  id: "u1",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: null,
  phone: null,
  photoUrl: null,
  locale: "en",
  roles: ["customer"],
  permissions: [],
  phoneVerified: false,
  phoneVerifiedAt: null,
  mustChangePassword: false,
  createdAt: "2026-11-23T00:00:00Z",
};
const bookingTitle = "Booking for Satyanarayan Puja opens soon";

beforeEach(() => {
  h.replace.mockReset();
  h.auth = { user: null, loading: false, enabled: true, signOut: vi.fn() };
  h.session.status = "anonymous";
  h.session.me = null;
  h.session.roles = [];
  window.history.replaceState({}, "", "/en/pujas/satyanarayan/book");
});

const signedIn = (phoneVerified: boolean) => {
  h.auth.user = { uid: "uid-1" };
  h.session.status = "authenticated";
  h.session.me = { ...me, phoneVerified };
  h.session.roles = ["customer"];
};

describe("BookingGate (booking page body)", () => {
  it("sends a signed-out visitor to sign in and returns here afterwards", () => {
    renderWithIntl(<BookingGate puja={puja} locale="en" />);
    expect(h.replace).toHaveBeenCalledWith(
      "/sign-in?next=%2Fpujas%2Fsatyanarayan%2Fbook",
    );
    expect(screen.queryByText(bookingTitle)).not.toBeInTheDocument();
  });

  it("asks an unverified user to verify their phone before the booking content", () => {
    signedIn(false);
    renderWithIntl(<BookingGate puja={puja} locale="en" />);
    expect(
      screen.getByRole("heading", { name: "Verify your phone number to book" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(bookingTitle)).not.toBeInTheDocument();
  });

  it("shows the booking content (with the puja and locale passed through) to a verified user", () => {
    signedIn(true);
    renderWithIntl(<BookingGate puja={puja} locale="en" />);
    expect(screen.getByRole("heading", { name: bookingTitle })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the puja" })).toHaveAttribute(
      "href",
      "/pujas/satyanarayan",
    );
    expect(screen.queryByText(/verify your phone number/i)).not.toBeInTheDocument();
    expect(h.session.verifyPhone).not.toHaveBeenCalled();
  });

  it("uses the locale for the puja name", () => {
    signedIn(true);
    renderWithIntl(<BookingGate puja={puja} locale="hi" />, { locale: "hi" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("सत्यनारायण पूजा");
  });
});
