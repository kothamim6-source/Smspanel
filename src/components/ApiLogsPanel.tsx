import { useEffect, useState, useCallback } from "react";
import { RefreshCw, Search, Trash2 } from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { ApiLogEntry } from "../types";

interface ApiLogsPanelProps {
  mode: "user" | "admin";
}

interface LogUserOption {
  id: string;
  username: string;
  displayName: string;
}

export function ApiLogsPanel({ mode }: ApiLogsPanelProps) {
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [users, setUsers] = useState<LogUserOption[]>([]);
  const [userId, setUserId] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: mode === "admin" ? "40" : "30",
        status,
      });
      if (mode === "admin" && userId !== "all") params.set("userId", userId);
      if (search.trim()) params.set("search", search.trim());

      const endpoint =
        mode === "admin"
          ? `/api/admin/api-logs?${params.toString()}`
          : `/api/dashboard/api-logs?${params.toString()}`;

      const res = await apiRequest<{
        data: ApiLogEntry[];
        users?: LogUserOption[];
        pagination: { current_page: number; last_page: number; total: number };
      }>(endpoint);

      setLogs(res.data);
      if (res.users) setUsers(res.users);
      setLastPage(res.pagination.last_page);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API logs.");
    } finally {
      setLoading(false);
    }
  }, [mode, page, status, userId, search]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  async function handleClearAll() {
    if (mode !== "admin") return;
    setError(null);
    try {
      await apiRequest("/api/admin/api-logs", { method: "DELETE" });
      setPage(1);
      loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear logs.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search path, query, IP, error..."
              className="w-60 rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <select
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="all">All statuses</option>
            <option value="2xx">2xx Success</option>
            <option value="4xx">4xx Client Errors</option>
            <option value="402">402 Insufficient Balance</option>
            <option value="429">429 Rate Limited</option>
          </select>

          {mode === "admin" && users.length > 0 && (
            <select
              value={userId}
              onChange={(e) => {
                setPage(1);
                setUserId(e.target.value);
              }}
              className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              <option value="all">All users</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-slate-400 font-mono tabular-nums mr-1">
            {total.toLocaleString()} calls
          </span>
          <button
            type="button"
            onClick={loadLogs}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] px-3 py-2 text-xs text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          {mode === "admin" && total > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-950/30 border border-red-800/60 hover:bg-red-950/50 px-3 py-2 text-xs text-red-200 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-4 whitespace-nowrap">Time</th>
                {mode === "admin" && <th className="py-3 px-4 whitespace-nowrap">User</th>}
                <th className="py-3 px-4 whitespace-nowrap">Endpoint</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">HTTP</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">OTPs</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Cost</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Latency</th>
                <th className="py-3 px-4 whitespace-nowrap">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={mode === "admin" ? 8 : 7} className="py-3 px-4">
                      <div className="h-4 rounded bg-[#18233D] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={mode === "admin" ? 8 : 7}
                    className="py-12 px-4 text-center text-slate-500"
                  >
                    No API requests logged yet. Calls to /api/v1/* will appear here with latency, status, and cost details.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#141E36]/60">
                    <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(log.timestamp)}
                    </td>
                    {mode === "admin" && (
                      <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                        @{log.username}
                      </td>
                    )}
                    <td className="py-3 px-4 font-mono max-w-sm">
                      <span className="text-blue-400 mr-1.5">{log.method}</span>
                      <span className="text-slate-100">{log.path}</span>
                      {log.query && (
                        <span className="text-slate-500">?{log.query}</span>
                      )}
                      {log.errorCode && (
                        <span className="ml-2 text-red-300 text-[11px]">
                          {log.errorCode}
                        </span>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        log.statusCode >= 200 && log.statusCode < 300
                          ? "text-emerald-300"
                          : log.statusCode === 402 || log.statusCode === 429
                            ? "text-amber-300"
                            : "text-red-300"
                      }`}
                    >
                      {log.statusCode}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {log.otpsReturned}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {log.costUsd > 0 ? `$${log.costUsd.toFixed(4)}` : "—"}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {log.durationMs}ms
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {log.ip || "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-[#1E2A45] px-4 py-3 text-xs text-slate-400">
          <span className="font-mono tabular-nums">
            Page {page} of {lastPage}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= lastPage}
              onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
              className="px-3 py-1.5 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
