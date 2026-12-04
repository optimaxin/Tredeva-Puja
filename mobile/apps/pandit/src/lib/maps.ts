/** Hand-off to the pandit's own navigation app. Pure URL builders; the screen decides which to open. */

export interface Destination {
  latitude: number | null;
  longitude: number | null;
  line1?: string;
  line2?: string | null;
  landmark?: string | null;
  city?: string;
  state?: string;
  pincode?: string;
}

const hasCoords = (d: Destination): d is Destination & { latitude: number; longitude: number } =>
  typeof d.latitude === "number" &&
  typeof d.longitude === "number" &&
  Math.abs(d.latitude) <= 90 &&
  Math.abs(d.longitude) <= 180 &&
  !(d.latitude === 0 && d.longitude === 0);

/** A text address for when there are no coordinates. */
export function addressText(d: Destination): string {
  return [d.line1, d.line2, d.landmark, d.city, d.state, d.pincode]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

export interface NavigationLinks {
  /** Tried first on Android: opens Google Maps turn-by-turn directly. */
  androidIntent: string | null;
  /** Tried first on iOS if Google Maps is installed. */
  iosGoogleMaps: string | null;
  /** Works everywhere (opens the Maps app or the browser). */
  web: string;
}

export function navigationLinks(d: Destination): NavigationLinks | null {
  if (hasCoords(d)) {
    const ll = `${d.latitude},${d.longitude}`;
    return {
      androidIntent: `google.navigation:q=${ll}&mode=d`,
      iosGoogleMaps: `comgooglemaps://?daddr=${ll}&directionsmode=driving`,
      web: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`,
    };
  }
  const text = addressText(d);
  if (!text) return null;
  const q = encodeURIComponent(text);
  return {
    androidIntent: `google.navigation:q=${q}&mode=d`,
    iosGoogleMaps: `comgooglemaps://?daddr=${q}&directionsmode=driving`,
    web: `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving`,
  };
}

/** Candidates in the order to try for a platform. */
export function navigationCandidates(links: NavigationLinks, os: "android" | "ios" | string): string[] {
  const first = os === "android" ? links.androidIntent : os === "ios" ? links.iosGoogleMaps : null;
  return [first, links.web].filter((u): u is string => !!u);
}
