import { splitLocalePath } from "@/i18n/locales";

export const TEMPLE_PORTAL_HOME = "/temple-portal";
export const TEMPLE_CHANGE_PASSWORD_PATH = "/temple-portal/change-password";
export const TEMPLE_SIGN_IN = "/temple-portal/sign-in";

/**
 * Where the portal sends a signed-in user: to the password page while an admin-issued temporary
 * password is still in place, and nowhere else. Pure so it can be tested. `pathname` is the
 * locale-free path the next-intl router reports.
 */
export function templePasswordRedirect(
  mustChangePassword: boolean | undefined,
  pathname: string,
): string | null {
  if (!mustChangePassword) return null;
  return isChangePasswordPath(pathname) ? null : TEMPLE_CHANGE_PASSWORD_PATH;
}

export function isChangePasswordPath(pathname: string): boolean {
  const { rest } = splitLocalePath(pathname);
  return (
    rest === TEMPLE_CHANGE_PASSWORD_PATH ||
    rest.startsWith(`${TEMPLE_CHANGE_PASSWORD_PATH}/`)
  );
}
