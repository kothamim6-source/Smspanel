import React, { useEffect, useState, useCallback } from "react";
import { RefreshCw, CheckCircle2, XCircle, X, Phone } from "lucide-react";
import { apiRequest, formatRelativeTime } from "../api";
import type { NumberRequest } from "../types";

interface AdminNumberRequestsPanelProps {
  onUpdated?: () => void;
}

export function AdminNumberRequestsPanel({ onUpdated }: AdminNumberRequestsPanelProps) {
  const [requests, setRequests] = useState<NumberRequest[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reviewing, setReviewing] = useState<NumberRequest | null>(null);
  const [approvedCount, setApprovedCount] = useState("10");
  const [excludeOthers, setExcludeOthers] = useState(true);
  const [manualNumbersText, setManualNumbersText] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ requests: NumberRequest[]; pendingCount: number }>(
        "/api/admin/number-requests"
      );
      setRequests(res.requests);
      setPendingCount(res.pendingCount);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load number requests.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  function openApproveModal(r: NumberRequest) {
    setReviewing(r);
    setApprovedCount(String(Math.min(r.requestedCount, r.availableCount && r.availableCount > 0 ? r.availableCount : r.requestedCount)));
    setExcludeOthers(true);
    setManualNumbersText("");
    setAdminNote("");
  }

  async function handleApproveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewing) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const manualNumbers = manualNumbersText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const body: Record<string, unknown> = {
        action: "approve",
        excludeOthers,
        adminNote: adminNote.trim(),
      };
      if (manualNumbers.length > 0) {
        body.assignedNumbers = manualNumbers;
      } else {
        body.approvedCount = Number(approvedCount) || reviewing.requestedCount;
      }

      const res = await apiRequest<{ request: NumberRequest }>(
        `/api/admin/number-requests/${reviewing.id}/review`,
        { method: "POST", body: JSON.stringify(body) }
      );
      setReviewing(null);
      await loadRequests();
      onUpdated?.();
      setNotice({
        tone: "success",
        text: `Approved and assigned ${res.request.approvedCount} number(s) to @${res.request.username}.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to approve request.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReject(r: NumberRequest) {
    setNotice(null);
    try {
      await apiRequest(`/api/admin/number-requests/${r.id}/review`, {
        method: "POST",
        body: JSON.stringify({ action: "reject", adminNote: "Unavailable right now." }),
      });
      await loadRequests();
      onUpdated?.();
      setNotice({
        tone: "success",
        text: `Rejected request from @${r.username}.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to reject request.",
      });
    }
  }

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
            notice.tone === "success"
              ? "bg-emerald-950/30 border-emerald-800/60 text-emerald-200"
              : "bg-red-950/40 border-red-800/60 text-red-200"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2A45]">
          <div>
            <h2 className="text-sm font-semibold text-white">
              User Number Requests
              {pendingCount > 0 && (
                <span className="ml-2 text-xs font-mono text-amber-300">
                  ({pendingCount} pending)
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Approve exact quantities from a range or paste specific numbers to assign directly to a user account.
            </p>
          </div>
          <button
            type="button"
            onClick={loadRequests}
            className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Range &amp; Note</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Requested</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Available</th>
                <th className="py-3 px-4 whitespace-nowrap">Status / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-slate-500">
                    No number requests yet.
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-[#141E36]/60">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{r.displayName}</p>
                      <p className="text-[11px] text-slate-500">
                        @{r.username} · {formatRelativeTime(r.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-mono text-blue-300 font-medium">{r.rangeName}</p>
                      {r.serviceNote && (
                        <p className="text-[11px] text-slate-400 mt-0.5">{r.serviceNote}</p>
                      )}
                      {r.adminNote && (
                        <p className="text-[11px] text-slate-500 mt-0.5">Note: {r.adminNote}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-white tabular-nums whitespace-nowrap">
                      {r.requestedCount}
                      {r.approvedCount > 0 && (
                        <span className="block text-[11px] text-emerald-300">
                          Given: {r.approvedCount}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {r.availableCount ?? 0} / {r.totalInRange ?? 0}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {r.status === "pending" ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openApproveModal(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 hover:bg-emerald-900/50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReject(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-red-950/50 border border-red-800/60 text-red-200 hover:bg-red-900/50 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      ) : (
                        <span
                          className={
                            r.status === "approved"
                              ? "text-emerald-300 capitalize"
                              : "text-red-300 capitalize"
                          }
                        >
                          {r.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Approve Modal */}
      {reviewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#0F1629] border border-[#1E2A45] p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-emerald-400" />
                <h3 className="text-base font-semibold text-white">
                  Approve Request — @{reviewing.username}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewing(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5 text-xs space-y-1 mb-4">
              <p className="text-slate-300">
                Range: <span className="font-mono text-blue-300">{reviewing.rangeName}</span>
              </p>
              <p className="text-slate-300">
                Requested: <span className="font-mono text-white">{reviewing.requestedCount}</span> · Available unassigned:{" "}
                <span className="font-mono text-emerald-300">{reviewing.availableCount ?? 0}</span> (total {reviewing.totalInRange ?? 0})
              </p>
            </div>

            <form onSubmit={handleApproveSubmit} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Auto-assign count (how many numbers to give)
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={approvedCount}
                  onChange={(e) => setApprovedCount(e.target.value)}
                  disabled={manualNumbersText.trim().length > 0}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeOthers}
                  onChange={(e) => setExcludeOthers(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-blue-500"
                />
                <span>Exclude numbers already assigned to other users</span>
              </label>

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Or paste specific numbers manually (overrides auto-assign)
                </label>
                <textarea
                  rows={3}
                  value={manualNumbersText}
                  onChange={(e) => setManualNumbersText(e.target.value)}
                  placeholder="One number per line or comma-separated (e.g. 258840000001)"
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Admin note (optional)
                </label>
                <input
                  type="text"
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="e.g. Approved 10 numbers, use API to automate OTPs"
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReviewing(null)}
                  className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? "Assigning..." : "Approve & Assign Numbers"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
