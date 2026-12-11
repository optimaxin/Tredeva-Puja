import { useLocalSearchParams } from "expo-router";
import { TaxonListing } from "../../components/taxon-list";

export default function DeityScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TaxonListing kind="deity" slug={String(slug)} />;
}
