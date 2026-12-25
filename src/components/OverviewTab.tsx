import { useEffect, useState } from "react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import {
  ArrowRight,
  RefreshCw,
  Megaphone,
  Flame,
  Copy,
  Check,
  Send,
  AlertTriangle,
  TrendingUp,
} from "lucide-react";
import { apiRequest, formatRelativeTime } from "../api";
import type { HotRangeItem, OverviewResponse, PerformanceTier } from "../types";

const TIER_STEPS: Array<{
  tier: PerformanceTier;
  label: string;
  range: string;
  activeClass: string;
  barColor: string;
}> = [
  {
    tier: "danger",
    label: "Danger",
    range: "< 5%",
    activeClass: "bg-red-950/70 border-red-500 text-red-200",
    barColor: "#EF4444",
  },
  {
    tier: "very_low",
    label: "Very Low",
    range: "5–14%",
    activeClass: "bg-orange-950/60 border-orange-500 text-orange-200",
    barColor: "#F97316",
  },
  {
    tier: "low",
    label: "Low",
    range: "15–29%",
    activeClass: "bg-amber-950/60 border-amber-500 text-amber-200",
    barColor: "#F59E0B",
  },
  {
    tier: "medium",
    label: "Medium",
    range: "30–49%",
    activeClass: "bg-blue-950/60 border-blue-500 text-blue-200",
    barColor: "#3B82F6",
  },
  {
    tier: "good",
    label: "Good",
    range: "50–74%",
    activeClass: "bg-emerald-950/60 border-emerald-500 text-emerald-200",
    barColor: "#10B981",
  },
  {
    tier: "excellent",
    label: "High",
    range: "75%+",
    activeClass: "bg-violet-950/60 border-violet-500 text-violet-200",
    barColor: "#8B5CF6",
  },
];

const TIER_BADGE_MAP: Record<PerformanceTier, string> = {
  none: "bg-slate-800/80 border-slate-700/70 text-slate-300",
  danger: "bg-red-950/70 border-red-600/80 text-red-200",
  very_low: "bg-orange-950/60 border-orange-600/70 text-orange-200",
  low: "bg-amber-950/60 border-amber-600/70 text-amber-200",
  medium: "bg-blue-950/60 border-blue-600/70 text-blue-200",
  good: "bg-emerald-950/60 border-emerald-600/70 text-emerald-200",
  excellent: "bg-violet-950/60 border-violet-600/70 text-violet-200",
};

interface OverviewTabProps {
  overview: OverviewResponse | null;
  loading: boolean;
  isAdmin: boolean;
  sseConnected: boolean;
  onRefresh: () => void;
  onGoToAdminApi: () => void;
  onFilterNumber: (num: string) => void;
  onRequestRange?: (rangeName: string) => void;
  onOpenLiveFeed?: () => void;
}

