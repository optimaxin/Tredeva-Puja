import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, vi } from "vitest";

afterEach(() => cleanup());

// findBy*/waitFor default to 1s, which is too tight when the machine is busy (e.g. a build).
configure({ asyncUtilTimeout: 4000 });

// next-intl's navigation helpers need the Next.js runtime. For component tests, replace them
// with plain equivalents. A test that needs to assert on routing re-mocks this module itself.
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode }) =>
    createElement("a", { href, ...rest }, children),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
  redirect: vi.fn(),
  getPathname: vi.fn(),
}));
