import React, { useEffect, useState, useCallback } from "react";
import {
  Users,
  SlidersHorizontal,
  Webhook,
  Plus,
  Ban,
  CheckCircle2,
  Pencil,
  KeyRound,
  Trash2,
  RefreshCw,
  Copy,
  Check,
  X,
  Wallet,
  ScrollText,
  Clock,
  Globe2,
  ArrowDownLeft,
  ArrowUpRight,
  LifeBuoy,
  Bell,
  HardDrive,
  Phone,
  Flag,
  Activity,
  Undo2,
  Upload,
} from "lucide-react";
import { apiRequest, formatDateTime, formatRelativeTime } from "../api";
import type {
  AdminIvasmsConfig,
  AllocationMode,
  BillingSettings,
  BillingTransaction,
  DepositRequest,
  PerformanceTier,
  PublicUser,
  RetentionOverview,
  WebhookLogEntry,
} from "../types";
import { ApiLogsPanel } from "./ApiLogsPanel";
import { AdminSupportPanel } from "./AdminSupportPanel";
import { AdminBackupPanel } from "./AdminBackupPanel";
import { AdminNumberRequestsPanel } from "./AdminNumberRequestsPanel";
import { AdminNumberReportsPanel } from "./AdminNumberReportsPanel";
import { AdminRangeHealthPanel } from "./AdminRangeHealthPanel";
import { AdminReturnNumbersPanel } from "./AdminReturnNumbersPanel";
import { AdminRangeImportPanel } from "./AdminRangeImportPanel";

const PERF_BADGE_CLASS: Record<PerformanceTier, string> = {
  none: "bg-slate-800/80 text-slate-400 border-slate-700/70",
  danger: "bg-red-950/60 text-red-300 border-red-700/70",
  very_low: "bg-orange-950/50 text-orange-300 border-orange-700/60",
  low: "bg-amber-950/50 text-amber-300 border-amber-700/60",
  medium: "bg-blue-950/50 text-blue-300 border-blue-700/60",
  good: "bg-emerald-950/50 text-emerald-300 border-emerald-700/60",
  excellent: "bg-violet-950/50 text-violet-300 border-violet-700/60",
};

export type AdminSubTab =
  | "requests"
  | "import"
  | "pool"
  | "flagged"
  | "health"
  | "users"
  | "billing"
  | "apilogs"
  | "retention"
  | "provider"
  | "webhooks"
  | "support"
  | "backup";

interface AdminTabProps {
  currentUserId: string;
  initialSubTab?: AdminSubTab;
  onSyncComplete: () => void;
}

interface RangeOption {
  name: string;
  numberCount: number;
}

