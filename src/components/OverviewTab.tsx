import { useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { ArrowRight, RefreshCw, Megaphone, Flame, Copy, Check, Send } from "lucide-react";
import { formatRelativeTime } from "../api";
import type { OverviewResponse } from "../types";

interface OverviewTabProps {
  overview: OverviewResponse | null;
  loading: boolean;
  isAdmin: boolean;
  sseConnected: boolean;
  onRefresh: () => void;
  onGoToAdminApi: () => void;
  onFilterNumber: (num: string) => void;
  onRequestRange?: (rangeName: string) => void;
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
}: OverviewTabProps) {
  const [copiedRange, setCopiedRange] = useState<string | null>(null);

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

        {/* Live Activity Feed */}
        <section className="lg:col-span-4 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-white">Live Activity</h2>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  sseConnected ? "bg-emerald-500" : "bg-slate-500"
                }`}
              />
              <span>{sseConnected ? "Streaming" : "Reconnecting"}</span>
            </span>
          </div>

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
                  {isAdmin
                    ? "No activity recorded yet. Incoming OTPs, webhooks, and API calls will stream here in real time."
                    : "No activity recorded yet. Incoming OTPs for your assigned numbers will stream here in real time."}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Active Working Ranges (Hot Ranges) */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1E2A45] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-white">Active Working Ranges</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Copy any busy range and request numbers from admin — OTP codes stay strictly private per account.
              </p>
            </div>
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
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-3 px-6">Range</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">1h / 24h Traffic</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Free</th>
                <th className="py-3 px-4">Top Services</th>
                <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {data?.hotRanges && data.hotRanges.length > 0 ? (
                data.hotRanges.slice(0, 8).map((r) => (
                  <tr key={r.rangeName} className="hover:bg-[#141E36]/60 transition-colors">
                    <td className="py-3 px-6 font-medium text-white whitespace-nowrap">
                      {r.rangeName}
                      {r.lastMessageAt && (
                        <p className="text-[11px] text-slate-500 font-normal">
                          Active {formatRelativeTime(r.lastMessageAt)}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-emerald-300">{r.messages1h}</span>
                      <span className="text-slate-600 mx-1">/</span>
                      <span className="text-slate-300">{r.messages24h}</span>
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
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 px-6 text-center text-slate-500">
                    No active working ranges detected yet. Ranges will appear here as live traffic flows in.
                  </td>
                </tr>
              )}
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
