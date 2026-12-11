import { Stack, useRouter } from "expo-router";
import { useCat } from "../hooks/use-cat";
import { PasswordForm } from "../components/password-form";
import { Screen } from "../components/ui";

/** Voluntary password change from the More menu (web /pandit/change-password). */
export default function Password() {
  const { c } = useCat();
  const router = useRouter();
  return (
    <Screen>
      <Stack.Screen options={{ title: c("pandit.password.title") }} />
      <PasswordForm forced={false} leaveTo={() => router.back()} />
    </Screen>
  );
}
