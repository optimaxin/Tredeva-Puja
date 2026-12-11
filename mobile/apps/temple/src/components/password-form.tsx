import { useState } from "react";
import { isApiError } from "@tredeva/shared";
import { useAuth, useChangePassword } from "@tredeva/app-kit";
import { mapAuthError } from "../lib/errors";
import { validatePasswordChange, type PasswordChangeErrors } from "../lib/password";
import { useT } from "../strings";
import { Banner, BigButton, Card, Field } from "./ui";

/**
 * The password form of the temple portal: forced after signing in with the issued temporary password (the Gate then moves
 * on once the server flag is cleared), and the same form on the account page afterwards. The current password is checked by
 * signing in again with it (this also gives Firebase the "recent login" it needs), then the new one is set and the server
 * "must change password" flag is cleared.
 */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const { t, tp, err } = useT();
  const { me, signInWithEmail } = useAuth();
  const change = useChangePassword();
  const forced = me?.mustChangePassword ?? false;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit() {
    const found = validatePasswordChange({ current, next, confirm });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      if (!me?.email) throw Object.assign(new Error("no email"), { code: "auth/requires-recent-login" });
      await signInWithEmail(me.email, current);
      await change(next);
      setCurrent("");
      setNext("");
      setConfirm("");
      setDone(true);
      onDone?.();
    } catch (e) {
      setError(isApiError(e) ? err(e) : t(`auth.errors.${mapAuthError(e)}`));
    } finally {
      setBusy(false);
    }
  }
  const msg = (k?: string) => (k ? tp(`password.errors.${k}`) : null);
  return (
    <Card>
      {done ? <Banner tone="ok">{tp("password.changed")}</Banner> : null}
      <Field label={tp("password.current")} value={current} onChangeText={setCurrent} secure autoComplete="current-password" error={msg(errors.current)} hint={forced ? tp("password.currentHint") : undefined} />
      <Field label={tp("password.new")} value={next} onChangeText={setNext} secure autoComplete="new-password" error={msg(errors.next)} hint={tp("password.newHint")} />
      <Field label={tp("password.confirm")} value={confirm} onChangeText={setConfirm} secure autoComplete="new-password" error={msg(errors.confirm)} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? tp("password.saving") : tp("password.submit")} busy={busy} onPress={() => void submit()} />
    </Card>
  );
}
