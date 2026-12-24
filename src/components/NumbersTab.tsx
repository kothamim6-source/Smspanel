import { useEffect, useState, useCallback } from "react";
import { Search, Copy, Check, MessageSquare, RefreshCw, Globe2, Code2 } from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { AllocationMode, NumberRecord } from "../types";

interface NumbersTabProps {
  onViewMessages: (number: string) => void;
  apiOnlyOtpMode?: boolean;
  onOpenApiDocs?: () => void;
}

export function NumbersTab({
  onViewMessages,
  apiOnlyOtpMode = false,
  onOpenApiDocs,
}: NumbersTabProps) {
  const [numbers, setNumbers] = useState<NumberRecord[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedNum, setCopiedNum] = useState<string | null>(null);
  const [copiedApiNum, setCopiedApiNum] = useState<string | null>(null);
  const [allocation, setAllocation] = useState<{
    mode: AllocationMode;
    allowedRanges: string[];
    allowedNumbers: string[];
  } | null>(null);

  const fetchNumbers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: "25",
      });
      if (search.trim()) params.set("search", search.trim());
      const res = await apiRequest<{
        data: NumberRecord[];
        allocation?: { mode: AllocationMode; allowedRanges: string[]; allowedNumbers: string[] };
        pagination: { current_page: number; last_page: number; total: number };
      }>(`/api/dashboard/numbers?${params.toString()}`);
      setNumbers(res.data);
      if (res.allocation) setAllocation(res.allocation);
      setLastPage(res.pagination.last_page);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load numbers.");
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    fetchNumbers();
  }, [fetchNumbers]);

  async function copyNumber(num: string) {
    try {
      await navigator.clipboard.writeText(num);
      setCopiedNum(num);
      setTimeout(() => setCopiedNum((c) => (c === num ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function copyApiEndpoint(num: string) {
    const url = `${window.location.origin}/api/v1/otp?number=${encodeURIComponent(num)}&wait=20`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedApiNum(num);
      setTimeout(() => setCopiedApiNum((c) => (c === num ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search number or range name..."
            className="w-72 rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {total.toLocaleString()} numbers
          </span>
          <button
            type="button"
            onClick={fetchNumbers}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] px-3 py-2 text-xs text-slate-200 transition-colors cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {allocation?.mode === "restricted" && (
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Globe2 className="h-3.5 w-3.5 text-blue-400 shrink-0" />
          <span>
            Restricted access:{" "}
            <span className="text-slate-200">
              {allocation.allowedRanges.length > 0 && `Ranges: ${allocation.allowedRanges.join(", ")}`}
              {allocation.allowedRanges.length > 0 && allocation.allowedNumbers.length > 0 && " · "}
              {allocation.allowedNumbers.length > 0 && `${allocation.allowedNumbers.length} specific number(s)`}
              {allocation.allowedRanges.length === 0 && allocation.allowedNumbers.length === 0 && "No ranges assigned yet"}
            </span>
          </span>
        </div>
      )}

      {apiOnlyOtpMode && (
        <div className="rounded-xl bg-[#0F1629] border border-[#2B3B63] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <span className="text-slate-300">
            OTPs for these numbers are fetched directly via your REST API key (<code className="font-mono text-blue-300">GET /api/v1/messages?number=...</code>).
          </span>
          {onOpenApiDocs && (
            <button
              type="button"
              onClick={onOpenApiDocs}
              className="inline-flex items-center gap-1.5 text-violet-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>API Key &amp; Docs</span>
            </button>
          )}
        </div>
      )}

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
                <th className="py-3 px-4">Number</th>
                <th className="py-3 px-4">Range</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">OTPs</th>
                <th className="py-3 px-4 whitespace-nowrap">Assigned</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={5} className="py-3.5 px-4">
                      <div className="h-4 rounded bg-[#18233D] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : numbers.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-14 px-4 text-center text-slate-500"
                  >
                    No numbers assigned to your account yet. Request a range from the Request Numbers tab to get started.
                  </td>
                </tr>
              ) : (
                numbers.map((n) => (
                  <tr
                    key={n.number}
                    className="hover:bg-[#141E36]/70 transition-colors"
                  >
                    <td className="py-3 px-4 font-mono text-blue-300 tabular-nums whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => copyNumber(n.number)}
                        className="inline-flex items-center gap-1.5 hover:text-white cursor-pointer"
                        title="Copy number"
                      >
                        <span>{n.number}</span>
                        {copiedNum === n.number ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 opacity-60" />
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-200">
                      {n.range_name || "—"}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {n.otp_count ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(n.assigned_at)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => copyApiEndpoint(n.number)}
                          className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                          title="Copy long-poll OTP API URL for this number"
                        >
                          {copiedApiNum === n.number ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="text-emerald-300">URL Copied</span>
                            </>
                          ) : (
                            <>
                              <Code2 className="h-3.5 w-3.5" />
                              <span>API URL</span>
                            </>
                          )}
                        </button>
                        {!apiOnlyOtpMode && (
                          <button
                            type="button"
                            onClick={() => onViewMessages(n.number)}
                            className="inline-flex items-center gap-1.5 text-xs text-violet-300 hover:text-white transition-colors cursor-pointer"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>View OTPs</span>
                          </button>
                        )}
                      </div>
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