export function OverviewTab({
  overview,
  loading,
  isAdmin,
  sseConnected,
  onRefresh,
  onGoToAdminApi,
  onFilterNumber,
  onRequestRange,
  onOpenLiveFeed,
}: OverviewTabProps) {
  const [copiedRange, setCopiedRange] = useState<string | null>(null);
  const [panelView, setPanelView] = useState<"feed" | "system">("feed");
  const [rangeSort, setRangeSort] = useState<"active" | "rate">("rate");
  const [rangeService, setRangeService] = useState("");
  const [availableServices, setAvailableServices] = useState<string[]>([]);
  const [filteredRanges, setFilteredRanges] = useState<HotRangeItem[] | null>(null);
  const [rangesLoading, setRangesLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ availableServices?: string[] }>("/api/dashboard/hot-ranges?sort=rate")
      .then((res) => {
        if (!cancelled && Array.isArray(res.availableServices)) {
          setAvailableServices(res.availableServices);
        }
      })
      .catch(() => {
        // ignore service list load failures
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!rangeService) {
      setFilteredRanges(null);
      setRangesLoading(false);
      return;
    }
    let cancelled = false;
    setRangesLoading(true);
    const params = new URLSearchParams({
      sort: rangeSort,
      service: rangeService,
    });
    apiRequest<{ ranges?: HotRangeItem[]; data?: HotRangeItem[]; availableServices?: string[] }>(
      `/api/dashboard/hot-ranges?${params.toString()}`
    )
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res.ranges)
          ? res.ranges
          : Array.isArray(res.data)
          ? res.data
          : [];
        setFilteredRanges(rows);
        if (Array.isArray(res.availableServices)) {
          setAvailableServices(res.availableServices);
        }
      })
      .catch(() => {
        if (!cancelled) setFilteredRanges([]);
      })
      .finally(() => {
        if (!cancelled) setRangesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rangeService, rangeSort]);

  const RANGE_RATE_BADGE: Record<string, string> = {
    none: "bg-slate-800/80 border-slate-700/70 text-slate-400",
    very_low: "bg-red-950/60 border-red-700/70 text-red-300",
    low: "bg-orange-950/50 border-orange-700/60 text-orange-300",
    medium: "bg-blue-950/50 border-blue-700/60 text-blue-300",
    good: "bg-emerald-950/50 border-emerald-700/60 text-emerald-300",
    high: "bg-violet-950/50 border-violet-700/60 text-violet-300",
  };

  async function copyRange(rangeName: string) {
    try {
      await navigator.clipboard.writeText(rangeName);
      setCopiedRange(rangeName);
      setTimeout(() => setCopiedRange((c) => (c === rangeName ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }
  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-[#0F1629] border border-[#1E2A45] animate-pulse"
            />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-[#0F1629] border border-[#1E2A45] animate-pulse" />
      </div>
    );
  }

  const data = overview;
  const summary = data?.summary;
  const hasTraffic =
    data?.traffic.some((b) => b.messages > 0 || b.requests > 0) ?? false;

  return (
    <div className="space-y-6">
      {/* Pinned announcements */}
      {data?.announcements && data.announcements.length > 0 && (
        <div className="space-y-2.5">
          {data.announcements.map((a) => (
            <div
              key={a.id}
              className={`rounded-xl border px-4 py-3 flex items-start gap-3 text-xs ${
                a.severity === "warning"
                  ? "bg-amber-950/25 border-amber-700/50 text-amber-100"
                  : a.severity === "update"
                  ? "bg-violet-950/25 border-violet-700/50 text-violet-100"
                  : "bg-blue-950/25 border-blue-700/50 text-blue-100"
              }`}
            >
              <Megaphone className="h-4 w-4 shrink-0 mt-0.5 opacity-80" />
              <div className="min-w-0">
                <p className="font-semibold text-white">{a.title}</p>
                <p className="mt-0.5 opacity-85 whitespace-pre-wrap">{a.body}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Configuration notice when gateway API is not yet set (admin only) */}
      {isAdmin && data && !data.connected && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-[#0F1629] border border-[#2B3B63] p-5">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Connect your SMS provider API key to start receiving live OTPs
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Add your Bearer API key and webhook signing secret in Admin Panel → Provider API, or configure it in server environment variables.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToAdminApi}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Configure API</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isAdmin && data?.rateLimitCooldownUntil && (
        <div className="rounded-xl bg-amber-950/30 border border-amber-800/60 px-4 py-3 text-xs text-amber-200">
          Provider API rate limit cooldown active until{" "}
          <span className="font-mono tabular-nums">
            {new Date(data.rateLimitCooldownUntil).toLocaleTimeString()}
          </span>
          . Automatic sync will resume shortly.
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Messages (24h)</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            {summary?.messages24h.toLocaleString() ?? "0"}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary?.totalMessages.toLocaleString() ?? "0"} lifetime
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">API Requests (24h)</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            {summary?.requests24h.toLocaleString() ?? "0"}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary?.totalRequests.toLocaleString() ?? "0"} lifetime
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Assigned Numbers</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            {summary?.totalNumbers.toLocaleString() ?? "0"}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {summary?.activeUsers ?? 0} active users
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          {isAdmin ? (
            <>
              <p className="text-xs text-slate-400">Tracked Earnings</p>
              <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
                ${(summary?.earningsUsd ?? 0).toFixed(3)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500">
                USD · {data?.lastSyncAt ? `Synced ${formatRelativeTime(data.lastSyncAt)}` : "Not synced yet"}
              </p>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-400">Pending Requests</p>
              <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
                {data?.pendingNumberRequestsCount ?? 0}
              </p>
              <p className="mt-1.5 text-xs text-slate-500">
                {data?.hotRanges?.length ?? 0} active ranges · Free approval
              </p>
            </>
          )}
        </div>
      </div>

      {/* Per-user Number Efficiency & OTP Performance */}
      {data?.performance && (() => {
        const perf = data.performance;
        const barColor =
          TIER_STEPS.find((s) => s.tier === perf.tier)?.barColor ?? "#64748B";
        const chartRows = [
          { name: "Assigned", count: perf.assignedNumbersCount, fill: "#3B82F6" },
          { name: "Active (OTP)", count: perf.numbersWithOtpCount, fill: "#10B981" },
          {
            name: "Unused",
            count: perf.wastedNumbersCount,
            fill: perf.tier === "danger" ? "#EF4444" : "#64748B",
          },
        ];
        return (
          <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {perf.tier === "danger" ? (
                  <AlertTriangle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                ) : (
                  <TrendingUp className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Number Efficiency & OTP Conversion
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {perf.hint}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-2xl font-semibold font-mono text-white tabular-nums">
                  {perf.conversionPct}%
                </span>
                <span
                  className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${
                    TIER_BADGE_MAP[perf.tier]
                  }`}
                >
                  {perf.label}
                </span>
              </div>
            </div>

            {perf.tier === "danger" && (
              <div className="rounded-lg bg-red-950/45 border border-red-700/70 px-4 py-3 flex items-start gap-2.5 text-xs text-red-100">
                <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                <p>
                  <span className="font-semibold text-red-200">Danger (&lt; 5% OTP Rate):</span>{" "}
                  Only {perf.numbersWithOtpCount} of {perf.assignedNumbersCount} assigned numbers received an OTP. Use your assigned numbers actively before requesting more so numbers are not wasted.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-7 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-[#090D16] border border-[#1A2540] px-3.5 py-2.5">
                    <p className="text-[11px] text-slate-400">Assigned</p>
                    <p className="text-lg font-semibold font-mono text-blue-300 tabular-nums mt-0.5">
                      {perf.assignedNumbersCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#090D16] border border-[#1A2540] px-3.5 py-2.5">
                    <p className="text-[11px] text-slate-400">Active (OTP)</p>
                    <p className="text-lg font-semibold font-mono text-emerald-300 tabular-nums mt-0.5">
                      {perf.numbersWithOtpCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#090D16] border border-[#1A2540] px-3.5 py-2.5">
                    <p className="text-[11px] text-slate-400">Unused</p>
                    <p
                      className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
                        perf.tier === "danger" ? "text-red-300" : "text-slate-200"
                      }`}
                    >
                      {perf.wastedNumbersCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#090D16] border border-[#1A2540] px-3.5 py-2.5">
                    <p className="text-[11px] text-slate-400">Total OTPs</p>
                    <p className="text-lg font-semibold font-mono text-violet-300 tabular-nums mt-0.5">
                      {perf.totalOtpsReceived}
                    </p>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Conversion Progress</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {perf.numbersWithOtpCount} / {perf.assignedNumbersCount} numbers active
                    </span>
                  </div>
                  <div className="h-2.5 rounded-full bg-[#090D16] border border-[#1A2540] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.max(perf.conversionPct > 0 ? 3 : 0, perf.conversionPct))}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </div>

                {/* Step-by-step Efficiency Ladder */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {TIER_STEPS.map((step) => {
                    const isActive = perf.tier === step.tier;
                    return (
                      <div
                        key={step.tier}
                        className={`rounded-lg border px-2 py-2 text-center transition-colors ${
                          isActive
                            ? step.activeClass
                            : "bg-[#090D16]/70 border-[#1A2540] text-slate-500"
                        }`}
                      >
                        <p className="text-[11px] font-semibold leading-tight">
                          {step.label}
                        </p>
                        <p className="text-[10px] font-mono tabular-nums mt-0.5 opacity-85">
                          {step.range}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-5 h-[190px]">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart
                    data={chartRows}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#1E2A45" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="name"
                      stroke="#94A3B8"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke="#64748B"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      cursor={{ fill: "#19233D", opacity: 0.4 }}
                      contentStyle={{
                        backgroundColor: "#0B1120",
                        borderColor: "#253456",
                        borderRadius: "10px",
                        fontSize: "12px",
                        color: "#E2E8F0",
                      }}
                    />
                    <Bar dataKey="count" name="Numbers" radius={[6, 6, 0, 0]} maxBarSize={52}>
                      {chartRows.map((entry) => (
                        <Cell key={entry.name} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Main 2-column Traffic Chart + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-8 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-white">
                24-Hour Live Traffic
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Incoming OTP messages and customer API requests (UTC)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-blue-500" />
                Messages
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-violet-500" />
                Requests
              </span>
              <button
                type="button"
                onClick={onRefresh}
                className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-[#19233D] transition-colors cursor-pointer"
                aria-label="Refresh traffic chart"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-[280px] relative">
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={data?.traffic || []}>
                <defs>
                  <linearGradient id="blueFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="violetFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8B5CF6" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#8B5CF6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#1E2A45" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="#64748B"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="#64748B"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0B1120",
                    borderColor: "#253456",
                    borderRadius: "10px",
                    fontSize: "12px",
                    color: "#E2E8F0",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="messages"
                  name="Messages"
                  stroke="#3B82F6"
                  strokeWidth={2}
                  fill="url(#blueFill)"
                />
                <Area
                  type="monotone"
                  dataKey="requests"
                  name="API Requests"
                  stroke="#8B5CF6"
                  strokeWidth={2}
                  fill="url(#violetFill)"
                />
              </AreaChart>
            </ResponsiveContainer>

            {!hasTraffic && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <p className="text-xs text-slate-400 bg-[#090D16]/90 border border-[#1E2A45] px-3.5 py-2 rounded-lg">
                  Waiting for live messages or API requests
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Live SMS Feed (masked, zero account activity) */}
        <section className="lg:col-span-4 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            {isAdmin ? (
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#090D16] border border-[#1E2A45] rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setPanelView("feed")}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    panelView === "feed" ? "bg-[#19233D] text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Live Feed
                </button>
                <button
                  type="button"
                  onClick={() => setPanelView("system")}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    panelView === "system" ? "bg-[#19233D] text-white" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  System
                </button>
              </div>
            ) : (
              <h2 className="text-sm font-semibold text-white">Live SMS Feed</h2>
            )}
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  sseConnected ? "bg-emerald-500 animate-pulse" : "bg-slate-500"
                }`}
              />
              <span>{sseConnected ? "Listening" : "Reconnecting"}</span>
            </span>
          </div>

          {(!isAdmin || panelView === "feed") ? (
            <div className="flex-1 flex flex-col">
              <div className="flex-1 space-y-2.5 max-h-[275px] overflow-y-auto pr-1">
                {data?.liveFeed && data.liveFeed.length > 0 ? (
                  data.liveFeed.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg bg-[#090D16] border border-[#1A2540] p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {item.rangeName}
                          </p>
                          <p className="text-[11px] font-mono text-blue-300 tabular-nums">
                            {item.numberMasked}
                          </p>
                        </div>
                        <span className="text-[10px] text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        From <span className="text-slate-200 font-medium">{item.source}</span>
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed line-clamp-2 break-words">
                        {item.messageMasked}
                      </p>
                      <div className="flex items-center justify-end gap-3 pt-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => copyRange(item.rangeName)}
                          className="inline-flex items-center gap-1 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {copiedRange === item.rangeName ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        {onRequestRange && (
                          <button
                            type="button"
                            onClick={() => onRequestRange(item.rangeName)}
                            className="inline-flex items-center gap-1 text-violet-300 hover:text-white cursor-pointer"
                          >
                            <Send className="h-3 w-3" />
                            <span>Request</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-12 text-center">
                    <p className="text-xs text-slate-500">
                      Waiting for live OTP traffic. Masked SMS previews will appear here as messages arrive.
                    </p>
                  </div>
                )}
              </div>
              {onOpenLiveFeed && (
                <button
                  type="button"
                  onClick={onOpenLiveFeed}
                  className="mt-3 pt-2.5 border-t border-[#1A2540] inline-flex items-center justify-center gap-1.5 text-xs text-blue-300 hover:text-white cursor-pointer"
                >
                  <span>Open full Live Feed</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="flex-1 divide-y divide-[#1A2540] max-h-[300px] overflow-y-auto pr-1">
              {data && data.recentActivity.length > 0 ? (
                data.recentActivity.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-xs font-medium text-slate-100 truncate">
                        {item.title}
                      </p>
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                ))
              ) : (
                <div className="py-12 text-center">
                  <p className="text-xs text-slate-500">
                    No system activity recorded yet.
                  </p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Active Working Ranges (Hot Ranges) */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1E2A45] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-white">Active Working Ranges</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Live success-rate ranking so you can copy the best-performing ranges and request numbers.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={rangeService}
              onChange={(e) => setRangeService(e.target.value)}
              aria-label="Filter ranges by service"
              className="rounded-lg bg-[#090D16] border border-[#1E2A45] px-2.5 py-1.5 text-[11px] text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40 cursor-pointer"
            >
              <option value="">All Services</option>
              {availableServices.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#090D16] border border-[#1E2A45] rounded-lg text-[11px]">
              <button
                type="button"
                onClick={() => setRangeSort("rate")}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  rangeSort === "rate" ? "bg-[#19233D] text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Highest Rate
              </button>
              <button
                type="button"
                onClick={() => setRangeSort("active")}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                  rangeSort === "active" ? "bg-[#19233D] text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Most Active
              </button>
            </div>
            {onRequestRange && (
              <button
                type="button"
                onClick={() => onRequestRange("")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Request Numbers</span>
              </button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-6">Range</th>
                <th className="py-3 px-4 whitespace-nowrap">Success Rate</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  {rangeService ? `${rangeService} OTP / 24h` : "1h / 24h Traffic"}
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Free</th>
                <th className="py-3 px-4">Top Services</th>
                <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {rangesLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="py-3.5 px-6">
                      <div className="h-4 rounded bg-[#18233D] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : (() => {
                const sourceRows = rangeService
                  ? filteredRanges ?? []
                  : data?.hotRanges ?? [];
                if (sourceRows.length === 0) {
                  return (
                    <tr>
                      <td colSpan={6} className="py-8 px-6 text-center text-slate-500">
                        {rangeService
                          ? `No active working ranges received ${rangeService} OTPs in the last 24 hours.`
                          : "No active working ranges detected yet. Ranges will appear here as live traffic flows in."}
                      </td>
                    </tr>
                  );
                }
                const ranked = rangeService
                  ? sourceRows.slice(0, 8)
                  : [...sourceRows]
                      .sort((a, b) => {
                        if (rangeSort === "rate") {
                          if ((b.successRatePct ?? 0) !== (a.successRatePct ?? 0)) {
                            return (b.successRatePct ?? 0) - (a.successRatePct ?? 0);
                          }
                          if ((b.numbersWithOtpCount ?? 0) !== (a.numbersWithOtpCount ?? 0)) {
                            return (b.numbersWithOtpCount ?? 0) - (a.numbersWithOtpCount ?? 0);
                          }
                        }
                        if (b.messages1h !== a.messages1h) return b.messages1h - a.messages1h;
                        return b.messages24h - a.messages24h;
                      })
                      .slice(0, 8);
                return ranked.map((r, idx) => (
                  <tr key={r.rangeName} className="hover:bg-[#141E36]/60 transition-colors">
                    <td className="py-3 px-6 font-medium text-white whitespace-nowrap">
                      <span className="inline-flex items-center gap-2">
                        <span className="text-[10px] font-mono text-slate-500">#{idx + 1}</span>
                        <span>{r.rangeName}</span>
                      </span>
                      {r.lastMessageAt && (
                        <p className="text-[11px] text-slate-500 font-normal">
                          Active {formatRelativeTime(r.lastMessageAt)}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-white tabular-nums">
                          {(r.successRatePct ?? 0).toFixed(1)}%
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                            RANGE_RATE_BADGE[r.successTier || "none"]
                          }`}
                        >
                          {r.successLabel || "No Data"}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 font-mono tabular-nums mt-0.5">
                        {rangeService
                          ? `${r.serviceOtps24h ?? 0} ${rangeService} OTP`
                          : `${r.numbersWithOtpCount ?? 0}/${r.numberCount || r.numbersWithOtpCount || 0} active`}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {rangeService ? (
                        <>
                          <span className="text-emerald-300">{r.serviceOtps24h ?? 0}</span>
                          <span className="text-slate-600 mx-1">/</span>
                          <span className="text-slate-300">{r.serviceMessages24h ?? r.messages24h}</span>
                        </>
                      ) : (
                        <>
                          <span className="text-emerald-300">{r.messages1h}</span>
                          <span className="text-slate-600 mx-1">/</span>
                          <span className="text-slate-300">{r.messages24h}</span>
                        </>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-blue-300 tabular-nums whitespace-nowrap">
                      {r.unassignedCount}
                    </td>
                    <td className="py-3 px-4 text-slate-400">
                      {r.topSources.length > 0 ? r.topSources.join(", ") : "—"}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => copyRange(r.rangeName)}
                          className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
                        >
                          {copiedRange === r.rangeName ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        {onRequestRange && (
                          <button
                            type="button"
                            onClick={() => onRequestRange(r.rangeName)}
                            className="inline-flex items-center gap-1 text-violet-300 hover:text-white cursor-pointer"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Request</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ));
              })()}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Top Numbers + Top Sources */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6">
          <h2 className="text-sm font-semibold text-white mb-4">Top Numbers</h2>
          {data && data.topNumbers.length > 0 ? (
            <div className="divide-y divide-[#1A2540]">
              {data.topNumbers.map((row) => (
                <div
                  key={row.number}
                  className="py-2.5 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onFilterNumber(row.number)}
                      className="font-mono text-blue-400 hover:text-blue-300 tabular-nums cursor-pointer"
                    >
                      {row.number}
                    </button>
                    {row.range_name && (
                      <p className="text-slate-500 truncate mt-0.5">
                        {row.range_name}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-slate-200 tabular-nums whitespace-nowrap shrink-0">
                    {row.count} msgs
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-6">
              No number traffic recorded yet.
            </p>
          )}
        </section>

        <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6">
          <h2 className="text-sm font-semibold text-white mb-4">Top Services</h2>
          {data && data.topSources.length > 0 ? (
            <div className="divide-y divide-[#1A2540]">
              {data.topSources.map((row) => {
                const max = data.topSources[0]?.count || 1;
                const pct = Math.max(6, Math.round((row.count / max) * 100));
                return (
                  <div key={row.source} className="py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-200 font-medium">
                        {row.source}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {row.count}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#19233D] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-500 to-violet-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-6">
              No service sources detected yet.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
