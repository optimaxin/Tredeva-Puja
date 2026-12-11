import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Body, Screen } from "../../components/ui";
import { NavCard } from "../../components/discover";
import { useT } from "../../hooks/use-customer";
import { href } from "../../lib/nav";

interface Entry { key: string; icon: keyof typeof Ionicons.glyphMap; path: string }
const ENTRIES: Entry[] = [
  { key: "temples", icon: "business-outline", path: "/temples" },
  { key: "chadava", icon: "flower-outline", path: "/chadava" },
  { key: "library", icon: "play-circle-outline", path: "/library" },
  { key: "festivals", icon: "calendar-outline", path: "/festivals" },
  { key: "premium", icon: "ribbon-outline", path: "/premium" },
  { key: "about", icon: "information-circle-outline", path: "/about" },
  { key: "pandit", icon: "person-add-outline", path: "/become-a-pandit" },
  { key: "verify", icon: "shield-checkmark-outline", path: "/verify" },
];

/** Everything the web navigation offers beyond the puja list: temples, chadava, library, festivals, premium, about. */
export default function Explore() {
  const router = useRouter();
  const { t } = useT();
  return (
    <Screen>
      <Body muted>{t("m.explore.lead")}</Body>
      {ENTRIES.map((e) => (
        <NavCard key={e.key} icon={e.icon} title={t(`m.explore.${e.key}`)} body={t(`m.explore.${e.key}Body`)} onPress={() => router.push(href(e.path))} />
      ))}
    </Screen>
  );
}
