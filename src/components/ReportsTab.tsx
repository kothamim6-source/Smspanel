import { useCallback, useEffect, useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts";
import {
  RefreshCw,
  TrendingUp,
  DollarSign,
  Percent,
  Trash2,
  Save,
  AlertCircle,
  CheckCircle2,
  Activity,
} from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { ReportsResponse } from "../types";

export default function ReportsTab() {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const today = new Date().toISOString().slice(0, 10);
  const twoWeeksAgo = new Date(Date.now() - 14 * 86400 * 1000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(twoWeeksAgo);
  const [endDate, setEndDate] = useState(today);

  const [markupPercent, setMarkupPercent] = useState("25");
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [savingRange, setSavingRange] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<ReportsResponse & { success: boolean }>("/api/dashboard/reports");
      setData(res);
      const drafts: Record<string, string> = {};
      for (const r of res.rangeProfit) {
        drafts[r.rangeName] = String(r.sellPricePerOtpUsd);
      }
      setPriceDrafts(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reports.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleSyncStats = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ReportsResponse & { success: boolean }>("/api/admin/ivasms/sync-statistics", {
        method: "POST",
        body: JSON.stringify({ startDate, endDate }),
      });
      setData(res);
      setNotice(`Synced IVASMS statistics for ${startDate} to ${endDate}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync IVASMS statistics.");
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveRangePrice = async (rangeName: string) => {
    const val = Number(priceDrafts[rangeName]);
    if (!Number.isFinite(val) || val < 0) {
      setError("Enter a valid non-negative USD price.");
      return;
    }
    setSavingRange(rangeName);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ReportsResponse & { success: boolean }>("/api/admin/pricing/ranges", {
        method: "PUT",
        body: JSON.stringify({ rangeName, sellPricePerOtpUsd: val }),
      });
      setData(res);
      setNotice(`Updated sell price for ${rangeName} to $${val.toFixed(4)} / OTP.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save range price.");
    } finally {
      setSavingRange(null);
    }
  };

  const handleDeleteRangeRule = async (rangeName: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ReportsResponse & { success: boolean }>(
        `/api/admin/pricing/ranges/${encodeURIComponent(rangeName)}`,
        { method: "DELETE" }
      );
      setData(res);
      setNotice(`Removed custom pricing rule for ${rangeName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove rule.");
    }
  };

  const handleAutoMarkup = async () => {
    const pct = Number(markupPercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 500) {
      setError("Markup percent must be between 0 and 500.");
      return;
    }
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ReportsResponse & { success: boolean; updated: number }>(
        "/api/admin/pricing/auto-markup",
        {
          method: "POST",
          body: JSON.stringify({ markupPercent: pct }),
        }
      );
      setData(res);
      const drafts: Record<string, string> = {};
      for (const r of res.rangeProfit) {
        drafts[r.rangeName] = String(r.sellPricePerOtpUsd);
      }
      setPriceDrafts(drafts);
      setNotice(`Applied ${pct}% markup to ${res.updated} ranges with upstream rate data.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply auto-markup.");
    } finally {
      setSyncing(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Loading reports and traffic statistics...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-200">
        {error || "Unable to load reports."}
      </div>
    );
  }

  const stats = data.ivasmsStatistics;
  const totalProfitUsd = data.rangeProfit.reduce((sum, r) => sum + r.projectedProfitUsd, 0);
  const totalProjectedSellUsd = data.rangeProfit.reduce((sum, r) => sum + r.projectedSellUsd, 0);
  const totalUpstreamUsd = data.rangeProfit.reduce((sum, r) => sum + r.upstreamValueUsd, 0);
  const customRuleSet = new Set(data.pricingRules.map((r) => r.rangeName.toLowerCase()));

  const chartSeries =
    data.isAdmin && stats && stats.breakdown.length > 0
      ? stats.breakdown.map((b) => ({
          label: b.period.slice(5),
          a2p: b.a2pMessages,
          p2p: b.p2pMessages,
          earningsUsd: b.earningsUsd,
        }))
      : data.localBreakdown.daily.map((d) => ({
          label: d.date.slice(5),
          a2p: d.a2p,
          p2p: d.p2p,
          earningsUsd: d.earningsUsd,
        }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white tracking-tight">Reports & Pricing</h2>
          <p className="text-sm text-slate-400 mt-1">
            Traffic breakdown, A2P/P2P statistics, and range-level OTP profit margins.
          </p>
        </div>
        {data.isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0F1629] border border-[#1E2A45] text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
            <span className="text-xs text-slate-500">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0F1629] border border-[#1E2A45] text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
            <button
              onClick={handleSyncStats}
              disabled={syncing}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
              Sync Statistics
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-sm text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{data.isAdmin && stats ? "Synced Messages" : "Total Messages"}</span>
            <Activity className="w-4 h-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
            {(data.isAdmin && stats ? stats.summary.totalMessages : data.localBreakdown.totalMessages).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            A2P: {(data.isAdmin && stats ? stats.summary.a2pMessages : data.localBreakdown.a2pMessages).toLocaleString()} · P2P:{" "}
            {(data.isAdmin && stats ? stats.summary.p2pMessages : data.localBreakdown.p2pMessages).toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Upstream Earnings</span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
            ${(data.isAdmin && stats ? stats.summary.earningsUsd : totalUpstreamUsd).toFixed(4)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.isAdmin && stats ? `Synced ${formatDateTime(stats.syncedAt)}` : "Based on stored OTP rates"}
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Projected Sell Revenue</span>
            <TrendingUp className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-white tabular-nums">
            ${totalProjectedSellUsd.toFixed(4)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Default rate: ${data.defaultOtpCostUsd.toFixed(4)} / OTP
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Projected Margin</span>
            <Percent className="w-4 h-4 text-amber-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-semibold tabular-nums ${
              totalProfitUsd >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {totalProfitUsd >= 0 ? "+" : ""}${totalProfitUsd.toFixed(4)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Sell revenue minus upstream value</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <h3 className="text-sm font-medium text-white mb-4">Daily Volume (A2P vs P2P)</h3>
          <div className="h-64">
            {chartSeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No traffic data available yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartSeries}>
                  <CartesianGrid stroke="#1E2A45" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#94A3B8", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0B1120",
                      border: "1px solid #1E2A45",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="a2p" name="A2P" stackId="a" fill="#3B82F6" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="p2p" name="P2P" stackId="a" fill="#8B5CF6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <h3 className="text-sm font-medium text-white mb-4">Daily Upstream Value (USD)</h3>
          <div className="h-64">
            {chartSeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No earnings data available yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartSeries}>
                  <defs>
                    <linearGradient id="earnGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#1E2A45" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#94A3B8", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "#94A3B8", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0B1120",
                      border: "1px solid #1E2A45",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="earningsUsd"
                    name="USD"
                    stroke="#10B981"
                    strokeWidth={2}
                    fill="url(#earnGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Top Performing Numbers (Official IVASMS sync) */}
      {data.isAdmin && stats && stats.topNumbers.length > 0 && (
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2A45] flex items-center justify-between">
            <h3 className="text-sm font-medium text-white">Top Performing Numbers ({stats.period.startDate} to {stats.period.endDate})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B1120] text-slate-400 border-b border-[#1E2A45]">
                <tr>
                  <th className="px-5 py-3 font-medium">Number</th>
                  <th className="px-5 py-3 font-medium">Range</th>
                  <th className="px-5 py-3 font-medium text-right">Messages</th>
                  <th className="px-5 py-3 font-medium text-right">Earnings (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2A45]/70">
                {stats.topNumbers.map((row) => (
                  <tr key={row.number} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3 font-mono text-slate-200">{row.number}</td>
                    <td className="px-5 py-3 text-slate-300">{row.range_name || "—"}</td>
                    <td className="px-5 py-3 text-right text-slate-200 tabular-nums">{row.messages.toLocaleString()}</td>
                    <td className="px-5 py-3 text-right text-emerald-400 tabular-nums">${row.earningsUsd.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Range Pricing & Profit Margin Table */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E2A45] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white">Range Pricing & Profit Report</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Compare upstream OTP rate with your per-range sell price.
            </p>
          </div>
          {data.isAdmin && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Auto markup %</span>
              <input
                type="number"
                min="0"
                max="500"
                value={markupPercent}
                onChange={(e) => setMarkupPercent(e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-xs text-white tabular-nums focus:outline-none focus:border-blue-500"
              />
              <button
                onClick={handleAutoMarkup}
                disabled={syncing}
                className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-medium text-white transition"
              >
                Apply to All
              </button>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B1120] text-slate-400 border-b border-[#1E2A45]">
              <tr>
                <th className="px-5 py-3 font-medium">Range</th>
                <th className="px-5 py-3 font-medium text-right">Numbers</th>
                <th className="px-5 py-3 font-medium text-right">OTPs</th>
                <th className="px-5 py-3 font-medium text-right">Avg Rate</th>
                <th className="px-5 py-3 font-medium text-right">Sell / OTP</th>
                <th className="px-5 py-3 font-medium text-right">Profit (USD)</th>
                {data.isAdmin && <th className="px-5 py-3 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2A45]/70">
              {data.rangeProfit.length === 0 ? (
                <tr>
                  <td colSpan={data.isAdmin ? 7 : 6} className="px-5 py-8 text-center text-slate-500">
                    No range records available yet.
                  </td>
                </tr>
              ) : (
                data.rangeProfit.map((row) => {
                  const hasCustom = customRuleSet.has(row.rangeName.toLowerCase());
                  return (
                    <tr key={row.rangeName} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 text-slate-200 font-medium">{row.rangeName}</td>
                      <td className="px-5 py-3 text-right text-slate-300 tabular-nums">{row.numberCount}</td>
                      <td className="px-5 py-3 text-right text-slate-300 tabular-nums">{row.otpCount}</td>
                      <td className="px-5 py-3 text-right text-slate-400 tabular-nums">
                        ${row.avgUpstreamRate.toFixed(4)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {data.isAdmin ? (
                          <input
                            type="number"
                            step="0.0001"
                            min="0"
                            value={priceDrafts[row.rangeName] ?? String(row.sellPricePerOtpUsd)}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({ ...prev, [row.rangeName]: e.target.value }))
                            }
                            className="w-24 px-2 py-1 rounded bg-[#0B1120] border border-[#1E2A45] text-right text-white tabular-nums focus:outline-none focus:border-blue-500"
                          />
                        ) : (
                          <span className="text-slate-200 tabular-nums">${row.sellPricePerOtpUsd.toFixed(4)}</span>
                        )}
                      </td>
                      <td
                        className={`px-5 py-3 text-right tabular-nums font-medium ${
                          row.projectedProfitUsd >= 0 ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {row.projectedProfitUsd >= 0 ? "+" : ""}${row.projectedProfitUsd.toFixed(4)}
                      </td>
                      {data.isAdmin && (
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleSaveRangePrice(row.rangeName)}
                              disabled={savingRange === row.rangeName}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/90 hover:bg-blue-500 text-white transition"
                            >
                              <Save className="w-3 h-3" />
                              Save
                            </button>
                            {hasCustom && (
                              <button
                                onClick={() => handleDeleteRangeRule(row.rangeName)}
                                className="p-1 rounded text-rose-400 hover:bg-rose-500/10"
                                title="Remove custom rule"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
