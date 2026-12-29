"use client";

/** Downloads the signed-in account export JSON using the session access token when available. */
export async function downloadAccountExport(token: string | null) {
  const res = await fetch("/api/account/export", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Export failed.");
  }
  const blob = await res.blob();
  // A connection may end after HTTP 200. Never offer a truncated JSON file.
  if (!(await blob.slice(-32).text()).trimEnd().endsWith('"complete":true}')) {
    throw new Error("The download was interrupted. Please try again.");
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `simply-fit-export-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}