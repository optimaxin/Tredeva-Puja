/** Saves a Blob as a file download (an invoice PDF fetched with the auth header). */
export function saveBlob(blob: Blob, filename: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  doc.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke after the click has been handled by the browser.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
