import { notFound } from "next/navigation";

// Unknown paths under a valid locale render the localised, in-layout 404 page.
export default function CatchAll() {
  notFound();
}
