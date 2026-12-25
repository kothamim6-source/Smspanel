import { useEffect, useState, useCallback } from "react";
import {
  Search,
  Copy,
  Check,
  MessageSquare,
  RefreshCw,
  Globe2,
  Code2,
  Download,
  Tag,
  Flag,
  StickyNote,
  X,
  Clock,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { apiRequest, downloadNumbersExport, formatDateTime } from "../api";
import type { AllocationMode, NumberRecord } from "../types";

interface NumbersTabProps {
  onViewMessages: (number: string) => void;
  apiOnlyOtpMode?: boolean;
  onOpenApiDocs?: () => void;
}

const TAG_PRESETS = ["Facebook", "WhatsApp", "Telegram", "Google", "TikTok", "Instagram"];
const FLAG_REASONS = [
  "Not receiving OTP",
  "Already registered",
  "Banned / Blocked",
  "Invalid format",
];

function formatCountdown(ms: number): string {
  if (ms <= 0) return "Due now";
  const totalMinutes = Math.ceil(ms / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) return `${days}d ${hours}h left`;
  if (hours >= 1) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

export function NumbersTab({
  onViewMessages,
  apiOnlyOtpMode = false,
  onOpenApiDocs,
}: NumbersTabProps) {
  const [numbers, setNumbers] = useState<NumberRecord[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [availableRanges, setAvailableRanges] = useState<Array<{ rangeName: string; count: number }>>([]);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [rangeFilter, setRangeFilter] = useState("");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<"txt" | "csv" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedNumbers, setSelectedNumbers] = useState<string[]>([]);
  const [returning, setReturning] = useState(false);
  const [returnModal, setReturnModal] = useState<
    | null
    | { mode: "numbers"; numbers: string[] }
    | { mode: "range"; rangeName: string }
  >(null);
  const [copiedNum, setCopiedNum] = useState<string | null>(null);
  const [copiedApiNum, setCopiedApiNum] = useState<string | null>(null);
  const [allocation, setAllocation] = useState<{
    mode: AllocationMode;
    allowedRanges: string[];
    allowedNumbers: string[];
  } | null>(null);
  const [autoReclaimEnabled, setAutoReclaimEnabled] = useState(false);
  const [autoReclaimHours, setAutoReclaimHours] = useState(24);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Edit tag/note/flag modal state
  const [editing, setEditing] = useState<NumberRecord | null>(null);
  const [editTag, setEditTag] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editFlagged, setEditFlagged] = useState(false);
  const [editReason, setEditReason] = useState(FLAG_REASONS[0]);
  const [savingMeta, setSavingMeta] = useState(false);

  const fetchNumbers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: "25",
      });
      if (search.trim()) params.set("search", search.trim());
      if (tagFilter.trim()) params.set("tag", tagFilter.trim());
      if (rangeFilter.trim()) params.set("range", rangeFilter.trim());
      if (flaggedOnly) params.set("flagged", "1");
      const res = await apiRequest<{
        data: NumberRecord[];
        availableTags?: string[];
        availableRanges?: Array<{ rangeName: string; count: number }>;
        flaggedCount?: number;
        autoReclaimEnabled?: boolean;
        autoReclaimHours?: number;
        allocation?: { mode: AllocationMode; allowedRanges: string[]; allowedNumbers: string[] };
        pagination: { current_page: number; last_page: number; total: number };
      }>(`/api/dashboard/numbers?${params.toString()}`);
      setNumbers(res.data);
      setAvailableTags(res.availableTags || []);
      setAvailableRanges(res.availableRanges || []);
      setFlaggedCount(res.flaggedCount || 0);
      if (typeof res.autoReclaimEnabled === "boolean") {
        setAutoReclaimEnabled(res.autoReclaimEnabled);
      }
      if (typeof res.autoReclaimHours === "number") {
        setAutoReclaimHours(res.autoReclaimHours);
      }
      if (res.allocation) setAllocation(res.allocation);
      setLastPage(res.pagination.last_page);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load numbers.");
    } finally {
      setLoading(false);
    }
  }, [page, search, tagFilter, rangeFilter, flaggedOnly]);

  useEffect(() => {
    fetchNumbers();
  }, [fetchNumbers]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  function openMetaModal(n: NumberRecord) {
    setEditing(n);
    setEditTag(n.tag || "");
    setEditNote(n.note || "");
    setEditFlagged(Boolean(n.flagged));
    setEditReason(n.flagReason || FLAG_REASONS[0]);
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSavingMeta(true);
    setError(null);
    try {
      await apiRequest("/api/dashboard/numbers/meta", {
        method: "PUT",
        body: JSON.stringify({
          number: editing.number,
          rangeName: editing.range_name,
          tag: editTag.trim(),
          note: editNote.trim(),
          flagged: editFlagged,
          flagReason: editFlagged ? editReason.trim() || FLAG_REASONS[0] : "",
        }),
      });
      setEditing(null);
      await fetchNumbers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save number details.");
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleQuickToggleFlag(n: NumberRecord) {
    setError(null);
    try {
      await apiRequest("/api/dashboard/numbers/meta", {
        method: "PUT",
        body: JSON.stringify({
          number: n.number,
          rangeName: n.range_name,
          flagged: !n.flagged,
          flagReason: !n.flagged ? n.flagReason || FLAG_REASONS[0] : "",
        }),
      });
      await fetchNumbers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update flag.");
    }
  }

  async function handleExport(format: "txt" | "csv") {
    setExporting(format);
    setError(null);
    try {
      await downloadNumbersExport(format, {
        search,
        tag: tagFilter,
        flagged: flaggedOnly,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(null);
    }
  }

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

  const canReturn =
    allocation?.mode === "restricted" ||
    (allocation?.allowedNumbers.length ?? 0) > 0 ||
    (allocation?.allowedRanges.length ?? 0) > 0;

  const pageNumbers = numbers.map((n) => n.number);
  const allPageSelected =
    pageNumbers.length > 0 && pageNumbers.every((num) => selectedNumbers.includes(num));

  function toggleSelectNumber(num: string) {
    setSelectedNumbers((prev) =>
      prev.includes(num) ? prev.filter((x) => x !== num) : [...prev, num]
    );
  }

  function toggleSelectAllPage() {
    if (allPageSelected) {
      setSelectedNumbers((prev) => prev.filter((x) => !pageNumbers.includes(x)));
    } else {
      setSelectedNumbers((prev) => Array.from(new Set([...prev, ...pageNumbers])));
    }
  }

  async function handleConfirmReturn() {
    if (!returnModal) return;
    setReturning(true);
    setError(null);
    setNotice(null);
    try {
      const payload =
        returnModal.mode === "range"
          ? { rangeName: returnModal.rangeName }
          : { numbers: returnModal.numbers };
      const res = await apiRequest<{
        success: boolean;
        returnedCount: number;
        returnedRanges: string[];
      }>("/api/dashboard/numbers/return", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setReturnModal(null);
      setSelectedNumbers([]);
      if (returnModal.mode === "range" && rangeFilter === returnModal.rangeName) {
        setRangeFilter("");
        setPage(1);
      }
      setNotice(
        returnModal.mode === "range"
          ? `Returned range "${returnModal.rangeName}" (${res.returnedCount} number(s)) back to the free pool.`
          : `Returned ${res.returnedCount} number(s) back to the free pool.`
      );
      await fetchNumbers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to return numbers.");
    } finally {
      setReturning(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
              placeholder="Search number, range, tag or note..."
              className="w-64 sm:w-72 rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <select
            value={rangeFilter}
            onChange={(e) => {
              setPage(1);
              setRangeFilter(e.target.value);
              setSelectedNumbers([]);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="">All Ranges</option>
            {availableRanges.map((r) => (
              <option key={r.rangeName} value={r.rangeName}>
                {r.rangeName} ({r.count})
              </option>
            ))}
          </select>

          <select
            value={tagFilter}
            onChange={(e) => {
              setPage(1);
              setTagFilter(e.target.value);
            }}
            className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="">All Service Tags</option>
            {availableTags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setPage(1);
              setFlaggedOnly((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
              flaggedOnly
                ? "bg-red-950/60 border-red-600/80 text-red-200"
                : "bg-[#0F1629] border-[#1E2A45] text-slate-300 hover:bg-[#19233D]"
            }`}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>Bad ({flaggedCount})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 font-mono tabular-nums mr-1">
            {total.toLocaleString()} numbers
          </span>
          <button
            type="button"
            disabled={exporting !== null || total === 0}
            onClick={() => handleExport("txt")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] disabled:opacity-40 px-3 py-2 text-xs text-slate-200 cursor-pointer"
            title="Download filtered numbers as plain .txt (one per line)"
          >
            <Download className="h-3.5 w-3.5 text-blue-400" />
            <span>{exporting === "txt" ? "Saving..." : ".txt"}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null || total === 0}
            onClick={() => handleExport("csv")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] disabled:opacity-40 px-3 py-2 text-xs text-slate-200 cursor-pointer"
            title="Download filtered numbers with tags & notes as .csv"
          >
            <Download className="h-3.5 w-3.5 text-emerald-400" />
            <span>{exporting === "csv" ? "Saving..." : ".csv"}</span>
          </button>
          {canReturn && availableRanges.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setReturnModal({
                  mode: "range",
                  rangeName: rangeFilter || availableRanges[0].rangeName,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-950/45 border border-amber-700/60 hover:bg-amber-900/50 px-3 py-2 text-xs text-amber-200 transition-colors cursor-pointer"
              title="Return all numbers from a selected range back to the free pool"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Return Range</span>
            </button>
          )}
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

      {notice && (
        <div className="rounded-lg bg-emerald-950/40 border border-emerald-700/60 px-4 py-3 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {canReturn && selectedNumbers.length > 0 && (
        <div className="rounded-lg bg-amber-950/35 border border-amber-700/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-amber-100 font-medium">
            {selectedNumbers.length} number(s) selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedNumbers([])}
              className="px-2.5 py-1.5 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-300 hover:text-white cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setReturnModal({ mode: "numbers", numbers: selectedNumbers })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Return Selected ({selectedNumbers.length})</span>
            </button>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                {canReturn && (
                  <th className="py-3 pl-4 pr-1 w-8">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleSelectAllPage}
                      aria-label="Select all numbers on page"
                      className="h-3.5 w-3.5 rounded border-[#1E2A45] bg-[#090D16] accent-amber-500 cursor-pointer"
                    />
                  </th>
                )}
                <th className="py-3 px-4">Number</th>
                <th className="py-3 px-4">Range</th>
                <th className="py-3 px-4 whitespace-nowrap">Tag &amp; Note</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">OTPs</th>
                <th className="py-3 px-4 whitespace-nowrap">Assigned</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={canReturn ? 7 : 6} className="py-3.5 px-4">
                      <div className="h-4 rounded bg-[#18233D] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : numbers.length === 0 ? (
                <tr>
                  <td colSpan={canReturn ? 7 : 6} className="py-14 px-4 text-center text-slate-500">
                    {flaggedOnly || tagFilter || rangeFilter || search
                      ? "No numbers match your current filter."
                      : "No numbers assigned to your account yet. Request a range from the Request Numbers tab to get started."}
                  </td>
                </tr>
              ) : (
                numbers.map((n) => (
                  <tr
                    key={n.number}
                    className={`transition-colors ${
                      n.flagged ? "bg-red-950/15 hover:bg-red-950/25" : "hover:bg-[#141E36]/70"
                    }`}
                  >
                    {canReturn && (
                      <td className="py-3 pl-4 pr-1 w-8">
                        <input
                          type="checkbox"
                          checked={selectedNumbers.includes(n.number)}
                          onChange={() => toggleSelectNumber(n.number)}
                          aria-label={`Select ${n.number}`}
                          className="h-3.5 w-3.5 rounded border-[#1E2A45] bg-[#090D16] accent-amber-500 cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="py-3 px-4 font-mono text-blue-300 tabular-nums whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => copyNumber(n.number)}
                        className="inline-flex items-center gap-1.5 hover:text-white cursor-pointer"
                        title="Copy number"
                      >
                        <span className={n.flagged ? "line-through text-red-300" : ""}>
                          {n.number}
                        </span>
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
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {n.tag && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-950/60 border border-blue-700/60 text-[11px] text-blue-200">
                            <Tag className="h-3 w-3" />
                            {n.tag}
                          </span>
                        )}
                        {n.flagged && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-950/70 border border-red-700/70 text-[11px] text-red-200">
                            <Flag className="h-3 w-3" />
                            {n.flagReason || "Reported"}
                          </span>
                        )}
                        {!n.tag && !n.flagged && !n.note && (
                          <button
                            type="button"
                            onClick={() => openMetaModal(n)}
                            className="text-[11px] text-slate-500 hover:text-slate-300 cursor-pointer"
                          >
                            + Add tag/note
                          </button>
                        )}
                      </div>
                      {n.note && (
                        <p className="text-[11px] text-slate-400 mt-1 max-w-[220px] truncate" title={n.note}>
                          {n.note}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {n.otp_count ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      <div>{formatDateTime(n.assigned_at)}</div>
                      {autoReclaimEnabled && n.reclaimProtected && (
                        <span
                          className="mt-1 inline-flex items-center gap-1 rounded border border-emerald-700/60 bg-emerald-950/50 px-1.5 py-0.5 text-[10px] font-sans font-medium text-emerald-300"
                          title="An OTP arrived after assignment, so this number is protected from auto-reclaim"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          OTP active · kept
                        </span>
                      )}
                      {autoReclaimEnabled && !n.reclaimProtected && n.reclaimAt && (() => {
                        const target = Date.parse(n.reclaimAt);
                        if (!Number.isFinite(target)) return null;
                        const remaining = target - nowMs;
                        const urgent = remaining < 2 * 3600_000;
                        return (
                          <span
                            className={`mt-1 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono font-medium tabular-nums ${
                              urgent
                                ? "border-red-700/70 bg-red-950/60 text-red-200"
                                : "border-amber-700/60 bg-amber-950/45 text-amber-200"
                            }`}
                            title={`Auto-reclaimed after ${autoReclaimHours}h if no OTP arrives`}
                          >
                            <Clock className="h-3 w-3" />
                            {formatCountdown(remaining)}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => openMetaModal(n)}
                          className="p-1 text-slate-400 hover:text-blue-300 cursor-pointer"
                          title="Edit service tag, note or report"
                        >
                          <StickyNote className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickToggleFlag(n)}
                          className={`p-1 cursor-pointer ${
                            n.flagged ? "text-red-400 hover:text-red-200" : "text-slate-500 hover:text-red-300"
                          }`}
                          title={n.flagged ? "Clear bad-number report" : "Report as bad number"}
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </button>
                        {canReturn && (
                          <button
                            type="button"
                            onClick={() => setReturnModal({ mode: "numbers", numbers: [n.number] })}
                            className="p-1 text-slate-500 hover:text-amber-300 cursor-pointer"
                            title="Return this number to the free pool"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => copyApiEndpoint(n.number)}
                          className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                          title="Copy long-poll OTP API URL for this number"
                        >
                          {copiedApiNum === n.number ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="text-emerald-300">URL</span>
                            </>
                          ) : (
                            <>
                              <Code2 className="h-3.5 w-3.5" />
                              <span>API</span>
                            </>
                          )}
                        </button>
                        {!apiOnlyOtpMode && (
                          <button
                            type="button"
                            onClick={() => onViewMessages(n.number)}
                            className="inline-flex items-center gap-1 text-xs text-violet-300 hover:text-white transition-colors cursor-pointer"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>OTPs</span>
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

      {/* Tag / Note / Report Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSaveMeta}
            className="w-full max-w-md rounded-xl bg-[#0F1629] border border-[#253456] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Manage Number</h3>
                <p className="text-xs font-mono text-blue-300 mt-0.5">{editing.number}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Service Tag (private)
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {TAG_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setEditTag(preset)}
                    className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                      editTag === preset
                        ? "bg-blue-600/25 border-blue-500 text-blue-200"
                        : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                maxLength={40}
                value={editTag}
                onChange={(e) => setEditTag(e.target.value)}
                placeholder="e.g. Facebook, WhatsApp, Client A"
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Personal Note (private)
              </label>
              <textarea
                rows={2}
                maxLength={240}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="Optional note about this number..."
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5 space-y-3">
              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editFlagged}
                  onChange={(e) => setEditFlagged(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#0F1629] accent-red-500"
                />
                <span className="font-medium text-red-200">
                  Report as bad / not working (sent for admin review)
                </span>
              </label>

              {editFlagged && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {FLAG_REASONS.map((reason) => (
                      <button
                        key={reason}
                        type="button"
                        onClick={() => setEditReason(reason)}
                        className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                          editReason === reason
                            ? "bg-red-950/70 border-red-500 text-red-200"
                            : "bg-[#0F1629] border-[#1E2A45] text-slate-400 hover:text-white"
                        }`}
                      >
                        {reason}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    maxLength={120}
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Reason for reporting..."
                    className="w-full rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-1.5 text-xs text-white placeholder-slate-500"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3.5 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMeta}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
              >
                {savingMeta ? "Saving..." : "Save Details"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Return Numbers / Range Confirmation Modal */}
      {returnModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl bg-[#0F1629] border border-[#253456] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Undo2 className="h-4 w-4 text-amber-400" />
                <span>
                  {returnModal.mode === "range" ? "Return Entire Range" : "Return Numbers to Pool"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setReturnModal(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {returnModal.mode === "range" ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Choose a range to return all of its numbers assigned to your account back to the free pool.
                </p>
                <select
                  value={returnModal.rangeName}
                  onChange={(e) =>
                    setReturnModal({ mode: "range", rangeName: e.target.value })
                  }
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                >
                  {availableRanges.map((r) => (
                    <option key={r.rangeName} value={r.rangeName}>
                      {r.rangeName} ({r.count} assigned)
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Return <span className="font-semibold text-white">{returnModal.numbers.length}</span> selected number(s) back to the free pool? You will stop receiving OTPs for them once returned.
                </p>
                <div className="max-h-28 overflow-y-auto rounded-lg bg-[#090D16] border border-[#1E2A45] p-2.5 text-[11px] font-mono text-amber-200 break-all">
                  {returnModal.numbers.slice(0, 20).join(", ")}
                  {returnModal.numbers.length > 20 && ` … and ${returnModal.numbers.length - 20} more`}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReturnModal(null)}
                className="px-3.5 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={returning}
                onClick={handleConfirmReturn}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>{returning ? "Returning..." : "Confirm Return"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
