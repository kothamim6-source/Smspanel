import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Bell,
  Save,
  Flag,
  Clock,
} from "lucide-react";
import { apiRequest, formatDateTime, formatRelativeTime } from "../api";
import type { RangeAlertSettings, RangeHealthAlert } from "../types";

interface RangeHealthResponse {
  success: boolean;
  telegramBotConfigured: boolean;
  settings: RangeAlertSettings;
  alerts: RangeHealthAlert[];
  summary: {
    total: number;
    critical: number;
    downtime: number;
    quality: number;
  };
}

export function AdminRangeHealthPanel() {
  const [settings, setSettings] = useState<RangeAlertSettings>({
    enabled: true,
    downtimeMinutes: 60,
    badReportThreshold: 2,
    telegramAlertEnabled: false,
    telegramChatId: "",
    lastCheckedAt: null,
  });
  const [alerts, setAlerts] = useState<RangeHealthAlert[]>([]);
  const [summary, setSummary] = useState({ total: 0, critical: 0, downtime: 0, quality: 0 });
  const [telegramBotConfigured, setTelegramBotConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<RangeHealthResponse>("/api/admin/range-alerts");
      setSettings(res.settings);
      setAlerts(res.alerts);
      setSummary(res.summary);
      setTelegramBotConfigured(res.telegramBotConfigured);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load range health alerts.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiRequest<RangeHealthResponse>("/api/admin/range-alerts", {
        method: "PUT",
        body: JSON.stringify({
          enabled: settings.enabled,
          downtimeMinutes: settings.downtimeMinutes,
          badReportThreshold: settings.badReportThreshold,
          telegramAlertEnabled: settings.telegramAlertEnabled,
          telegramChatId: settings.telegramChatId.trim(),
        }),
      });
      setSettings(res.settings);
      setAlerts(res.alerts);
      setSummary(res.summary);
      setTelegramBotConfigured(res.telegramBotConfigured);
      setNotice({ tone: "success", text: "Range health monitor settings saved." });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save monitor settings.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRunCheck() {
    setChecking(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        notifiedCount: number;
        alerts: RangeHealthAlert[];
        lastCheckedAt: string | null;
        summary: { total: number; critical: number; downtime: number; quality: number };
      }>("/api/admin/range-alerts/check", { method: "POST" });
      setAlerts(res.alerts);
      setSummary(res.summary);
      setSettings((s) => ({ ...s, lastCheckedAt: res.lastCheckedAt }));
      setNotice({
        tone: "success",
        text:
          res.notifiedCount > 0
            ? `Check complete: ${res.summary.total} alert(s) active, Telegram alert sent.`
            : `Check complete: ${res.summary.total} alert(s) active.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Health check failed.",
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Activity className="h-4 w-4 text-amber-400" />
            <span>Range Downtime &amp; Quality Monitor</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Automatically flags active ranges that stop receiving OTPs or accumulate pending bad-number reports.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={checking}
            onClick={handleRunCheck}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-950/50 border border-amber-700/60 hover:bg-amber-900/50 text-xs text-amber-200 disabled:opacity-50 cursor-pointer"
          >
            <Bell className={`h-3.5 w-3.5 ${checking ? "animate-pulse" : ""}`} />
            <span>{checking ? "Checking..." : "Run Check"}</span>
          </button>
          <button
            type="button"
            onClick={loadHealth}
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

      {/* Summary KPI cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Active Alerts</p>
          <p className="text-xl font-semibold font-mono text-white tabular-nums mt-1">{summary.total}</p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Critical</p>
          <p className={`text-xl font-semibold font-mono tabular-nums mt-1 ${summary.critical > 0 ? "text-red-300" : "text-slate-300"}`}>
            {summary.critical}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Silent Ranges</p>
          <p className={`text-xl font-semibold font-mono tabular-nums mt-1 ${summary.downtime > 0 ? "text-amber-300" : "text-slate-300"}`}>
            {summary.downtime}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-[11px] text-slate-400">Quality Spikes</p>
          <p className={`text-xl font-semibold font-mono tabular-nums mt-1 ${summary.quality > 0 ? "text-orange-300" : "text-slate-300"}`}>
            {summary.quality}
          </p>
        </div>
      </div>

      {/* Live alerts table */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1E2A45] flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold text-white">Detected Alerts</h3>
          <span className="text-[11px] text-slate-500 font-mono">
            {settings.lastCheckedAt ? `Checked ${formatRelativeTime(settings.lastCheckedAt)}` : "Live evaluation"}
          </span>
        </div>
        {loading ? (
          <p className="py-10 text-center text-xs text-slate-500">Checking range health...</p>
        ) : alerts.length === 0 ? (
          <div className="py-10 px-4 flex flex-col items-center justify-center gap-2 text-center">
            <CheckCircle2 className="h-6 w-6 text-emerald-400" />
            <p className="text-xs text-emerald-200 font-medium">All active ranges look healthy</p>
            <p className="text-[11px] text-slate-500">
              No silent ranges or high bad-number report spikes detected right now.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#18233D]">
            {alerts.map((a) => (
              <div key={a.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  {a.kind === "downtime" ? (
                    <Clock className={`h-4 w-4 shrink-0 mt-0.5 ${a.severity === "critical" ? "text-red-400" : "text-amber-400"}`} />
                  ) : (
                    <Flag className={`h-4 w-4 shrink-0 mt-0.5 ${a.severity === "critical" ? "text-red-400" : "text-orange-400"}`} />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-white">{a.title}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-medium uppercase ${
                          a.severity === "critical"
                            ? "bg-red-950/60 border-red-700/70 text-red-200"
                            : "bg-amber-950/50 border-amber-700/60 text-amber-200"
                        }`}
                      >
                        {a.severity}
                      </span>
                    </div>
                    <p className="text-slate-400 mt-0.5">{a.detail}</p>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                  {a.lastMessageAt ? `Last SMS: ${formatDateTime(a.lastMessageAt)}` : "No recent SMS"}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Monitor settings */}
      <form onSubmit={handleSave} className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-white">Alert Thresholds &amp; Telegram Delivery</h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => setSettings((s) => ({ ...s, enabled: e.target.checked }))}
              className="rounded border-[#1E2A45] bg-[#0B1120] accent-blue-500"
            />
            Monitor Enabled
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Downtime Silence (minutes)</label>
            <input
              type="number"
              min={10}
              max={1440}
              value={settings.downtimeMinutes}
              onChange={(e) => setSettings((s) => ({ ...s, downtimeMinutes: Number(e.target.value) }))}
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Bad Reports Threshold</label>
            <input
              type="number"
              min={1}
              max={50}
              value={settings.badReportThreshold}
              onChange={(e) => setSettings((s) => ({ ...s, badReportThreshold: Number(e.target.value) }))}
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs text-slate-400">Admin Telegram Chat ID (optional)</label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.telegramAlertEnabled}
                  onChange={(e) => setSettings((s) => ({ ...s, telegramAlertEnabled: e.target.checked }))}
                  className="rounded border-[#1E2A45] bg-[#0B1120] accent-blue-500"
                />
                Push Alerts
              </label>
            </div>
            <input
              type="text"
              value={settings.telegramChatId}
              onChange={(e) => setSettings((s) => ({ ...s, telegramChatId: e.target.value }))}
              placeholder={telegramBotConfigured ? "e.g. 123456789 or @admin_alerts" : "Configure bot token first"}
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white placeholder-slate-500"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-slate-500">
            {telegramBotConfigured
              ? "Server Telegram bot ready. Duplicate alerts are muted for 6 hours."
              : "Set a Telegram Bot Token under the API settings tab to enable push notifications."}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save Settings"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