export function AdminTab({
  currentUserId,
  initialSubTab = "users",
  onSyncComplete,
}: AdminTabProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>(initialSubTab);

  // Users state
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [availableRanges, setAvailableRanges] = useState<RangeOption[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [userSearch, setUserSearch] = useState("");
  const [editingUser, setEditingUser] = useState<PublicUser | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [balanceUser, setBalanceUser] = useState<PublicUser | null>(null);
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [revealedKeyBanner, setRevealedKeyBanner] = useState<{
    username: string;
    apiKey: string;
  } | null>(null);
  const [copiedBannerKey, setCopiedBannerKey] = useState(false);

  // Form states for Create/Edit User
  const [formUsername, setFormUsername] = useState("");
  const [formDisplayName, setFormDisplayName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formRole, setFormRole] = useState<"user" | "admin">("user");
  const [formIsReseller, setFormIsReseller] = useState(false);
  const [formRateLimit, setFormRateLimit] = useState("30");
  const [formCustomCost, setFormCustomCost] = useState("");
  const [formNotes, setFormNotes] = useState("");
  const [formAllocMode, setFormAllocMode] = useState<AllocationMode>("all");
  const [formAllowedRanges, setFormAllowedRanges] = useState<string[]>([]);
  const [formRangeInput, setFormRangeInput] = useState("");
  const [formAllowedNumbersText, setFormAllowedNumbersText] = useState("");

  // Billing state
  const [billingSettings, setBillingSettings] = useState<BillingSettings | null>(null);
  const [billingSummary, setBillingSummary] = useState<{
    totalUserBalanceUsd: number;
    totalDepositedUsd: number;
    totalSpentUsd: number;
    pendingDepositsCount: number;
  } | null>(null);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [transactions, setTransactions] = useState<BillingTransaction[]>([]);
  const [defaultOtpCostInput, setDefaultOtpCostInput] = useState("0");
  const [chargeOnApiRead, setChargeOnApiRead] = useState(false);
  const [minBalanceEnabled, setMinBalanceEnabled] = useState(false);
  const [allowUserDashboardOtpView, setAllowUserDashboardOtpView] = useState(true);
  const [paymentInstructionsInput, setPaymentInstructionsInput] = useState("");
  const [savingBilling, setSavingBilling] = useState(false);

  // Retention state
  const [retention, setRetention] = useState<RetentionOverview | null>(null);
  const [autoCleanupEnabled, setAutoCleanupEnabled] = useState(false);
  const [otpExpiryMinutes, setOtpExpiryMinutes] = useState("1440");
  const [apiLogExpiryHours, setApiLogExpiryHours] = useState("168");
  const [autoReclaimEnabled, setAutoReclaimEnabled] = useState(false);
  const [autoReclaimHours, setAutoReclaimHours] = useState("24");
  const [savingRetention, setSavingRetention] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [reclaiming, setReclaiming] = useState(false);

  // IVASMS config state
  const [config, setConfig] = useState<AdminIvasmsConfig | null>(null);
  const [baseUrlInput, setBaseUrlInput] = useState("https://www.ivasms.com/api/v1");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [webhookSecretInput, setWebhookSecretInput] = useState("");
  const [editingApiKey, setEditingApiKey] = useState(false);
  const [editingWebhookSecret, setEditingWebhookSecret] = useState(false);
  const [pollingEnabled, setPollingEnabled] = useState(true);
  const [pollingIntervalSec, setPollingIntervalSec] = useState("20");
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Webhook logs state
  const [webhookLogs, setWebhookLogs] = useState<WebhookLogEntry[]>([]);

  // Telegram Bot Token (persisted on server)
  const [tgStatus, setTgStatus] = useState<{
    configured: boolean;
    source: "env" | "runtime" | "none";
    tokenMasked: string;
  } | null>(null);
  const [tgTokenInput, setTgTokenInput] = useState("");
  const [editingTgToken, setEditingTgToken] = useState(false);
  const [savingTg, setSavingTg] = useState(false);

  // Feedback banner
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const [uRes, rRes] = await Promise.all([
        apiRequest<{ users: PublicUser[] }>("/api/admin/users"),
        apiRequest<{ ranges: RangeOption[] }>("/api/admin/ranges"),
      ]);
      setUsers(uRes.users);
      setAvailableRanges(rRes.ranges);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load users.",
      });
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadBilling = useCallback(async () => {
    try {
      const res = await apiRequest<{
        settings: BillingSettings;
        deposits: DepositRequest[];
        transactions: BillingTransaction[];
        summary: {
          totalUserBalanceUsd: number;
          totalDepositedUsd: number;
          totalSpentUsd: number;
          pendingDepositsCount: number;
        };
      }>("/api/admin/billing");
      setBillingSettings(res.settings);
      setBillingSummary(res.summary);
      setDeposits(res.deposits);
      setTransactions(res.transactions);
      setDefaultOtpCostInput(String(res.settings.defaultOtpCostUsd));
      setChargeOnApiRead(res.settings.chargeOnApiMessageRead);
      setMinBalanceEnabled(res.settings.minimumBalanceEnabled);
      setAllowUserDashboardOtpView(Boolean(res.settings.allowUserDashboardOtpView));
      setPaymentInstructionsInput(res.settings.paymentInstructions);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load billing.",
      });
    }
  }, []);

  const loadRetention = useCallback(async () => {
    try {
      const res = await apiRequest<RetentionOverview>("/api/admin/retention");
      setRetention(res);
      setAutoCleanupEnabled(res.settings.autoCleanupEnabled);
      setOtpExpiryMinutes(String(res.settings.otpExpiryMinutes));
      setApiLogExpiryHours(String(res.settings.apiLogExpiryHours));
      setAutoReclaimEnabled(Boolean(res.settings.autoReclaimEnabled));
      setAutoReclaimHours(String(res.settings.autoReclaimHours || 24));
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load retention settings.",
      });
    }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const res = await apiRequest<{ config: AdminIvasmsConfig }>(
        "/api/admin/ivasms/config"
      );
      setConfig(res.config);
      setBaseUrlInput(res.config.baseUrl);
      setPollingEnabled(res.config.pollingEnabled);
      setPollingIntervalSec(String(res.config.pollingIntervalSec));
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load IVASMS config.",
      });
    }
  }, []);

  const loadWebhooks = useCallback(async () => {
    try {
      const res = await apiRequest<{ logs: WebhookLogEntry[] }>(
        "/api/admin/webhooks"
      );
      setWebhookLogs(res.logs);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load webhook logs.",
      });
    }
  }, []);

  const loadTelegramStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{
        configured: boolean;
        source: "env" | "runtime" | "none";
        tokenMasked: string;
      }>("/api/admin/telegram");
      setTgStatus(res);
    } catch {
      // ignore if unavailable
    }
  }, []);

  useEffect(() => {
    if (subTab === "users") loadUsers();
    if (subTab === "billing") loadBilling();
    if (subTab === "retention") loadRetention();
    if (subTab === "provider") {
      loadConfig();
      loadTelegramStatus();
    }
    if (subTab === "webhooks") loadWebhooks();
  }, [subTab, loadUsers, loadBilling, loadRetention, loadConfig, loadWebhooks, loadTelegramStatus]);

  function openCreateModal() {
    setFormUsername("");
    setFormDisplayName("");
    setFormEmail("");
    setFormPassword("");
    setFormRole("user");
    setFormIsReseller(false);
    setFormRateLimit("30");
    setFormCustomCost("");
    setFormNotes("");
    setFormAllocMode("restricted");
    setFormAllowedRanges([]);
    setFormRangeInput("");
    setFormAllowedNumbersText("");
    setCreateOpen(true);
  }

  function openEditModal(u: PublicUser) {
    setEditingUser(u);
    setFormDisplayName(u.displayName);
    setFormEmail(u.email);
    setFormPassword("");
    setFormRole(u.role);
    setFormIsReseller(Boolean(u.isReseller));
    setFormRateLimit(String(u.rateLimitPerMin));
    setFormCustomCost(
      u.customOtpCostUsd !== null && u.customOtpCostUsd !== undefined
        ? String(u.customOtpCostUsd)
        : ""
    );
    setFormNotes(u.notes);
    setFormAllocMode(u.allocationMode || "all");
    setFormAllowedRanges(u.allowedRanges || []);
    setFormRangeInput("");
    setFormAllowedNumbersText((u.allowedNumbers || []).join("\n"));
  }

  function toggleAllowedRange(rangeName: string) {
    setFormAllowedRanges((prev) =>
      prev.includes(rangeName)
        ? prev.filter((r) => r !== rangeName)
        : [...prev, rangeName]
    );
  }

  function addCustomRange() {
    const val = formRangeInput.trim();
    if (!val) return;
    if (!formAllowedRanges.some((r) => r.toLowerCase() === val.toLowerCase())) {
      setFormAllowedRanges((prev) => [...prev, val]);
    }
    setFormRangeInput("");
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    try {
      const res = await apiRequest<{ user: PublicUser; apiKey: string }>(
        "/api/admin/users",
        {
          method: "POST",
          body: JSON.stringify({
            username: formUsername,
            displayName: formDisplayName || formUsername,
            email: formEmail,
            password: formPassword,
            role: formRole,
            isReseller: formIsReseller,
            rateLimitPerMin: Number(formRateLimit) || 30,
            notes: formNotes,
          }),
        }
      );
      setUsers((prev) => [...prev, res.user]);
      setRevealedKeyBanner({ username: res.user.username, apiKey: res.apiKey });
      setCreateOpen(false);
      setNotice({ tone: "success", text: `Created user "${res.user.username}".` });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to create user.",
      });
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setNotice(null);
    try {
      const allowedNumbers = formAllowedNumbersText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const body: Record<string, unknown> = {
        displayName: formDisplayName,
        email: formEmail,
        role: formRole,
        isReseller: formIsReseller,
        rateLimitPerMin: Number(formRateLimit) || 30,
        customOtpCostUsd: formCustomCost.trim() === "" ? null : Number(formCustomCost),
        notes: formNotes,
        allocationMode: formAllocMode,
        allowedRanges: formAllowedRanges,
        allowedNumbers,
      };
      if (formPassword.trim()) body.newPassword = formPassword.trim();
      const res = await apiRequest<{ user: PublicUser }>(
        `/api/admin/users/${editingUser.id}`,
        { method: "PATCH", body: JSON.stringify(body) }
      );
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setEditingUser(null);
      setNotice({ tone: "success", text: `Updated "${res.user.username}".` });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to update user.",
      });
    }
  }

  async function handleAdjustBalance(e: React.FormEvent) {
    e.preventDefault();
    if (!balanceUser) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ user: PublicUser }>(
        `/api/admin/users/${balanceUser.id}/adjust-balance`,
        {
          method: "POST",
          body: JSON.stringify({
            amountUsd: Number(adjustAmount),
            reason: adjustReason.trim() || "Manual balance adjustment",
          }),
        }
      );
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setBalanceUser(null);
      setAdjustAmount("");
      setAdjustReason("");
      setNotice({
        tone: "success",
        text: `Updated balance for "${res.user.username}" to $${res.user.balanceUsd.toFixed(4)}.`,
      });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Balance update failed.",
      });
    }
  }

  async function handleToggleBan(u: PublicUser) {
    setNotice(null);
    try {
      const res = await apiRequest<{ user: PublicUser }>(
        `/api/admin/users/${u.id}`,
        { method: "PATCH", body: JSON.stringify({ banned: !u.banned }) }
      );
      setUsers((prev) => prev.map((item) => (item.id === res.user.id ? res.user : item)));
      setNotice({
        tone: "success",
        text: res.user.banned
          ? `Suspended "${res.user.username}".`
          : `Reactivated "${res.user.username}".`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to update status.",
      });
    }
  }

  async function handleRegenerateUserKey(u: PublicUser) {
    setNotice(null);
    try {
      const res = await apiRequest<{ user: PublicUser; apiKey: string }>(
        `/api/admin/users/${u.id}/regenerate-key`,
        { method: "POST" }
      );
      setUsers((prev) => prev.map((item) => (item.id === res.user.id ? res.user : item)));
      setRevealedKeyBanner({ username: u.username, apiKey: res.apiKey });
      setNotice({ tone: "success", text: `Rotated API key for "${u.username}".` });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to rotate key.",
      });
    }
  }

  async function handleDeleteUser(u: PublicUser) {
    setNotice(null);
    try {
      await apiRequest(`/api/admin/users/${u.id}`, { method: "DELETE" });
      setUsers((prev) => prev.filter((item) => item.id !== u.id));
      setNotice({ tone: "success", text: `Removed "${u.username}".` });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to delete user.",
      });
    }
  }

  async function handleSaveBillingSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingBilling(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ settings: BillingSettings }>(
        "/api/admin/billing/settings",
        {
          method: "PUT",
          body: JSON.stringify({
            defaultOtpCostUsd: Number(defaultOtpCostInput) || 0,
            chargeOnApiMessageRead: chargeOnApiRead,
            minimumBalanceEnabled: minBalanceEnabled,
            allowUserDashboardOtpView,
            paymentInstructions: paymentInstructionsInput,
          }),
        }
      );
      setBillingSettings(res.settings);
      setNotice({ tone: "success", text: "Billing settings saved." });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save billing settings.",
      });
    } finally {
      setSavingBilling(false);
    }
  }

  async function handleReviewDeposit(dep: DepositRequest, action: "approve" | "reject") {
    setNotice(null);
    try {
      await apiRequest(`/api/admin/deposits/${dep.id}/review`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await loadBilling();
      setNotice({
        tone: "success",
        text:
          action === "approve"
            ? `Approved $${dep.amountUsd.toFixed(2)} for "${dep.username}".`
            : `Rejected deposit request from "${dep.username}".`,
      });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to review deposit.",
      });
    }
  }

  async function handleSaveRetention(e: React.FormEvent) {
    e.preventDefault();
    setSavingRetention(true);
    setNotice(null);
    try {
      const res = await apiRequest<RetentionOverview>("/api/admin/retention", {
        method: "PUT",
        body: JSON.stringify({
          autoCleanupEnabled,
          otpExpiryMinutes: Number(otpExpiryMinutes) || 0,
          apiLogExpiryHours: Number(apiLogExpiryHours) || 0,
          autoReclaimEnabled,
          autoReclaimHours: Math.max(1, Math.min(720, Number(autoReclaimHours) || 24)),
        }),
      });
      setRetention(res);
      setNotice({ tone: "success", text: "Retention & number auto-reclaim policy saved." });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save retention settings.",
      });
    } finally {
      setSavingRetention(false);
    }
  }

  async function handleRunCleanupNow() {
    setCleaningUp(true);
    setNotice(null);
    try {
      const res = await apiRequest<
        RetentionOverview & { purgedMessages: number; purgedLogs: number }
      >("/api/admin/retention/cleanup", { method: "POST" });
      setRetention({ settings: res.settings, stats: res.stats });
      setNotice({
        tone: "success",
        text: `Cleanup finished: removed ${res.purgedMessages} expired messages and ${res.purgedLogs} old API logs.`,
      });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Cleanup failed.",
      });
    } finally {
      setCleaningUp(false);
    }
  }

  async function handleReclaimNow() {
    setReclaiming(true);
    setNotice(null);
    try {
      const res = await apiRequest<
        RetentionOverview & { reclaimedCount: number; affectedUsers: number }
      >("/api/admin/retention/reclaim", { method: "POST" });
      setRetention({ settings: res.settings, stats: res.stats });
      setNotice({
        tone: "success",
        text:
          res.reclaimedCount > 0
            ? `Reclaimed ${res.reclaimedCount} idle number(s) from ${res.affectedUsers} user(s) back to the free pool.`
            : "No idle numbers are currently due for reclaim.",
      });
      void loadUsers();
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Auto-reclaim failed.",
      });
    } finally {
      setReclaiming(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        baseUrl: baseUrlInput,
        pollingEnabled,
        pollingIntervalSec: Number(pollingIntervalSec) || 20,
      };
      if (apiKeyInput.trim()) body.apiKey = apiKeyInput.trim();
      if (webhookSecretInput.trim()) body.webhookSecret = webhookSecretInput.trim();

      const res = await apiRequest<{ config: AdminIvasmsConfig }>(
        "/api/admin/ivasms/config",
        { method: "PUT", body: JSON.stringify(body) }
      );
      setConfig(res.config);
      setApiKeyInput("");
      setWebhookSecretInput("");
      setEditingApiKey(false);
      setEditingWebhookSecret(false);
      setNotice({ tone: "success", text: "Settings saved permanently on the server." });
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save settings.",
      });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleTestConnection() {
    setTestingConn(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ totalNumbers: number; message: string }>(
        "/api/admin/ivasms/test",
        { method: "POST" }
      );
      setNotice({
        tone: "success",
        text: `${res.message} Found ${res.totalNumbers} assigned numbers.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Connection test failed.",
      });
    } finally {
      setTestingConn(false);
    }
  }

  async function handleSaveTelegramToken(clear = false) {
    setSavingTg(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        configured: boolean;
        source: "env" | "runtime" | "none";
        tokenMasked: string;
      }>("/api/admin/telegram", {
        method: "PUT",
        body: JSON.stringify(clear ? { clear: true } : { token: tgTokenInput }),
      });
      setTgStatus(res);
      setTgTokenInput("");
      setEditingTgToken(false);
      setNotice({
        tone: "success",
        text: clear
          ? "Cleared saved Telegram bot token."
          : "Telegram bot token saved permanently on the server.",
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to update Telegram token.",
      });
    } finally {
      setSavingTg(false);
    }
  }

  async function handleSync(scope: "all" | "numbers" | "messages" | "statistics") {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        summary: {
          numbersSynced: number;
          messagesAdded: number;
          statisticsSynced?: boolean;
          errors: string[];
        };
        config: AdminIvasmsConfig;
      }>("/api/admin/ivasms/sync", {
        method: "POST",
        body: JSON.stringify({ scope }),
      });
      setConfig(res.config);
      if (res.summary.errors.length > 0) {
        setNotice({ tone: "error", text: res.summary.errors.join(" | ") });
      } else {
        setNotice({
          tone: "success",
          text:
            scope === "statistics"
              ? "Synced official statistics from IVASMS."
              : `Synced ${res.summary.numbersSynced} numbers and added ${res.summary.messagesAdded} new messages.`,
        });
      }
      onSyncComplete();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Sync failed.",
      });
    } finally {
      setSyncing(false);
    }
  }

  const filteredUsers = userSearch.trim()
    ? users.filter((u) =>
        `${u.username} ${u.displayName} ${u.email}`
          .toLowerCase()
          .includes(userSearch.trim().toLowerCase())
      )
    : users;

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex items-center gap-1 p-1 bg-[#0F1629] border border-[#1E2A45] rounded-lg">
          {[
            { id: "requests" as AdminSubTab, label: "Number Requests", icon: Phone },
            { id: "import" as AdminSubTab, label: "Traffic & Import", icon: Upload },
            { id: "pool" as AdminSubTab, label: "Pool & Return", icon: Undo2 },
            { id: "flagged" as AdminSubTab, label: "Bad Numbers", icon: Flag },
            { id: "health" as AdminSubTab, label: "Range Health", icon: Activity },
            { id: "users" as AdminSubTab, label: "Users & Allocation", icon: Users },
            { id: "billing" as AdminSubTab, label: "Billing & Deposits", icon: Wallet },
            { id: "apilogs" as AdminSubTab, label: "API Logs", icon: ScrollText },
            { id: "retention" as AdminSubTab, label: "Retention & Expiry", icon: Clock },
            { id: "provider" as AdminSubTab, label: "IVASMS API", icon: SlidersHorizontal },
            { id: "webhooks" as AdminSubTab, label: "Webhook Logs", icon: Webhook },
            { id: "support" as AdminSubTab, label: "Notices & Tickets", icon: LifeBuoy },
            { id: "backup" as AdminSubTab, label: "Backup & Restore", icon: HardDrive },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSubTab(tab.id);
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === tab.id
                    ? "bg-[#19233D] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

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
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {revealedKeyBanner && (
        <div className="rounded-xl bg-[#0F1629] border border-violet-700/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-violet-200">
              New API key for <span className="font-semibold text-white">{revealedKeyBanner.username}</span> (shown once):
            </p>
            <p className="font-mono text-xs text-slate-200 mt-1 break-all">
              {revealedKeyBanner.apiKey}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(revealedKeyBanner.apiKey);
                  setCopiedBannerKey(true);
                  setTimeout(() => setCopiedBannerKey(false), 1500);
                } catch {
                  // ignore clipboard failure
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white cursor-pointer"
            >
              {copiedBannerKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedBannerKey ? "Copied" : "Copy"}</span>
            </button>
            <button
              type="button"
              onClick={() => setRevealedKeyBanner(null)}
              className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Dismiss key notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ---------------- NUMBER REQUESTS SUB-TAB ---------------- */}
      {subTab === "requests" && (
        <AdminNumberRequestsPanel
          onUpdated={() => {
            void loadUsers();
            onSyncComplete();
          }}
        />
      )}

      {/* ---------------- TRAFFIC & BULK IMPORT SUB-TAB ---------------- */}
      {subTab === "import" && (
        <AdminRangeImportPanel
          onUpdated={() => {
            void loadUsers();
            onSyncComplete();
          }}
        />
      )}

      {/* ---------------- NUMBER POOL & RETURN SUB-TAB ---------------- */}
      {subTab === "pool" && (
        <AdminReturnNumbersPanel
          onUpdated={() => {
            void loadUsers();
            onSyncComplete();
          }}
        />
      )}

      {/* ---------------- BAD / FLAGGED NUMBERS SUB-TAB ---------------- */}
      {subTab === "flagged" && (
        <AdminNumberReportsPanel
          onUpdated={() => {
            void loadUsers();
            onSyncComplete();
          }}
        />
      )}

      {/* ---------------- RANGE HEALTH ALERTS SUB-TAB ---------------- */}
      {subTab === "health" && <AdminRangeHealthPanel />}

      {/* ---------------- USERS & ALLOCATION SUB-TAB ---------------- */}
      {subTab === "users" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search users by name or email..."
              className="w-72 rounded-lg bg-[#0F1629] border border-[#1E2A45] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add User</span>
            </button>
          </div>

          <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">User</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                    <th className="py-3 px-4 whitespace-nowrap">Allocation</th>
                    <th className="py-3 px-4 whitespace-nowrap">OTP Rate</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">24h OTP / Req</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Limit</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18233D] text-xs">
                  {usersLoading ? (
                    <tr>
                      <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                        Loading users...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 px-4 text-center text-slate-500">
                        No users match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-[#141E36]/60 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-medium text-white">
                            {u.displayName}
                            <span className="ml-1.5 text-slate-500 font-normal">
                              @{u.username} · {u.role}
                              {u.isReseller ? " · reseller" : ""}
                              {u.twoFactorEnabled ? " · 2FA" : ""}
                            </span>
                          </p>
                          <p className="text-slate-500 mt-0.5">
                            {u.email || "No email"} · {formatRelativeTime(u.lastActiveAt)}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={u.banned ? "text-red-300" : "text-emerald-300"}>
                            {u.banned ? "Suspended" : "Active"}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-white tabular-nums whitespace-nowrap">
                          ${(u.balanceUsd ?? 0).toFixed(4)}
                          <p className="text-[11px] text-slate-500">
                            ${(u.effectiveOtpCostUsd ?? 0).toFixed(4)}/OTP
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {u.role === "admin" || u.allocationMode === "all" ? (
                            <span className="text-slate-300">All numbers</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-blue-300">
                              <Globe2 className="h-3.5 w-3.5" />
                              {u.allowedRanges.length} ranges · {u.allowedNumbers.length} nums
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {u.performance ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-semibold text-white tabular-nums">
                                  {u.performance.conversionPct}%
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                    PERF_BADGE_CLASS[u.performance.tier]
                                  }`}
                                >
                                  {u.performance.label}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                                {u.performance.numbersWithOtpCount}/{u.performance.assignedNumbersCount} nums · {u.performance.totalOtpsReceived} OTP
                              </p>
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                          {u.last24hOtps} / {u.last24hRequests}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          {u.rateLimitPerMin}/min
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setBalanceUser(u);
                                setAdjustAmount("");
                                setAdjustReason("");
                              }}
                              className="p-1.5 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-[#1D2A48] cursor-pointer"
                              title="Adjust balance"
                            >
                              <Wallet className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-[#1D2A48] cursor-pointer"
                              title="Edit user & allocation"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRegenerateUserKey(u)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-violet-300 hover:bg-[#1D2A48] cursor-pointer"
                              title="Regenerate API key"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            {u.id !== currentUserId && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleBan(u)}
                                  className={`p-1.5 rounded-md hover:bg-[#1D2A48] cursor-pointer ${
                                    u.banned
                                      ? "text-emerald-400 hover:text-emerald-300"
                                      : "text-amber-400 hover:text-amber-300"
                                  }`}
                                  title={u.banned ? "Unban user" : "Ban user"}
                                >
                                  {u.banned ? (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  ) : (
                                    <Ban className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-300 hover:bg-[#1D2A48] cursor-pointer"
                                  title="Delete user"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- BILLING & DEPOSITS SUB-TAB ---------------- */}
      {subTab === "billing" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
              <p className="text-xs text-slate-400">Total User Balances</p>
              <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
                ${(billingSummary?.totalUserBalanceUsd ?? 0).toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
              <p className="text-xs text-slate-400">Total Deposited</p>
              <p className="mt-2 text-2xl font-semibold text-emerald-300 font-mono tabular-nums">
                ${(billingSummary?.totalDepositedUsd ?? 0).toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
              <p className="text-xs text-slate-400">Total Spent</p>
              <p className="mt-2 text-2xl font-semibold text-violet-300 font-mono tabular-nums">
                ${(billingSummary?.totalSpentUsd ?? 0).toFixed(4)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
              <p className="text-xs text-slate-400">Pending Deposits</p>
              <p className="mt-2 text-2xl font-semibold text-amber-300 font-mono tabular-nums">
                {billingSummary?.pendingDepositsCount ?? 0}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleSaveBillingSettings}
              className="lg:col-span-5 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4"
            >
              <div>
                <h2 className="text-sm font-semibold text-white">Pricing &amp; Credit Rules</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Each unique OTP returned via <code className="font-mono text-slate-300">/api/v1/messages</code> is billed at most once per user.
                </p>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Default cost per OTP (USD)
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  max="100"
                  value={defaultOtpCostInput}
                  onChange={(e) => setDefaultOtpCostInput(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={chargeOnApiRead}
                  onChange={(e) => setChargeOnApiRead(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-blue-500"
                />
                <span>Charge user balance on API OTP reads</span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={minBalanceEnabled}
                  onChange={(e) => setMinBalanceEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-blue-500"
                />
                <span>Block API OTP reads (HTTP 402) if balance is insufficient</span>
              </label>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowUserDashboardOtpView}
                  onChange={(e) => setAllowUserDashboardOtpView(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-violet-500"
                />
                <span>Allow users to view OTPs inside dashboard inbox (off = API only)</span>
              </label>

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Payment instructions shown to users
                </label>
                <textarea
                  rows={3}
                  value={paymentInstructionsInput}
                  onChange={(e) => setPaymentInstructionsInput(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <button
                type="submit"
                disabled={savingBilling}
                className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 cursor-pointer"
              >
                {savingBilling ? "Saving..." : "Save Billing Settings"}
              </button>
              {billingSettings && (
                <p className="text-[11px] text-slate-500">
                  Active rate: ${billingSettings.defaultOtpCostUsd.toFixed(4)} / OTP
                </p>
              )}
            </form>

            <section className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2A45]">
                <h2 className="text-sm font-semibold text-white">Deposit Requests</h2>
                <button
                  type="button"
                  onClick={loadBilling}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Method &amp; Ref</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Status / Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#18233D] text-xs">
                    {deposits.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-10 px-4 text-center text-slate-500">
                          No deposit requests yet.
                        </td>
                      </tr>
                    ) : (
                      deposits.map((dep) => (
                        <tr key={dep.id} className="hover:bg-[#141E36]/60">
                          <td className="py-3 px-4">
                            <p className="font-medium text-white">{dep.displayName}</p>
                            <p className="text-slate-500 text-[11px]">
                              @{dep.username} · {formatRelativeTime(dep.createdAt)}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="text-slate-200">{dep.method}</p>
                            <p className="font-mono text-[11px] text-slate-400">{dep.reference}</p>
                            {dep.userNote && (
                              <p className="text-[11px] text-slate-500">{dep.userNote}</p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-white tabular-nums whitespace-nowrap">
                            ${dep.amountUsd.toFixed(2)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {dep.status === "pending" ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleReviewDeposit(dep, "approve")}
                                  className="px-2.5 py-1 rounded-md bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 hover:bg-emerald-900/50 cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReviewDeposit(dep, "reject")}
                                  className="px-2.5 py-1 rounded-md bg-red-950/50 border border-red-800/60 text-red-200 hover:bg-red-900/50 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span
                                className={
                                  dep.status === "approved"
                                    ? "text-emerald-300 capitalize"
                                    : "text-red-300 capitalize"
                                }
                              >
                                {dep.status}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#1E2A45]">
              <h2 className="text-sm font-semibold text-white">Recent Billing Ledger</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">Time</th>
                    <th className="py-3 px-4 whitespace-nowrap">User</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Balance After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18233D] text-xs">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                        No transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx) => {
                      const isCredit = tx.type === "credit" || tx.type === "refund";
                      return (
                        <tr key={tx.id} className="hover:bg-[#141E36]/60">
                          <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTime(tx.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                            @{tx.username}
                          </td>
                          <td className="py-3 px-4 text-slate-300">
                            {tx.description}
                            <span className="ml-2 text-slate-500">by {tx.createdBy}</span>
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              isCredit ? "text-emerald-300" : "text-amber-300"
                            }`}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isCredit ? (
                                <ArrowDownLeft className="h-3.5 w-3.5" />
                              ) : (
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              )}
                              {isCredit ? "+" : "-"}${tx.amountUsd.toFixed(4)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                            ${tx.balanceAfter.toFixed(4)}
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
      )}

      {/* ---------------- API LOGS SUB-TAB ---------------- */}
      {subTab === "apilogs" && <ApiLogsPanel mode="admin" />}

      {/* ---------------- RETENTION & EXPIRY SUB-TAB ---------------- */}
      {subTab === "retention" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveRetention}
            className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-5"
          >
            <div>
              <h2 className="text-sm font-semibold text-white">OTP Auto-Expiry &amp; Data Retention</h2>
              <p className="text-xs text-slate-400 mt-1">
                Automatically purge expired OTP messages and older API logs on a 60-second background schedule.
              </p>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoCleanupEnabled}
                onChange={(e) => setAutoCleanupEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-blue-500"
              />
              <span>Enable automatic background expiry cleanup</span>
            </label>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                OTP message expiry (minutes — 0 = never expire)
              </label>
              <div className="flex flex-wrap gap-2 mb-2.5">
                {[
                  { label: "15m", value: "15" },
                  { label: "30m", value: "30" },
                  { label: "1h", value: "60" },
                  { label: "6h", value: "360" },
                  { label: "24h", value: "1440" },
                  { label: "7d", value: "10080" },
                  { label: "Never", value: "0" },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setOtpExpiryMinutes(preset.value)}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono border cursor-pointer ${
                      otpExpiryMinutes === preset.value
                        ? "bg-blue-600/20 border-blue-500/50 text-white"
                        : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={0}
                max={43200}
                value={otpExpiryMinutes}
                onChange={(e) => setOtpExpiryMinutes(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                API request log retention (hours — 0 = never expire)
              </label>
              <div className="flex flex-wrap gap-2 mb-2.5">
                {[
                  { label: "24h", value: "24" },
                  { label: "3d", value: "72" },
                  { label: "7d", value: "168" },
                  { label: "30d", value: "720" },
                  { label: "Never", value: "0" },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setApiLogExpiryHours(preset.value)}
                    className={`px-3 py-1.5 rounded-md text-xs font-mono border cursor-pointer ${
                      apiLogExpiryHours === preset.value
                        ? "bg-violet-600/20 border-violet-500/50 text-white"
                        : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={0}
                max={8760}
                value={apiLogExpiryHours}
                onChange={(e) => setApiLogExpiryHours(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div className="pt-4 border-t border-[#1E2A45] space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-white">Idle Number Auto-Reclaim</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Automatically return assigned numbers to the free pool if they receive zero OTPs within the idle window.
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoReclaimEnabled}
                  onChange={(e) => setAutoReclaimEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-emerald-500"
                />
                <span>Enable automatic idle number reclaim</span>
              </label>

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  Reclaim window (hours with no OTP — 1 to 720)
                </label>
                <div className="flex flex-wrap gap-2 mb-2.5">
                  {[
                    { label: "6h", value: "6" },
                    { label: "12h", value: "12" },
                    { label: "24h", value: "24" },
                    { label: "48h", value: "48" },
                    { label: "72h", value: "72" },
                    { label: "7d", value: "168" },
                  ].map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setAutoReclaimHours(preset.value)}
                      className={`px-3 py-1.5 rounded-md text-xs font-mono border cursor-pointer ${
                        autoReclaimHours === preset.value
                          ? "bg-emerald-600/20 border-emerald-500/50 text-emerald-100"
                          : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={autoReclaimHours}
                  onChange={(e) => setAutoReclaimHours(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={savingRetention}
                className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 cursor-pointer"
              >
                {savingRetention ? "Saving..." : "Save Policy"}
              </button>
              <button
                type="button"
                disabled={cleaningUp}
                onClick={handleRunCleanupNow}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-60 cursor-pointer"
              >
                {cleaningUp ? "Cleaning..." : "Run Cleanup Now"}
              </button>
              <button
                type="button"
                disabled={reclaiming}
                onClick={handleReclaimNow}
                className="px-4 py-2 rounded-lg text-xs font-medium text-emerald-200 bg-emerald-950/40 border border-emerald-700/60 hover:bg-emerald-900/50 disabled:opacity-60 cursor-pointer"
              >
                {reclaiming ? "Reclaiming..." : "Reclaim Idle Numbers Now"}
              </button>
            </div>
          </form>

          <section className="lg:col-span-5 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-white">Storage, Expiry &amp; Reclaim Status</h2>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Stored OTPs</p>
                <p className="mt-1 text-lg font-mono font-semibold text-white tabular-nums">
                  {retention?.stats.totalMessages.toLocaleString() ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Due to Expire</p>
                <p className="mt-1 text-lg font-mono font-semibold text-amber-300 tabular-nums">
                  {retention?.stats.expiringMessagesCount.toLocaleString() ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Stored API Logs</p>
                <p className="mt-1 text-lg font-mono font-semibold text-white tabular-nums">
                  {retention?.stats.totalApiLogs.toLocaleString() ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Logs Due</p>
                <p className="mt-1 text-lg font-mono font-semibold text-amber-300 tabular-nums">
                  {retention?.stats.expiringLogsCount.toLocaleString() ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Idle Numbers Due</p>
                <p className="mt-1 text-lg font-mono font-semibold text-emerald-300 tabular-nums">
                  {retention?.stats.reclaimDueCount?.toLocaleString() ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3.5">
                <p className="text-slate-500">Total Reclaimed</p>
                <p className="mt-1 text-lg font-mono font-semibold text-blue-300 tabular-nums">
                  {retention?.settings.totalReclaimedCount?.toLocaleString() ?? 0}
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-[#1E2A45] text-xs text-slate-400 space-y-1.5">
              <p>
                Last cleanup:{" "}
                <span className="text-slate-200 font-mono tabular-nums">
                  {retention?.settings.lastCleanupAt
                    ? formatDateTime(retention.settings.lastCleanupAt)
                    : "Never"}
                </span>
              </p>
              {retention?.settings.lastCleanupAt && (
                <p className="text-slate-500">
                  Removed {retention.settings.lastPurgedMessages} messages &amp;{" "}
                  {retention.settings.lastPurgedLogs} API logs in last run.
                </p>
              )}
              <p>
                Last reclaim:{" "}
                <span className="text-slate-200 font-mono tabular-nums">
                  {retention?.settings.lastReclaimAt
                    ? formatDateTime(retention.settings.lastReclaimAt)
                    : "Never"}
                </span>
              </p>
              {retention?.settings.lastReclaimAt && (
                <p className="text-slate-500">
                  Reclaimed {retention.settings.lastReclaimedCount ?? 0} idle number(s) in last run.
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ---------------- IVASMS API SUB-TAB ---------------- */}
      {subTab === "provider" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveConfig}
            className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-5"
          >
            <div>
              <h2 className="text-sm font-semibold text-white">
                IVASMS Upstream Connection
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Keys stay exclusively on the server and are never sent to browser clients.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                API Base URL
              </label>
              <input
                type="url"
                required
                value={baseUrlInput}
                onChange={(e) => setBaseUrlInput(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-300">
                  Bearer API Key
                </label>
                {config?.apiKeyConfigured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    Saved ({config.apiKeySource})
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">Not configured</span>
                )}
              </div>
              {config?.apiKeyConfigured && !editingApiKey ? (
                <div className="flex items-center gap-2">
                  <div className="flex-1 rounded-lg bg-[#090D16] border border-emerald-800/50 px-3.5 py-2.5 text-xs font-mono text-emerald-200 truncate">
                    {config.apiKeyMasked || "••••••••••••••••"}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setApiKeyInput("");
                      setEditingApiKey(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] text-xs font-medium text-slate-200 cursor-pointer shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      config?.apiKeyConfigured
                        ? "Enter new API key to replace saved key"
                        : "Paste your Bearer API key"
                    }
                    autoComplete="off"
                    className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  {config?.apiKeyConfigured && (
                    <button
                      type="button"
                      onClick={() => {
                        setApiKeyInput("");
                        setEditingApiKey(false);
                      }}
                      className="px-3 py-2.5 rounded-lg border border-[#1E2A45] text-xs text-slate-400 hover:text-white cursor-pointer shrink-0"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-300">
                  Webhook Signing Secret
                </label>
                {config?.webhookSecretConfigured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    Saved ({config.webhookSecretSource})
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">Not configured</span>
                )}
              </div>
              {config?.webhookSecretConfigured && !editingWebhookSecret ? (
                <div className="flex items-center gap-2">
                  <div className="flex-1 rounded-lg bg-[#090D16] border border-emerald-800/50 px-3.5 py-2.5 text-xs font-mono text-emerald-200 truncate">
                    {config.webhookSecretMasked || "••••••••••••••••"}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setWebhookSecretInput("");
                      setEditingWebhookSecret(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] text-xs font-medium text-slate-200 cursor-pointer shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={webhookSecretInput}
                    onChange={(e) => setWebhookSecretInput(e.target.value)}
                    placeholder={
                      config?.webhookSecretConfigured
                        ? "Enter new secret to replace saved secret"
                        : "Enter HMAC-SHA256 webhook secret"
                    }
                    autoComplete="off"
                    className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  {config?.webhookSecretConfigured && (
                    <button
                      type="button"
                      onClick={() => {
                        setWebhookSecretInput("");
                        setEditingWebhookSecret(false);
                      }}
                      className="px-3 py-2.5 rounded-lg border border-[#1E2A45] text-xs text-slate-400 hover:text-white cursor-pointer shrink-0"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#1E2A45]">
              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pollingEnabled}
                  onChange={(e) => setPollingEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-blue-500"
                />
                <span>Enable background message polling</span>
              </label>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Poll interval (15–300 sec)
                </label>
                <input
                  type="number"
                  min={15}
                  max={300}
                  value={pollingIntervalSec}
                  onChange={(e) => setPollingIntervalSec(e.target.value)}
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="submit"
                disabled={savingConfig}
                className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 cursor-pointer"
              >
                {savingConfig ? "Saving..." : "Save Configuration"}
              </button>
              <button
                type="button"
                disabled={testingConn}
                onClick={handleTestConnection}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-60 cursor-pointer"
              >
                {testingConn ? "Testing..." : "Test Connection"}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 space-y-5">
            <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-white">
                Webhook Callback URL
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Register this endpoint in your IVASMS webhook settings to push
                <code className="font-mono text-slate-300 ml-1">message.received</code>,
                <code className="font-mono text-slate-300 ml-1">number.assigned</code>, and
                <code className="font-mono text-slate-300 ml-1">statistics.daily</code> events in real time.
              </p>
              <div className="flex items-center gap-2">
                <div className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 font-mono text-[11px] text-blue-300 break-all">
                  {config?.webhookUrl || `${window.location.origin}/api/webhooks/ivasms`}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const url =
                      config?.webhookUrl ||
                      `${window.location.origin}/api/webhooks/ivasms`;
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopiedWebhook(true);
                      setTimeout(() => setCopiedWebhook(false), 1500);
                    } catch {
                      // ignore clipboard error
                    }
                  }}
                  className="p-2 rounded-lg bg-[#19233D] border border-[#2B3B63] text-slate-200 hover:text-white cursor-pointer"
                  aria-label="Copy webhook URL"
                >
                  {copiedWebhook ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
            </section>

            <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-white">Manual Sync</h2>
              <p className="text-xs text-slate-400">
                Last sync: {config?.lastSyncAt ? formatDateTime(config.lastSyncAt) : "Never"}
                {config?.lastSyncStatus ? ` · ${config.lastSyncStatus}` : ""}
              </p>
              {config?.lastError && (
                <p className="text-xs text-amber-300">{config.lastError}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSync("numbers")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-slate-200 bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  <span>Sync Numbers</span>
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSync("messages")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-slate-200 bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  <span>Sync Messages</span>
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSync("statistics")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-slate-200 bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  <span>Sync Statistics</span>
                </button>
              </div>
            </section>

            <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Bell className="h-4 w-4 text-blue-400" />
                  <span>Telegram Alert Bot Token</span>
                </div>
                {tgStatus?.configured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    Saved ({tgStatus.source})
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">Not set</span>
                )}
              </div>

              {tgStatus?.configured && !editingTgToken ? (
                <div className="flex items-center gap-2">
                  <div className="flex-1 rounded-lg bg-[#090D16] border border-emerald-800/50 px-3 py-2 text-xs font-mono text-emerald-200 truncate">
                    {tgStatus.tokenMasked || "••••••••••••••••"}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTgTokenInput("");
                      setEditingTgToken(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] text-xs font-medium text-slate-200 cursor-pointer shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              ) : (
                <>
                  <input
                    type="password"
                    value={tgTokenInput}
                    onChange={(e) => setTgTokenInput(e.target.value)}
                    placeholder="Saved securely on server (or use TELEGRAM_BOT_TOKEN env)"
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white placeholder-slate-500"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingTg || !tgTokenInput.trim()}
                      onClick={() => handleSaveTelegramToken(false)}
                      className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                    >
                      Save Token
                    </button>
                    {tgStatus?.configured && (
                      <button
                        type="button"
                        onClick={() => {
                          setTgTokenInput("");
                          setEditingTgToken(false);
                        }}
                        className="px-3 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    {tgStatus?.source === "runtime" && (
                      <button
                        type="button"
                        disabled={savingTg}
                        onClick={() => handleSaveTelegramToken(true)}
                        className="px-3 py-2 rounded-lg border border-red-900/50 text-xs text-red-300 hover:text-red-200 cursor-pointer"
                      >
                        Remove Saved
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ---------------- WEBHOOK LOGS SUB-TAB ---------------- */}
      {subTab === "webhooks" && (
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2A45]">
            <h2 className="text-sm font-semibold text-white">
              Recent Webhook Deliveries
            </h2>
            <button
              type="button"
              onClick={loadWebhooks}
              className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Signature</th>
                  <th className="py-3 px-4">HTTP</th>
                  <th className="py-3 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18233D] text-xs">
                {webhookLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 px-4 text-center text-slate-500">
                      No webhook deliveries received yet.
                    </td>
                  </tr>
                ) : (
                  webhookLogs.map((w) => (
                    <tr key={w.id} className="hover:bg-[#141E36]/60">
                      <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDateTime(w.receivedAt)}
                      </td>
                      <td className="py-3 px-4 font-mono text-blue-300 whitespace-nowrap">
                        {w.event}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={w.signatureValid ? "text-emerald-300" : "text-red-300"}>
                          {w.signatureValid ? "Verified" : "Invalid"}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                        {w.statusCode}
                      </td>
                      <td className="py-3 px-4 text-slate-300">{w.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- NOTICES & TICKETS SUB-TAB ---------------- */}
      {subTab === "support" && <AdminSupportPanel />}

      {/* ---------------- BACKUP & RESTORE SUB-TAB ---------------- */}
      {subTab === "backup" && (
        <AdminBackupPanel
          onRestored={() => {
            void loadUsers();
            onSyncComplete();
          }}
        />
      )}

      {/* ---------------- ADJUST BALANCE MODAL ---------------- */}
      {balanceUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0F1629] border border-[#1E2A45] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">
                Adjust Balance — @{balanceUser.username}
              </h3>
              <button
                type="button"
                onClick={() => setBalanceUser(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Current balance:{" "}
              <span className="font-mono text-white tabular-nums">
                ${(balanceUser.balanceUsd ?? 0).toFixed(4)}
              </span>
            </p>
            <form onSubmit={handleAdjustBalance} className="space-y-3.5">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Amount USD (positive to add, negative to deduct)
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  placeholder="e.g. 25 or -5"
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Reason / Note
                </label>
                <input
                  type="text"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="e.g. Manual top-up via bKash"
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBalanceUser(null)}
                  className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 cursor-pointer"
                >
                  Apply Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------------- CREATE / EDIT USER & ALLOCATION MODAL ---------------- */}
      {(createOpen || editingUser) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#0F1629] border border-[#1E2A45] p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">
                {editingUser ? `Edit @${editingUser.username}` : "Create User"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditingUser(null);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={editingUser ? handleSaveEdit : handleCreateUser}
              className="space-y-3.5"
            >
              {!editingUser && (
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Display name
                  </label>
                  <input
                    type="text"
                    value={formDisplayName}
                    onChange={(e) => setFormDisplayName(e.target.value)}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Role
                  </label>
                  <select
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as "user" | "admin")}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Rate limit (/min)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={formRateLimit}
                    onChange={(e) => setFormRateLimit(e.target.value)}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    {editingUser ? "New password (optional)" : "Password"}
                  </label>
                  <input
                    type="password"
                    required={!editingUser}
                    minLength={editingUser ? 0 : 6}
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    placeholder={editingUser ? "Leave blank to keep" : "Min 6 chars"}
                    className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                {editingUser && (
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      Custom OTP cost (USD, blank = default)
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      max="100"
                      value={formCustomCost}
                      onChange={(e) => setFormCustomCost(e.target.value)}
                      placeholder="Use global rate"
                      className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Admin notes
                </label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Optional customer note"
                  className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={formIsReseller}
                  onChange={(e) => setFormIsReseller(e.target.checked)}
                  className="h-4 w-4 rounded border-[#1E2A45] bg-[#090D16] accent-violet-500"
                />
                <span>Enable Reseller access (can create sub-users &amp; transfer balance)</span>
              </label>

              {editingUser && (
                <div className="pt-3 border-t border-[#1E2A45] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      Number &amp; Country Allocation
                    </span>
                    <div className="inline-flex items-center gap-1 p-0.5 bg-[#090D16] border border-[#1E2A45] rounded-md">
                      <button
                        type="button"
                        onClick={() => setFormAllocMode("all")}
                        className={`px-2.5 py-1 text-[11px] rounded cursor-pointer ${
                          formAllocMode === "all"
                            ? "bg-[#19233D] text-white"
                            : "text-slate-400"
                        }`}
                      >
                        All Numbers
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormAllocMode("restricted")}
                        className={`px-2.5 py-1 text-[11px] rounded cursor-pointer ${
                          formAllocMode === "restricted"
                            ? "bg-blue-600/30 text-blue-100"
                            : "text-slate-400"
                        }`}
                      >
                        Restricted
                      </button>
                    </div>
                  </div>

                  {formAllocMode === "restricted" && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1.5">
                          Allowed countries / ranges (matches substring case-insensitively)
                        </label>
                        {availableRanges.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mb-2 max-h-24 overflow-y-auto">
                            {availableRanges.map((r) => {
                              const active = formAllowedRanges.includes(r.name);
                              return (
                                <button
                                  key={r.name}
                                  type="button"
                                  onClick={() => toggleAllowedRange(r.name)}
                                  className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer ${
                                    active
                                      ? "bg-blue-600/25 border-blue-500/60 text-white"
                                      : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {r.name} ({r.numberCount})
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={formRangeInput}
                            onChange={(e) => setFormRangeInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addCustomRange();
                              }
                            }}
                            placeholder="Add range or country (e.g. BANGLADESH)"
                            className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                          />
                          <button
                            type="button"
                            onClick={addCustomRange}
                            className="px-3 py-1.5 rounded-lg bg-[#19233D] border border-[#2B3B63] text-xs text-white cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                        {formAllowedRanges.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {formAllowedRanges.map((r) => (
                              <span
                                key={r}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-600/20 border border-violet-500/40 text-[11px] text-violet-200"
                              >
                                {r}
                                <button
                                  type="button"
                                  onClick={() => toggleAllowedRange(r)}
                                  className="hover:text-white cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Allowed specific numbers (one per line or comma-separated)
                        </label>
                        <textarea
                          rows={2}
                          value={formAllowedNumbersText}
                          onChange={(e) => setFormAllowedNumbersText(e.target.value)}
                          placeholder="e.g. 258840000001"
                          className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    setEditingUser(null);
                  }}
                  className="px-4 py-2 rounded-lg text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 cursor-pointer"
                >
                  {editingUser ? "Save Changes" : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
