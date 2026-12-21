import { useEffect, useState, useCallback, useRef } from "react";
import { Search, Copy, Check, Download, RefreshCw, X, Clock } from "lucide-react";
import { apiRequest, downloadMessagesCsv, formatDateTime } from "../api";
import type { AllocationMode, MessageRecord } from "../types";

interface MessagesTabProps {
  initialNumberFilter: string;
  onClearNumberFilter: () => void;
  liveMessages: MessageRecord[];
}

export function MessagesTab({
  initialNumberFilter,
  onClearNumberFilter,
  liveMessages,
}: MessagesTabProps) {
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("all");
  const [msgType, setMsgType] = useState("all");
  const [msgStatus, setMsgStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [retention, setRetention] = useState<{ autoCleanupEnabled: boolean; otpExpiryMinutes: number }>({
    autoCleanupEnabled: false,
    otpExpiryMinutes: 0,
  });
  const [allocation, setAllocation] = useState<{
    mode: AllocationMode;
    allowedRanges: string[];
    allowedNumbers: string[];
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const seenLiveIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!retention.autoCleanupEnabled || retention.otpExpiryMinutes <= 0) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, [retention]);

  function formatExpiryRemaining(expiresAt?: string | null): string | null {
    if (!expiresAt) return null;
    const diffMs = Date.parse(expiresAt) - nowMs;
    if (Number.isNaN(diffMs)) return null;
    if (diffMs <= 0) return "Expired";
    const mins = Math.ceil(diffMs / 60000);
    if (mins < 60) return `${mins}m left`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ${mins % 60}m`;
    const days = Math.floor(hrs / 24);
    return `${days}d left`;
  }

  const fetchMessages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: "30",
      });
      if (search.trim()) params.set("search", search.trim());
      if (source !== "all") params.set("source", source);
      if (msgType !== "all") params.set("type", msgType);
      if (msgStatus !== "all") params.set("status", msgStatus);
      if (initialNumberFilter) params.set("number", initialNumberFilter);

      const res = await apiRequest<{
        data: MessageRecord[];
        sources: string[];
        statuses?: string[];
        retention?: { autoCleanupEnabled: boolean; otpExpiryMinutes: number };
        allocation?: { mode: AllocationMode; allowedRanges: string[]; allowedNumbers: string[] };
        pagination: { current_page: number; last_page: number; total: number };
      }>(`/api/dashboard/messages?${params.toString()}`);

      setMessages(res.data);
      for (const m of res.data) {
        seenLiveIdsRef.current.add(m.id);
      }
      setSources(res.sources);
      if (res.statuses) setStatuses(res.statuses);
      if (res.retention) setRetention(res.retention);
      if (res.allocation) setAllocation(res.allocation);
      setLastPage(res.pagination.last_page);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load messages.");
    } finally {
      setLoading(false);
    }
  }, [page, search, source, msgType, msgStatus, initialNumberFilter]);

  useEffect(() => {
    fetchMessages();
  }, [fetchMessages]);

  // Merge newly streamed SSE messages when viewing page 1 without conflicting filters
  useEffect(() => {
    if (liveMessages.length === 0 || page !== 1) return;
    const latest = liveMessages[0];
    if (seenLiveIdsRef.current.has(latest.id)) return;
    if (initialNumberFilter) {
      const a = latest.number.replace(/\D/g, "");
      const b = initialNumberFilter.replace(/\D/g, "");
      if (latest.number !== initialNumberFilter && (b.length < 3 || a !== b)) return;
    }
    if (source !== "all" && latest.source.toLowerCase() !== source.toLowerCase()) return;
    if (msgType !== "all" && (latest.type || "a2p").toLowerCase() !== msgType.toLowerCase()) return;
    if (msgStatus !== "all" && (latest.status || "delivered").toLowerCase() !== msgStatus.toLowerCase()) return;
    if (
      search.trim() &&
      !`${latest.number} ${latest.source} ${latest.message} ${latest.otpCode || ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    ) {
      return;
    }

    seenLiveIdsRef.current.add(latest.id);
    if (seenLiveIdsRef.current.size > 500) {
      const first = seenLiveIdsRef.current.values().next().value;
      if (first) seenLiveIdsRef.current.delete(first);
    }

    setMessages((prev) => {
      if (prev.some((m) => m.id === latest.id)) return prev;
      return [latest, ...prev].slice(0, 30);
    });
    setTotal((prev) => prev + 1);
  }, [liveMessages, page, initialNumberFilter, source, msgType, msgStatus, search]);

  async function copyOtp(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // ignore clipboard error in restricted context
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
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
              placeholder="Search number, OTP, or text..."
              className="w-64 rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <select
            value={source}
            onChange={(e) => {
              setPage(1);
              setSource(e.target.value);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="all">All services</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={msgType}
            onChange={(e) => {
              setPage(1);
              setMsgType(e.target.value);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="all">All types</option>
            <option value="a2p">A2P</option>
            <option value="p2p">P2P</option>
          </select>

          <select
            value={msgStatus}
            onChange={(e) => {
              setPage(1);
              setMsgStatus(e.target.value);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="all">All status</option>
            {(statuses.length > 0 ? statuses : ["delivered", "pending", "failed"]).map((st) => (
              <option key={st} value={st}>
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </option>
            ))}
          </select>

          {initialNumberFilter && (
            <button
              type="button"
              onClick={() => {
                setPage(1);
                onClearNumberFilter();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#19233D] border border-[#2B3B63] px-3 py-2 text-xs font-mono text-blue-300 hover:text-white cursor-pointer"
            >
              <span>Number: {initialNumberFilter}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-slate-400 font-mono tabular-nums mr-1">
            {total.toLocaleString()} total
          </span>
          <button
            type="button"
            onClick={fetchMessages}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] px-3 py-2 text-xs text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => downloadMessagesCsv().catch((err) => setError(err.message))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] px-3 py-2 text-xs text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {(retention.autoCleanupEnabled && retention.otpExpiryMinutes > 0) ||
      allocation?.mode === "restricted" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          {allocation?.mode === "restricted" ? (
            <span>
              Assigned scope:{" "}
              <span className="text-slate-200">
                {allocation.allowedRanges.length > 0
                  ? allocation.allowedRanges.join(", ")
                  : `${allocation.allowedNumbers.length} assigned number(s)`}
              </span>
            </span>
          ) : (
            <span />
          )}
          {retention.autoCleanupEnabled && retention.otpExpiryMinutes > 0 && (
            <span className="inline-flex items-center gap-1.5 text-slate-400 font-mono tabular-nums">
              <Clock className="h-3.5 w-3.5 text-violet-400" />
              Auto-expiry: {retention.otpExpiryMinutes >= 1440
                ? `${Math.round(retention.otpExpiryMinutes / 1440)}d`
                : retention.otpExpiryMinutes >= 60
                  ? `${Math.round(retention.otpExpiryMinutes / 60)}h`
                  : `${retention.otpExpiryMinutes}m`}
            </span>
          )}
        </div>
      ) : null}

      {error && (
        <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-4 whitespace-nowrap">Received</th>
                <th className="py-3 px-4 whitespace-nowrap">Service</th>
                <th className="py-3 px-4 whitespace-nowrap">Number</th>
                <th className="py-3 px-4 whitespace-nowrap">OTP</th>
                <th className="py-3 px-4">Message</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  {retention.autoCleanupEnabled && retention.otpExpiryMinutes > 0 ? "Expiry / Rate" : "Rate"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="py-3.5 px-4">
                      <div className="h-4 rounded bg-[#18233D] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : messages.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-14 px-4 text-center text-slate-500"
                  >
                    No messages found. Once IVASMS webhooks or polls deliver SMS
                    traffic, verification codes appear here automatically.
                  </td>
                </tr>
              ) : (
                messages.map((m) => (
                  <tr
                    key={m.id}
                    className="hover:bg-[#141E36]/70 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(m.received_at)}
                    </td>
                    <td className="py-3 px-4 text-slate-100 font-medium whitespace-nowrap">
                      {m.source}
                      <span className="text-slate-500 font-normal ml-1.5">
                        · {m.via === "webhook" ? "Webhook" : "Poll"}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-blue-300 tabular-nums whitespace-nowrap">
                      {m.number}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {m.otpCode ? (
                        <button
                          type="button"
                          onClick={() => copyOtp(m.id, m.otpCode!)}
                          className="inline-flex items-center gap-1.5 font-mono font-semibold text-violet-300 hover:text-white transition-colors tabular-nums cursor-pointer"
                          title="Copy OTP code"
                        >
                          <span>{m.otpCode}</span>
                          {copiedId === m.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 opacity-70" />
                          )}
                        </button>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-md truncate">
                      {m.message}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {(() => {
                        const rem = formatExpiryRemaining(m.expiresAt);
                        if (rem) {
                          return (
                            <span className={rem === "Expired" ? "text-red-300" : "text-amber-300"}>
                              {rem}
                            </span>
                          );
                        }
                        return m.rate > 0 ? `${m.rate.toFixed(3)} ${m.currency}` : "—";
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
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
