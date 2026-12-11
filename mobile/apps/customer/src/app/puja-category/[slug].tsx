import { useLocalSearchParams } from "expo-router";
import { TaxonListing } from "../../components/taxon-list";

export default function CategoryScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TaxonListing kind="category" slug={String(slug)} />;
}
