export function downloadJson(filename: string, raw: unknown): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(raw)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  // Firefox follows only anchors attached to the document.
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking synchronously can cancel a Safari download before it starts.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
