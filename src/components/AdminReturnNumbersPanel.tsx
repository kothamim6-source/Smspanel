import { useCallback, useEffect, useState } from "react";
import { Search, RefreshCw, Undo2, Users, X, AlertTriangle } from "lucide-react";
import { apiRequest, formatDateTime } from "../api";

interface AssignedHolder {
  userId: string;
  username: string;
  displayName: string;
  assignedAt: string | null;
}

interface AssignedNumberRow {
  number: string;
  digits: string;
  rangeName: string;
  otpCount: number;
  holders: AssignedHolder[];
}

interface RangeStatRow {
  rangeName: string;
  totalCount: number;
  assignedCount: number;
  freeCount: number;
  rangeHolders: number;
}

interface UserOption {
  id: string;
  username: string;
  displayName: string;
  assignedCount: number;
}

interface AdminReturnNumbersPanelProps {
  onUpdated: () => void;
}

export function AdminReturnNumbersPanel({ onUpdated }: AdminReturnNumbersPanelProps) {
  const [rows, setRows] = useState<AssignedNumberRow[]>([]);
  const [ranges, setRanges] = useState<RangeStatRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [summary, setSummary] = useState({
    totalPool: 0,
    assignedUnique: 0,
    totalAssignments: 0,
    freePool: 0,
  });
  const [search, setSearch] = useState("");
  const [rangeFilter, setRangeFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedNumbers, setSelectedNumbers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [confirmModal, setConfirmModal] = useState<
    | null
    | { mode: "numbers"; numbers: string[] }
    | { mode: "range"; rangeName: string }
    | { mode: "all" }
  >(null);

  const loadAssigned = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: "50",
      });
      if (search.trim()) params.set("search", search.trim());
      if (rangeFilter) params.set("range", rangeFilter);
      if (userFilter) params.set("userId", userFilter);
      const res = await apiRequest<{
        data: AssignedNumberRow[];
        ranges: RangeStatRow[];
        users: UserOption[];
        summary: {
          totalPool: number;
          assignedUnique: number;
          totalAssignments: number;
          freePool: number;
        };
        pagination: { current_page: number; last_page: number; total: number };
      }>(`/api/admin/numbers/assigned?${params.toString()}`);
      setRows(res.data);
      setRanges(res.ranges);
      setUsers(res.users);
      setSummary(res.summary);
      setLastPage(res.pagination.last_page);
      setTotal(res.pagination.total);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load assigned numbers.",
      });
    } finally {
      setLoading(false);
    }
  }, [page, search, rangeFilter, userFilter]);

  useEffect(() => {
    void loadAssigned();
  }, [loadAssigned]);

  const pageNumbers = rows.map((r) => r.number);
  const allPageSelected =
    pageNumbers.length > 0 && pageNumbers.every((n) => selectedNumbers.includes(n));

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
    if (!confirmModal) return;
    setBusy(true);
    setNotice(null);
    try {
      const payload =
        confirmModal.mode === "all"
          ? { allAssigned: true }
          : confirmModal.mode === "range"
          ? { rangeName: confirmModal.rangeName }
          : { numbers: confirmModal.numbers };
      const res = await apiRequest<{
        success: boolean;
        returnedAssignments: number;
        returnedNumbersCount: number;
        affectedUsers: number;
      }>("/api/admin/numbers/return", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setConfirmModal(null);
      setSelectedNumbers([]);
      if (confirmModal.mode === "range" && rangeFilter === confirmModal.rangeName) {
        setRangeFilter("");
        setPage(1);
      }
      setNotice({
        tone: "success",
        text: `Returned ${res.returnedAssignments} assignment(s) (${res.returnedNumbersCount} unique number(s)) from ${res.affectedUsers} user(s) back to the free pool.`,
      });
      await loadAssigned();
      onUpdated();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to return numbers.",
      });
    } finally {
      setBusy(false);
    }
  }

  const assignedRanges = ranges.filter((r) => r.assignedCount > 0 || r.rangeHolders > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Undo2 className="h-4 w-4 text-amber-400" />
            <span>Number Pool &amp; Return (All Users)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Return selected numbers, an entire range, or every assigned number from all users back to the free pool.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {assignedRanges.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setConfirmModal({
                  mode: "range",
                  rangeName: rangeFilter || assignedRanges[0].rangeName,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-950/50 border border-amber-700/60 hover:bg-amber-900/50 text-xs text-amber-200 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Return Range (All)</span>
            </button>
          )}
          <button
            type="button"
            disabled={summary.totalAssignments === 0}
            onClick={() => setConfirmModal({ mode: "all" })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-950/50 border border-red-700/70 hover:bg-red-900/50 disabled:opacity-40 text-xs text-red-200 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>Return All Assigned</span>
          </button>
          <button
            type="button"
            onClick={loadAssigned}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F1629] border border-[#1E2A45] hover:bg-[#19233D] text-xs text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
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

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Total Pool</p>
          <p className="text-xl font-semibold font-mono text-white tabular-nums mt-1">
            {summary.totalPool.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Assigned Numbers</p>
          <p className="text-xl font-semibold font-mono text-amber-300 tabular-nums mt-1">
            {summary.assignedUnique.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Total Assignments</p>
          <p className="text-xl font-semibold font-mono text-violet-300 tabular-nums mt-1">
            {summary.totalAssignments.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Free Pool</p>
          <p className="text-xl font-semibold font-mono text-emerald-300 tabular-nums mt-1">
            {summary.freePool.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Filters */}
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
            placeholder="Search number, range or user..."
            className="w-64 rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
        </div>
        <select
          value={rangeFilter}
          onChange={(e) => {
            setPage(1);
            setRangeFilter(e.target.value);
            setSelectedNumbers([]);
          }}
          className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200"
        >
          <option value="">All Ranges</option>
          {ranges.map((r) => (
            <option key={r.rangeName} value={r.rangeName}>
              {r.rangeName} ({r.assignedCount} assigned / {r.freeCount} free)
            </option>
          ))}
        </select>
        <select
          value={userFilter}
          onChange={(e) => {
            setPage(1);
            setUserFilter(e.target.value);
            setSelectedNumbers([]);
          }}
          className="rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3 py-2 text-xs text-slate-200"
        >
          <option value="">All Users</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              @{u.username} ({u.assignedCount})
            </option>
          ))}
        </select>
        <span className="ml-auto text-xs font-mono text-slate-400 tabular-nums">
          {total.toLocaleString()} shown
        </span>
      </div>

      {/* Selection bar */}
      {selectedNumbers.length > 0 && (
        <div className="rounded-lg bg-amber-950/35 border border-amber-700/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-amber-100 font-medium">
            {selectedNumbers.length} number(s) selected — will be returned from all users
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
              onClick={() => setConfirmModal({ mode: "numbers", numbers: selectedNumbers })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Return Selected ({selectedNumbers.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Assigned Numbers Table */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1E2A45] text-slate-400 font-medium">
                <th className="py-3 pl-4 pr-1 w-8">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectAllPage}
                    aria-label="Select all assigned numbers on page"
                    className="h-3.5 w-3.5 rounded border-[#1E2A45] bg-[#090D16] accent-amber-500 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4">Number</th>
                <th className="py-3 px-4">Range</th>
                <th className="py-3 px-4">Assigned To</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">OTPs</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Loading assigned numbers...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    No assigned numbers match your current filter.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.digits} className="hover:bg-[#141E36]/60">
                    <td className="py-3 pl-4 pr-1 w-8">
                      <input
                        type="checkbox"
                        checked={selectedNumbers.includes(r.number)}
                        onChange={() => toggleSelectNumber(r.number)}
                        aria-label={`Select ${r.number}`}
                        className="h-3.5 w-3.5 rounded border-[#1E2A45] bg-[#090D16] accent-amber-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4 font-mono text-blue-300 tabular-nums whitespace-nowrap">
                      {r.number}
                    </td>
                    <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                      {r.rangeName}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.holders.map((h) => (
                          <span
                            key={h.userId}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#090D16] border border-[#1E2A45] text-[11px] text-slate-200"
                            title={h.assignedAt ? `Assigned ${formatDateTime(h.assignedAt)}` : undefined}
                          >
                            <Users className="h-3 w-3 text-blue-400" />
                            <span>@{h.username}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {r.otpCount}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setConfirmModal({ mode: "numbers", numbers: [r.number] })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-950/50 border border-amber-700/60 text-amber-200 hover:bg-amber-900/50 cursor-pointer"
                        title="Return this number from all users to the free pool"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        <span>Return</span>
                      </button>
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

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl bg-[#0F1629] border border-[#253456] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <span>
                  {confirmModal.mode === "all"
                    ? "Return All Assigned Numbers"
                    : confirmModal.mode === "range"
                    ? "Return Range from All Users"
                    : "Return Selected Numbers from All Users"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {confirmModal.mode === "all" ? (
              <p className="text-xs text-red-200 bg-red-950/35 border border-red-700/60 rounded-lg p-3 leading-relaxed">
                This will immediately remove all assigned numbers and ranges from <span className="font-semibold text-white">every user</span> and return them to the free pool. Users will need to request numbers again.
              </p>
            ) : confirmModal.mode === "range" ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Select a range to return all of its numbers from <span className="font-semibold text-white">all users</span> back to the free pool.
                </p>
                <select
                  value={confirmModal.rangeName}
                  onChange={(e) =>
                    setConfirmModal({ mode: "range", rangeName: e.target.value })
                  }
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white"
                >
                  {assignedRanges.map((r) => (
                    <option key={r.rangeName} value={r.rangeName}>
                      {r.rangeName} ({r.assignedCount} assigned)
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Return <span className="font-semibold text-white">{confirmModal.numbers.length}</span> selected number(s) from <span className="font-semibold text-white">all users</span> back to the free pool?
                </p>
                <div className="max-h-28 overflow-y-auto rounded-lg bg-[#090D16] border border-[#1E2A45] p-2.5 text-[11px] font-mono text-amber-200 break-all">
                  {confirmModal.numbers.slice(0, 20).join(", ")}
                  {confirmModal.numbers.length > 20 && ` … and ${confirmModal.numbers.length - 20} more`}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-3.5 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmReturn}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg disabled:opacity-60 text-xs font-medium text-white cursor-pointer ${
                  confirmModal.mode === "all"
                    ? "bg-red-600 hover:bg-red-500"
                    : "bg-amber-600 hover:bg-amber-500"
                }`}
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>{busy ? "Returning..." : "Confirm Return from All Users"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
