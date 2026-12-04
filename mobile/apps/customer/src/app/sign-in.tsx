import { useRouter } from "expo-router";
import { SignInScreen } from "@tredeva/app-kit";

export default function SignIn() {
  const router = useRouter();
  return <SignInScreen large={false} onDone={() => router.back()} />;
}
