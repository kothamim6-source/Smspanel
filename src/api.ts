const SESSION_STORAGE_KEY = "pulsesms_session_token";

function readStoredToken(): string | null {
  try {
    const val = window.localStorage.getItem(SESSION_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

let memoryToken: string | null =
  typeof window !== "undefined" ? readStoredToken() : null;

export function setSessionToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors (e.g., restricted browsing mode)
  }
}

export function getSessionToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${memoryToken}`);
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json().catch(() => ({})) : null;

  if (!res.ok) {
    const err = payload?.error || {};
    throw new ApiError(
      err.message || `Request failed (${res.status})`,
      res.status,
      err.code
    );
  }
  return payload as T;
}

export async function downloadMessagesCsv(): Promise<void> {
  const headers = new Headers();
  if (memoryToken) headers.set("Authorization", `Bearer ${memoryToken}`);
  const res = await fetch("/api/dashboard/messages/export.csv", { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(
      err?.error?.message || "Failed to export CSV.",
      res.status,
      err?.error?.code
    );
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "19-20-sms-panel-messages.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadNumbersExport(
  format: "txt" | "csv",
  opts: { search?: string; tag?: string; flagged?: boolean } = {}
): Promise<void> {
  const params = new URLSearchParams({ format });
  if (opts.search?.trim()) params.set("search", opts.search.trim());
  if (opts.tag?.trim()) params.set("tag", opts.tag.trim());
  if (opts.flagged) params.set("flagged", "1");
  const headers = new Headers();
  if (memoryToken) headers.set("Authorization", `Bearer ${memoryToken}`);
  const res = await fetch(`/api/dashboard/numbers/export?${params.toString()}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(
      err?.error?.message || "Failed to export numbers.",
      res.status,
      err?.error?.code
    );
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = format === "txt" ? "my-numbers.txt" : "my-numbers.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadAdminBackup(scope: "all" | "users"): Promise<void> {
  const headers = new Headers();
  if (memoryToken) headers.set("Authorization", `Bearer ${memoryToken}`);
  const res = await fetch(`/api/admin/backup/export?scope=${scope}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(err?.error?.message || "Failed to export backup.", res.status);
  }
  const blob = await res.blob();
  const stamp = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `19-20-sms-panel-${scope}-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadAdminNumbersExport(
  format: "txt" | "csv",
  opts: { range?: string; status?: "all" | "free" | "assigned"; search?: string } = {}
): Promise<void> {
  const params = new URLSearchParams({ format });
  if (opts.range?.trim()) params.set("range", opts.range.trim());
  if (opts.status && opts.status !== "all") params.set("status", opts.status);
  if (opts.search?.trim()) params.set("search", opts.search.trim());
  const headers = new Headers();
  if (memoryToken) headers.set("Authorization", `Bearer ${memoryToken}`);
  const res = await fetch(`/api/admin/numbers/export?${params.toString()}`, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(
      err?.error?.message || "Failed to export pool numbers.",
      res.status,
      err?.error?.code
    );
  }
  const blob = await res.blob();
  const slug = opts.range?.trim()
    ? opts.range.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 32)
    : "pool";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `numbers-${slug}-${opts.status || "all"}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diffSec < 10) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(t).toLocaleDateString();
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
