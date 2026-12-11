import { useRouter } from "expo-router";
import { useState } from "react";
import { isApiError } from "@tredeva/shared";
import { useAuth, useChangePassword } from "@tredeva/app-kit";
import type { Me } from "@tredeva/shared";
import { useCat } from "../hooks/use-cat";
import { mapAuthError } from "../lib/portal/auth-errors";
import { validatePasswordChange, type PasswordChangeErrors } from "../lib/portal/password";
import { reauthenticate } from "../native/reauth";
import { Field } from "./forms";
import { Banner, BigButton, Body } from "./ui";

/**
 * Change password (web ChangePassword): current + new (>=10 chars, letter and digit, different from the current) +
 * confirm. Firebase gets the new password first; if only the server's "password changed" step fails, the retry button
 * finishes just that step.
 */
export function PasswordForm({ forced, leaveTo }: { forced: boolean; leaveTo?: () => void }) {
  const { c, err } = useCat();
  const router = useRouter();
  const { send, applyMe, signOut } = useAuth();
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const e = (k: keyof PasswordChangeErrors) => (errors[k] ? c(`pandit.password.errors.${errors[k]}`) : null);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      applyMe(await send<Me>("POST", "/me/password-changed"));
      if (leaveTo) leaveTo();
      else router.replace("/(tabs)" as never);
    } catch (x) {
      setError(err(x));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (updated) return finish();
    const found = validatePasswordChange({ current, next, confirm });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await reauthenticate(current);
      await change(next); // Firebase updatePassword, then POST /me/password-changed
      setUpdated(true);
      setCurrent("");
      setNext("");
      setConfirm("");
      if (leaveTo) leaveTo();
    } catch (x) {
      if (isApiError(x)) {
        // Firebase accepted the new password; only the server step failed.
        setUpdated(true);
        setError(err(x));
      } else setError(c(`auth.errors.${mapAuthError(x)}`));
    } finally {
      setBusy(false);
    }
  }

  if (updated) {
    return (
      <>
        <Banner tone="ok">{c("pandit.password.updatedFinishing")}</Banner>
        {error ? <Banner tone="error">{error}</Banner> : null}
        <BigButton label={busy ? c("pandit.password.saving") : c("pandit.password.retryFinish")} busy={busy} onPress={() => void finish()} />
      </>
    );
  }
  return (
    <>
      <Body muted>{forced ? c("pandit.password.forcedLead") : c("pandit.password.lead")}</Body>
      <Field label={c("pandit.password.current")} value={current} onChangeText={setCurrent} secure error={e("current")} hint={forced ? c("pandit.password.currentHint") : undefined} required />
      <Field label={c("pandit.password.new")} value={next} onChangeText={setNext} secure error={e("next")} hint={c("pandit.password.newHint")} required />
      <Field label={c("pandit.password.confirm")} value={confirm} onChangeText={setConfirm} secure error={e("confirm")} required />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.password.saving") : c("pandit.password.submit")} busy={busy} onPress={() => void submit()} />
      {forced ? <BigButton variant="secondary" label={c("auth.signOut")} onPress={() => void signOut()} /> : null}
    </>
  );
}
