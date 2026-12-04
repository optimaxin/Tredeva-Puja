/** First 8 characters of an id: enough to tell rows apart in a list without showing a full UUID. */
export const shortId = (id: string | null | undefined): string => (id ? id.slice(0, 8) : "–");
