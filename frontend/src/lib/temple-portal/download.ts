/** Hands a Blob to the browser as a file download (no navigation, the object URL is revoked at once). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Some browsers need the URL alive until the click handler has run.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
