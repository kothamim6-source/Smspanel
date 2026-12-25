import { useEffect, useState, useCallback } from "react";
import { Flag, Trash2, UserMinus, XCircle, RefreshCw, ArrowLeftRight } from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { NumberFlagReport } from "../types";

interface AdminNumberReportsPanelProps {
  onUpdated: () => void;
}

export function AdminNumberReportsPanel({ onUpdated }: AdminNumberReportsPanelProps) {
  const [reports, setReports] = useState<NumberFlagReport[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ reports: NumberFlagReport[]; pendingCount: number }>(
        "/api/admin/number-reports"
      );
      setReports(res.reports);
      setPendingCount(res.pendingCount);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load reported numbers.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  async function handleReview(
    report: NumberFlagReport,
    action: "dismiss" | "remove_user" | "remove_global" | "replace_user"
  ) {
    setBusyId(report.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; replacedWith?: string | null }>(
        `/api/admin/number-reports/${report.id}/review`,
        {
          method: "POST",
          body: JSON.stringify({ action }),
        }
      );
      setNotice({
        tone: "success",
        text:
          action === "dismiss"
            ? `Dismissed report for ${report.number}.`
            : action === "replace_user"
            ? `Replaced ${report.number} with ${res.replacedWith} for @${report.username}.`
            : action === "remove_user"
            ? `Removed ${report.number} from @${report.username}.`
            : `Deleted ${report.number} globally from the pool and all users.`,
      });
      await loadReports();
      onUpdated();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to update report.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Flag className="h-4 w-4 text-red-400" />
            <span>Reported / Bad Numbers ({pendingCount} pending)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Review numbers flagged by users as not working and remove them from a user or globally from the pool.
          </p>
        </div>
        <button
          type="button"
          onClick={loadReports}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] text-xs text-slate-200 cursor-pointer shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            notice.tone === "success"
              ? "bg-emerald-950/40 border-emerald-700/60 text-emerald-200"
              : "bg-red-950/40 border-red-700/60 text-red-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-4 whitespace-nowrap">Number / Range</th>
                <th className="py-3 px-4 whitespace-nowrap">Reported By</th>
                <th className="py-3 px-4">Reason &amp; Note</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                    Loading reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-slate-500">
                    No numbers have been reported as bad yet.
                  </td>
                </tr>
              ) : (
                reports.map((r) => (
                  <tr key={r.id} className="hover:bg-[#141E36]/60">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-blue-300 font-medium">{r.number}</p>
                      <p className="text-[11px] text-slate-500">{r.rangeName}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="text-slate-200 font-medium">@{r.username}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {formatDateTime(r.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-red-200 font-medium">{r.reason || "Not receiving OTP"}</p>
                      {r.note && <p className="text-[11px] text-slate-400 mt-0.5">{r.note}</p>}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                          r.status === "pending"
                            ? "bg-amber-950/50 border-amber-700/60 text-amber-200"
                            : r.replacedWith
                            ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-200"
                            : r.status === "removed"
                            ? "bg-red-950/50 border-red-700/60 text-red-200"
                            : "bg-slate-800/80 border-slate-700/70 text-slate-400"
                        }`}
                      >
                        {r.replacedWith ? "replaced" : r.status}
                      </span>
                      {r.replacedWith && (
                        <p className="mt-1 text-[10px] font-mono text-emerald-300">
                          → {r.replacedWith}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {r.status === "pending" ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => handleReview(r, "replace_user")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-50 cursor-pointer"
                            title="Swap with a free unassigned number from the same range"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                            <span>Replace</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => handleReview(r, "remove_user")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-orange-950/50 border border-orange-700/60 text-orange-200 hover:bg-orange-900/50 disabled:opacity-50 cursor-pointer"
                            title="Remove number from this user's account"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            <span>Drop User</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => handleReview(r, "remove_global")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-red-950/50 border border-red-700/60 text-red-200 hover:bg-red-900/50 disabled:opacity-50 cursor-pointer"
                            title="Delete number globally from pool and all users"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete All</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => handleReview(r, "dismiss")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-400 hover:text-white disabled:opacity-50 cursor-pointer"
                            title="Dismiss report"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Dismiss</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          {r.reviewedBy ? `By @${r.reviewedBy}` : "Reviewed"}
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
    </div>
  );
}
