import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Webhook,
  ShieldCheck,
  Send,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Pencil,
  Activity,
} from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { PublicUser, UserAlertSettings } from "../types";

interface AlertsTabProps {
  user: PublicUser;
  onUserUpdated: (user: PublicUser) => void;
}

export default function AlertsTab({ user, onUserUpdated }: AlertsTabProps) {
  const [settings, setSettings] = useState<UserAlertSettings>({
    telegramEnabled: false,
    telegramChatId: "",
    webhookEnabled: false,
    webhookUrl: "",
    webhookSecretConfigured: false,
    sourcesFilter: [],
    lastTriggeredAt: null,
    lastStatus: "idle",
  });
  const [telegramBotConfigured, setTelegramBotConfigured] = useState(false);
  const [webhookSecretInput, setWebhookSecretInput] = useState("");
  const [editingSecret, setEditingSecret] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedWhSecret, setCopiedWhSecret] = useState(false);
  const [rotatingSecret, setRotatingSecret] = useState(false);
  const [sourcesText, setSourcesText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [testingWh, setTestingWh] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 2FA state
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [twoFaBusy, setTwoFaBusy] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        telegramBotConfigured: boolean;
        settings: UserAlertSettings;
      }>("/api/alerts/settings");
      setSettings(res.settings);
      setTelegramBotConfigured(res.telegramBotConfigured);
      setSourcesText(res.settings.sourcesFilter.join(", "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alert settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveAlerts = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const sourcesFilter = sourcesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiRequest<{
        success: boolean;
        telegramBotConfigured: boolean;
        settings: UserAlertSettings;
      }>("/api/alerts/settings", {
        method: "PUT",
        body: JSON.stringify({
          telegramEnabled: settings.telegramEnabled,
          telegramChatId: settings.telegramChatId,
          webhookEnabled: settings.webhookEnabled,
          webhookUrl: settings.webhookUrl,
          webhookSecret: webhookSecretInput.trim() || undefined,
          sourcesFilter,
        }),
      });
      setSettings(res.settings);
      setTelegramBotConfigured(res.telegramBotConfigured);
      setWebhookSecretInput("");
      setEditingSecret(false);
      setNotice("Alert settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save alert settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleRotateWebhookSecret = async () => {
    setRotatingSecret(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        secret: string;
        settings: UserAlertSettings;
      }>("/api/alerts/webhook/rotate-secret", { method: "POST" });
      setSettings(res.settings);
      setRevealedSecret(res.secret);
      setEditingSecret(false);
      setWebhookSecretInput("");
      setNotice("New webhook signing secret generated. Copy it now—it will stay masked after you leave.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate webhook secret.");
    } finally {
      setRotatingSecret(false);
    }
  };

  const handleCopyRevealedSecret = async () => {
    if (!revealedSecret) return;
    try {
      await navigator.clipboard.writeText(revealedSecret);
      setCopiedWhSecret(true);
      setTimeout(() => setCopiedWhSecret(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; message: string }>("/api/alerts/test-telegram", {
        method: "POST",
        body: JSON.stringify({ chatId: settings.telegramChatId }),
      });
      setNotice(res.message);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Telegram test failed.");
    } finally {
      setTestingTg(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWh(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; message: string }>("/api/alerts/test-webhook", {
        method: "POST",
        body: JSON.stringify({ webhookUrl: settings.webhookUrl }),
      });
      setNotice(res.message);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Webhook test failed.");
    } finally {
      setTestingWh(false);
    }
  };

  const handleStart2fa = async () => {
    setTwoFaBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; secret: string; otpauthUri: string }>("/api/auth/2fa/setup", {
        method: "POST",
      });
      setSetupSecret(res.secret);
      setSetupUri(res.otpauthUri);
      setTwoFaCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start 2FA setup.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleEnable2fa = async () => {
    setTwoFaBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; user: PublicUser }>("/api/auth/2fa/enable", {
        method: "POST",
        body: JSON.stringify({ code: twoFaCode }),
      });
      onUserUpdated(res.user);
      setSetupSecret(null);
      setSetupUri(null);
      setTwoFaCode("");
      setNotice("Two-factor authentication is now enabled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification code rejected.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleDisable2fa = async () => {
    setTwoFaBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; user: PublicUser }>("/api/auth/2fa/disable", {
        method: "POST",
        body: JSON.stringify({ password: disablePassword, code: disableCode }),
      });
      onUserUpdated(res.user);
      setDisablePassword("");
      setDisableCode("");
      setNotice("Two-factor authentication has been disabled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disable 2FA.");
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleCopySecret = async () => {
    if (!setupSecret) return;
    await navigator.clipboard.writeText(setupSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-400">Loading alert and security preferences...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white tracking-tight">Alerts & Security</h2>
        <p className="text-sm text-slate-400 mt-1">
          Receive instant OTP alerts on Telegram or your HTTPS webhook, and protect your account with 2FA.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Telegram Alert Card */}
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Bell className="w-5 h-5 text-blue-400" />
              <div>
                <h3 className="text-sm font-medium text-white">Telegram Push Alerts</h3>
                <p className="text-xs text-slate-400">
                  {telegramBotConfigured
                    ? "Server Telegram bot is connected."
                    : "Bot token not configured yet on server."}
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.telegramEnabled}
                onChange={(e) => setSettings((s) => ({ ...s, telegramEnabled: e.target.checked }))}
                className="rounded border-[#1E2A45] bg-[#0B1120]"
              />
              Enable
            </label>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Telegram Chat ID</label>
            <input
              type="text"
              value={settings.telegramChatId}
              onChange={(e) => setSettings((s) => ({ ...s, telegramChatId: e.target.value }))}
              placeholder="e.g. 123456789 or @channelname"
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-500">
              Last alert: {settings.lastTriggeredAt ? formatDateTime(settings.lastTriggeredAt) : "Never"}
            </span>
            <button
              onClick={handleTestTelegram}
              disabled={testingTg || !settings.telegramChatId}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2A45] hover:border-blue-500/50 text-xs text-slate-200 disabled:opacity-50 transition"
            >
              <Send className="w-3.5 h-3.5" />
              {testingTg ? "Sending..." : "Send Test"}
            </button>
          </div>
        </div>

        {/* Personal Webhook Card */}
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Webhook className="w-5 h-5 text-violet-400" />
              <div>
                <h3 className="text-sm font-medium text-white">Personal HTTPS Webhook</h3>
                <p className="text-xs text-slate-400">Receive signed JSON payloads on every new OTP.</p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.webhookEnabled}
                onChange={(e) => setSettings((s) => ({ ...s, webhookEnabled: e.target.checked }))}
                className="rounded border-[#1E2A45] bg-[#0B1120]"
              />
              Enable
            </label>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Webhook URL (HTTPS only)</label>
            <input
              type="url"
              value={settings.webhookUrl}
              onChange={(e) => setSettings((s) => ({ ...s, webhookUrl: e.target.value }))}
              placeholder="https://example.com/webhooks/otp"
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5 gap-2">
              <label className="text-xs text-slate-400">HMAC Signing Secret</label>
              <button
                type="button"
                onClick={handleRotateWebhookSecret}
                disabled={rotatingSecret}
                className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${rotatingSecret ? "animate-spin" : ""}`} />
                {settings.webhookSecretConfigured ? "Rotate Secret" : "Generate Secret"}
              </button>
            </div>
            {revealedSecret && (
              <div className="mb-2 flex items-center gap-2 rounded-lg bg-emerald-950/35 border border-emerald-700/60 px-3 py-2">
                <code className="flex-1 text-xs font-mono text-emerald-200 break-all">{revealedSecret}</code>
                <button
                  type="button"
                  onClick={handleCopyRevealedSecret}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-900/60 text-[11px] text-emerald-100 cursor-pointer shrink-0"
                >
                  {copiedWhSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedWhSecret ? "Copied" : "Copy"}
                </button>
              </div>
            )}
            {settings.webhookSecretConfigured && !editingSecret ? (
              <div className="flex items-center gap-2">
                <div className="flex-1 px-3 py-2 rounded-lg bg-[#0B1120] border border-emerald-700/40 text-sm text-emerald-200 font-mono flex items-center justify-between gap-2">
                  <span>{settings.webhookSecretMasked || "••••••••••••"}</span>
                  <span className="text-[10px] font-sans font-medium text-emerald-300">Saved</span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSecret(true)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#1E2A45] hover:border-violet-500/50 text-xs text-slate-200 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={webhookSecretInput}
                  onChange={(e) => setWebhookSecretInput(e.target.value)}
                  placeholder="Signed as X-Panel-Signature: sha256=..."
                  className="flex-1 px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                />
                {settings.webhookSecretConfigured && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSecret(false);
                      setWebhookSecretInput("");
                    }}
                    className="px-3 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
            <span>Headers: <code className="font-mono text-slate-400">X-Panel-Event</code>, <code className="font-mono text-slate-400">X-Panel-Signature</code></span>
            <button
              type="button"
              onClick={handleTestWebhook}
              disabled={testingWh || !settings.webhookUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2A45] hover:border-violet-500/50 text-xs text-slate-200 disabled:opacity-50 transition cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {testingWh ? "Sending..." : "Test Webhook"}
            </button>
          </div>
        </div>
      </div>

      {/* Recent Webhook Delivery Logs */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1E2A45] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-violet-400" />
            <h3 className="text-sm font-medium text-white">Recent Webhook Deliveries</h3>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {settings.webhookLogs?.length ?? 0} logged
          </span>
        </div>
        {settings.webhookLogs && settings.webhookLogs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1E2A45] text-slate-400 font-medium">
                  <th className="py-2.5 px-5">Event</th>
                  <th className="py-2.5 px-4">Result</th>
                  <th className="py-2.5 px-4 text-right">Latency</th>
                  <th className="py-2.5 px-4">Details</th>
                  <th className="py-2.5 px-5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18233D]">
                {settings.webhookLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#141E36]/50">
                    <td className="py-2.5 px-5 font-mono text-slate-200 whitespace-nowrap">{log.event}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-mono ${
                          log.ok
                            ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-300"
                            : "bg-red-950/50 border-red-700/60 text-red-300"
                        }`}
                      >
                        {log.statusCode ? `HTTP ${log.statusCode}` : log.ok ? "OK" : "ERR"}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {log.latencyMs}ms
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 truncate max-w-[260px]" title={log.error || "Delivered"}>
                      {log.error || "Delivered"}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-6 text-xs text-slate-500 text-center">
            No webhook deliveries yet. Enable your HTTPS webhook above and click Test Webhook to verify.
          </p>
        )}
      </div>

      {/* Source Filter & Save Bar */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex-1">
          <label className="block text-xs text-slate-400 mb-1.5">
            Optional Service Filter (comma-separated, leave blank for all services)
          </label>
          <input
            type="text"
            value={sourcesText}
            onChange={(e) => setSourcesText(e.target.value)}
            placeholder="e.g. Google, WhatsApp, Telegram"
            className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
          <p className="text-xs text-slate-500 mt-1.5">Status: {settings.lastStatus || "idle"}</p>
        </div>
        <button
          onClick={handleSaveAlerts}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition"
        >
          {saving ? "Saving..." : "Save Alert Settings"}
        </button>
      </div>

      {/* Two-Factor Authentication Card */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className={`w-5 h-5 ${user.twoFactorEnabled ? "text-emerald-400" : "text-slate-400"}`} />
            <div>
              <h3 className="text-sm font-medium text-white">Two-Factor Authentication (TOTP)</h3>
              <p className="text-xs text-slate-400">
                Use Google Authenticator, Authy, or 1Password to require a 6-digit code at sign-in.
              </p>
            </div>
          </div>
          <span
            className={`text-xs font-medium ${user.twoFactorEnabled ? "text-emerald-400" : "text-slate-500"}`}
          >
            {user.twoFactorEnabled ? "Enabled" : "Not enabled"}
          </span>
        </div>

        {!user.twoFactorEnabled && !setupSecret && (
          <button
            onClick={handleStart2fa}
            disabled={twoFaBusy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Set Up Authenticator App
          </button>
        )}

        {!user.twoFactorEnabled && setupSecret && (
          <div className="rounded-lg bg-[#0B1120] border border-[#1E2A45] p-4 space-y-4">
            <div>
              <p className="text-xs text-slate-400 mb-1.5">1. Add this setup key manually in your authenticator app:</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded bg-[#090D16] border border-[#1E2A45] text-sm font-mono text-blue-300 tracking-wider break-all">
                  {setupSecret}
                </code>
                <button
                  onClick={handleCopySecret}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded bg-[#1E2A45] hover:bg-slate-700 text-xs text-white transition"
                >
                  {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSecret ? "Copied" : "Copy"}
                </button>
              </div>
              {setupUri && (
                <p className="text-[11px] text-slate-500 mt-2 break-all font-mono">
                  URI: {setupUri}
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="block text-xs text-slate-400 mb-1.5">2. Enter the 6-digit code to activate:</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={twoFaCode}
                  onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  className="w-full sm:w-48 px-3 py-2 rounded-lg bg-[#090D16] border border-[#1E2A45] text-sm font-mono text-white tracking-[0.25em] focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleEnable2fa}
                  disabled={twoFaBusy || twoFaCode.length !== 6}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition"
                >
                  Verify & Enable
                </button>
                <button
                  onClick={() => {
                    setSetupSecret(null);
                    setSetupUri(null);
                    setTwoFaCode("");
                  }}
                  className="px-3 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300 hover:text-white transition"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {user.twoFactorEnabled && (
          <div className="rounded-lg bg-[#0B1120] border border-[#1E2A45] p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Current Password</label>
              <input
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                placeholder="Required to disable"
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-[#1E2A45] text-sm text-white focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">6-digit Code (optional check)</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-[#1E2A45] text-sm font-mono text-white tracking-[0.2em] focus:outline-none focus:border-rose-500"
              />
            </div>
            <button
              onClick={handleDisable2fa}
              disabled={twoFaBusy || !disablePassword}
              className="px-4 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white transition"
            >
              Disable 2FA
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
