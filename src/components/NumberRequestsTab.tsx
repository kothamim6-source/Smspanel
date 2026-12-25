import React, { useEffect, useState, useCallback } from "react";
import {
  Flame,
  Copy,
  Check,
  Send,
  RefreshCw,
  Phone,
  Clock,
  CheckCircle2,
  XCircle,
  Code2,
  Search,
} from "lucide-react";
import { apiRequest, formatRelativeTime } from "../api";
import type { HotRangeItem, NumberRequest } from "../types";

interface NumberRequestsTabProps {
  prefilledRange?: string;
  onClearPrefill?: () => void;
  onOpenMyNumbers?: () => void;
  onOpenOtpInbox?: () => void;
  onOpenApiDocs?: () => void;
}

export function NumberRequestsTab({
  prefilledRange = "",
  onClearPrefill,
  onOpenMyNumbers,
  onOpenOtpInbox,
  onOpenApiDocs,
}: NumberRequestsTabProps) {
  const [hotRanges, setHotRanges] = useState<HotRangeItem[]>([]);
  const [availableServices, setAvailableServices] = useState<string[]>([]);
  const [serviceFilter, setServiceFilter] = useState("");
  const [rangeSearch, setRangeSearch] = useState("");
  const [requests, setRequests] = useState<NumberRequest[]>([]);
  const [assignedCount, setAssignedCount] = useState(0);
  const [rangeName, setRangeName] = useState(prefilledRange);
  const [requestedCount, setRequestedCount] = useState("10");
  const [serviceNote, setServiceNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (prefilledRange) {
      setRangeName(prefilledRange);
      onClearPrefill?.();
    }
  }, [prefilledRange, onClearPrefill]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const rangeParams = new URLSearchParams({ limit: "500" });
      if (serviceFilter.trim()) rangeParams.set("service", serviceFilter.trim());
      const [rangesRes, reqRes] = await Promise.all([
        apiRequest<{ ranges: HotRangeItem[]; availableServices?: string[] }>(
          `/api/dashboard/hot-ranges?${rangeParams.toString()}`
        ),
        apiRequest<{ requests: NumberRequest[]; assignedCount: number }>(
          "/api/dashboard/number-requests"
        ),
      ]);
      setHotRanges(rangesRes.ranges);
      if (Array.isArray(rangesRes.availableServices)) {
        setAvailableServices(rangesRes.availableServices);
      }
      setRequests(reqRes.requests);
      setAssignedCount(reqRes.assignedCount);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load number requests.",
      });
    } finally {
      setLoading(false);
    }
  }, [serviceFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ request: NumberRequest }>(
        "/api/dashboard/number-requests",
        {
          method: "POST",
          body: JSON.stringify({
            rangeName: rangeName.trim(),
            requestedCount: Number(requestedCount) || 1,
            serviceNote: serviceNote.trim(),
          }),
        }
      );
      setRequests((prev) => [res.request, ...prev]);
      setServiceNote("");
      setNotice({
        tone: "success",
        text: `Request sent for ${res.request.requestedCount} number(s) from "${res.request.rangeName}". Admin will approve and assign them to your account.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not submit number request.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const pendingCount = requests.filter((r) => r.status === "pending").length;
  const searchLower = rangeSearch.trim().toLowerCase();
  const visibleRanges = searchLower
    ? hotRanges.filter(
        (r) =>
          r.rangeName.toLowerCase().includes(searchLower) ||
          r.topSources.some((s) => s.toLowerCase().includes(searchLower))
      )
    : hotRanges;
  const serviceOptions = Array.from(
    new Set([
      "Facebook",
      "Instagram",
      "WhatsApp",
      "Telegram",
      "Google",
      "TikTok",
      ...availableServices,
    ])
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-6">
      {/* Top summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Assigned Numbers</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            {assignedCount.toLocaleString()}
          </p>
          {onOpenMyNumbers && (
            <button
              type="button"
              onClick={onOpenMyNumbers}
              className="mt-1.5 text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
            >
              View my numbers →
            </button>
          )}
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Pending Requests</p>
          <p className="mt-2 text-2xl font-semibold text-amber-300 font-mono tabular-nums">
            {pendingCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">Waiting for admin approval</p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">OTP &amp; Automation</p>
          <p className="mt-2 text-sm font-medium text-white">
            Free assignment from Admin
          </p>
          <div className="mt-2 flex items-center gap-3 text-xs">
            {onOpenOtpInbox && (
              <button
                type="button"
                onClick={onOpenOtpInbox}
                className="text-violet-300 hover:text-white cursor-pointer"
              >
                OTP Inbox
              </button>
            )}
            {onOpenApiDocs && (
              <button
                type="button"
                onClick={onOpenApiDocs}
                className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>API Automation</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            notice.tone === "success"
              ? "bg-emerald-950/30 border-emerald-800/60 text-emerald-200"
              : "bg-red-950/40 border-red-800/60 text-red-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Request Form + Hot Ranges Picker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-white">Request Numbers from Admin</h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Copy a busy range from Active Ranges (or Live Traffic), choose how many numbers you need, and submit. Approved numbers appear directly in your account &amp; API.
            </p>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Range Name
            </label>
            <input
              type="text"
              required
              value={rangeName}
              onChange={(e) => setRangeName(e.target.value)}
              placeholder="Paste range name (e.g. MOZAMBIQUE 25884)"
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              How many numbers? (1–500)
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {["5", "10", "25", "50", "100"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRequestedCount(preset)}
                  className={`px-3 py-1 rounded-md text-xs font-mono border cursor-pointer ${
                    requestedCount === preset
                      ? "bg-blue-600/25 border-blue-500/60 text-white"
                      : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={500}
              required
              value={requestedCount}
              onChange={(e) => setRequestedCount(e.target.value)}
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">
              Service / Note (optional)
            </label>
            <input
              type="text"
              value={serviceNote}
              onChange={(e) => setServiceNote(e.target.value)}
              placeholder="e.g. WhatsApp / Facebook automation"
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !rangeName.trim()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 px-4 py-2.5 text-xs font-medium text-white cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? "Submitting..." : "Submit Number Request"}</span>
          </button>
        </form>

        {/* Active / Hot Ranges */}
        <section className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2A45] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-semibold text-white">Active Working Ranges</h2>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  ({visibleRanges.length})
                </span>
              </div>
              <button
                type="button"
                onClick={loadData}
                className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-7 relative">
                <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rangeSearch}
                  onChange={(e) => setRangeSearch(e.target.value)}
                  placeholder="Search any range or service..."
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div className="sm:col-span-5">
                <select
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-2.5 py-1.5 text-xs text-white focus:outline-none"
                >
                  <option value="">All Services (All Ranges)</option>
                  {serviceOptions.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-4">Range</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Success Rate</th>
                  <th className="py-2.5 px-4">Services</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">
                    {serviceFilter ? `${serviceFilter} OTP` : "1h / 24h"}
                  </th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Free</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18233D] text-xs">
                {visibleRanges.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                      {serviceFilter || searchLower
                        ? "No matching ranges found. Clear filters to see all available ranges."
                        : "No active ranges synced yet. Once admin adds ranges or traffic arrives, they will show here."}
                    </td>
                  </tr>
                ) : (
                  [...visibleRanges]
                    .sort((a, b) => {
                      if (serviceFilter && (b.serviceOtps24h ?? 0) !== (a.serviceOtps24h ?? 0)) {
                        return (b.serviceOtps24h ?? 0) - (a.serviceOtps24h ?? 0);
                      }
                      if ((b.successRatePct ?? 0) !== (a.successRatePct ?? 0)) {
                        return (b.successRatePct ?? 0) - (a.successRatePct ?? 0);
                      }
                      if (b.messages24h !== a.messages24h) return b.messages24h - a.messages24h;
                      return b.unassignedCount - a.unassignedCount;
                    })
                    .map((r, idx) => {
                      const badgeCls =
                        r.successTier === "high"
                          ? "bg-violet-950/50 border-violet-700/60 text-violet-300"
                          : r.successTier === "good"
                          ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-300"
                          : r.successTier === "medium"
                          ? "bg-blue-950/50 border-blue-700/60 text-blue-300"
                          : r.successTier === "low"
                          ? "bg-orange-950/50 border-orange-700/60 text-orange-300"
                          : r.successTier === "very_low"
                          ? "bg-red-950/60 border-red-700/70 text-red-300"
                          : "bg-slate-800/80 border-slate-700/70 text-slate-400";
                      return (
                    <tr key={r.rangeName} className="hover:bg-[#141E36]/60">
                      <td className="py-3 px-4">
                        <p className="font-mono text-blue-300 font-medium">
                          <span className="text-[10px] text-slate-500 mr-1.5">#{idx + 1}</span>
                          {r.rangeName}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {r.lastMessageAt ? `Active ${formatRelativeTime(r.lastMessageAt)}` : `${r.numberCount} nums`}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-white tabular-nums">
                            {(r.successRatePct ?? 0).toFixed(1)}%
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${badgeCls}`}>
                            {r.successLabel || "No Data"}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        {r.topSources.length > 0 ? r.topSources.join(", ") : "—"}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                        {serviceFilter ? (
                          <span className={(r.serviceOtps24h ?? 0) > 0 ? "text-emerald-300" : "text-slate-400"}>
                            {r.serviceOtps24h ?? 0}
                          </span>
                        ) : (
                          <>
                            <span className={r.messages1h > 0 ? "text-emerald-300" : "text-slate-400"}>
                              {r.messages1h}
                            </span>
                            <span className="text-slate-600"> / </span>
                            <span>{r.messages24h}</span>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                        {r.unassignedCount}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyText(`range_${r.rangeName}`, r.rangeName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-300 hover:text-white cursor-pointer"
                            title="Copy range name"
                          >
                            {copiedKey === `range_${r.rangeName}` ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>Copy</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRangeName(r.rangeName)}
                            className="px-2.5 py-1 rounded-md bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:text-white cursor-pointer"
                          >
                            Select
                          </button>
                        </div>
                      </td>
                    </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* My Request History */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1E2A45]">
          <h2 className="text-sm font-semibold text-white">My Number Requests</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Range &amp; Note</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Requested / Given</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4">Assigned Numbers</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                    You have not submitted any number requests yet.
                  </td>
                </tr>
              ) : (
                requests.map((req) => (
                  <tr key={req.id} className="hover:bg-[#141E36]/60 align-top">
                    <td className="py-3 px-4">
                      <p className="font-mono text-white font-medium">{req.rangeName}</p>
                      {req.serviceNote && (
                        <p className="text-[11px] text-slate-400 mt-0.5">{req.serviceNote}</p>
                      )}
                      {req.adminNote && (
                        <p className="text-[11px] text-blue-300 mt-1">Admin: {req.adminNote}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {req.requestedCount} /{" "}
                      <span className={req.approvedCount > 0 ? "text-emerald-300" : "text-slate-500"}>
                        {req.approvedCount}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {req.status === "pending" && (
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Clock className="h-3.5 w-3.5" />
                          Pending
                        </span>
                      )}
                      {req.status === "approved" && (
                        <span className="inline-flex items-center gap-1 text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approved
                        </span>
                      )}
                      {req.status === "rejected" && (
                        <span className="inline-flex items-center gap-1 text-red-300">
                          <XCircle className="h-3.5 w-3.5" />
                          Rejected
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {req.assignedNumbers.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1.5">
                            {req.assignedNumbers.slice(0, 5).map((num) => (
                              <span
                                key={num}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#090D16] border border-[#1E2A45] font-mono text-[11px] text-blue-300"
                              >
                                <Phone className="h-2.5 w-2.5" />
                                {num}
                              </span>
                            ))}
                            {req.assignedNumbers.length > 5 && (
                              <span className="text-[11px] text-slate-400 self-center">
                                +{req.assignedNumbers.length - 5} more
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(`nums_${req.id}`, req.assignedNumbers.join("\n"))
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:text-white cursor-pointer"
                          >
                            {copiedKey === `nums_${req.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-300">Copied all</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy all ({req.assignedNumbers.length})</span>
                              </>
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {formatRelativeTime(req.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
