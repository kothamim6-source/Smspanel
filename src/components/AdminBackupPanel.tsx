import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Upload,
  HardDrive,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { apiRequest, downloadAdminBackup, formatDateTime } from "../api";

interface BackupSummary {
  counts: {
    users: number;
    numbers: number;
    messages: number;
    billingTransactions: number;
    depositRequests: number;
    rangePricing: number;
    announcements: number;
    tickets: number;
    apiLogs: number;
    webhookLogs: number;
    requestLogs: number;
    activity: number;
  };
  approxSizeBytes: number;
}

interface ParsedBackupPreview {
  raw: Record<string, unknown>;
  fileName: string;
  fileSizeBytes: number;
  scope: string;
  exportedAt: string | null;
  exportedBy: string | null;
  usersCount: number;
  numbersCount: number;
  messagesCount: number;
  transactionsCount: number;
  depositsCount: number;
  ticketsCount: number;
}

interface AdminBackupPanelProps {
  onRestored: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminBackupPanel({ onRestored }: AdminBackupPanelProps) {
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<"all" | "users" | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [preview, setPreview] = useState<ParsedBackupPreview | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<BackupSummary & { success: boolean }>("/api/admin/backup/summary");
      setSummary({ counts: res.counts, approxSizeBytes: res.approxSizeBytes });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load backup summary.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  async function handleExport(scope: "all" | "users") {
    setExporting(scope);
    setNotice(null);
    try {
      await downloadAdminBackup(scope);
      setNotice({
        tone: "success",
        text:
          scope === "all"
            ? "Full backup downloaded (accounts + all messages, numbers, billing & settings)."
            : "Accounts backup downloaded (users, wallets, billing, pricing, notices & tickets).",
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Export failed.",
      });
    } finally {
      setExporting(null);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setNotice(null);
    setConfirmReplace(false);
    const file = e.target.files?.[0];
    if (!file) {
      setPreview(null);
      return;
    }
    if (file.size > 24 * 1024 * 1024) {
      setNotice({ tone: "error", text: "Backup file is too large (max 24 MB)." });
      setPreview(null);
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (parsed.format !== "19-20-sms-panel-backup" || typeof parsed.data !== "object" || !parsed.data || Array.isArray(parsed.data)) {
        setNotice({
          tone: "error",
          text: "Invalid file. Please select a valid 19-20-sms-panel backup JSON file.",
        });
        setPreview(null);
        return;
      }
      const d = parsed.data as Record<string, unknown>;
      setPreview({
        raw: parsed,
        fileName: file.name,
        fileSizeBytes: file.size,
        scope: parsed.scope === "users" ? "users" : "all",
        exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : null,
        exportedBy: typeof parsed.exportedBy === "string" ? parsed.exportedBy : null,
        usersCount: Array.isArray(d.users) ? d.users.length : 0,
        numbersCount: Array.isArray(d.numbers) ? d.numbers.length : 0,
        messagesCount: Array.isArray(d.messages) ? d.messages.length : 0,
        transactionsCount: Array.isArray(d.billingTransactions) ? d.billingTransactions.length : 0,
        depositsCount: Array.isArray(d.depositRequests) ? d.depositRequests.length : 0,
        ticketsCount: Array.isArray(d.tickets) ? d.tickets.length : 0,
      });
    } catch {
      setNotice({ tone: "error", text: "Could not read JSON file. Make sure it is not corrupted." });
      setPreview(null);
    }
  }

  async function handleImport() {
    if (!preview) return;
    if (importMode === "replace" && !confirmReplace) {
      setNotice({
        tone: "error",
        text: "Please check the confirmation box before running a full replace restore.",
      });
      return;
    }
    setImporting(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        mode: "merge" | "replace";
        summary: {
          usersAdded: number;
          usersUpdated: number;
          numbersAdded: number;
          messagesAdded: number;
          transactionsAdded: number;
          depositsAdded: number;
          ticketsAdded: number;
          noticesAdded: number;
          pricingAdded: number;
          totalUsers: number;
          totalNumbers: number;
          totalMessages: number;
        };
      }>("/api/admin/backup/import", {
        method: "POST",
        body: JSON.stringify({
          mode: importMode,
          backup: preview.raw,
        }),
      });
      const s = res.summary;
      setNotice({
        tone: "success",
        text: `Restore (${res.mode}) complete: ${s.usersAdded} users added, ${s.usersUpdated} updated, ${s.numbersAdded} numbers, ${s.messagesAdded} messages. Totals: ${s.totalUsers} users, ${s.totalNumbers} numbers, ${s.totalMessages} messages.`,
      });
      setPreview(null);
      setConfirmReplace(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadSummary();
      onRestored();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Backup import failed.",
      });
    } finally {
      setImporting(false);
    }
  }

  const c = summary?.counts;

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs ${
            notice.tone === "success"
              ? "bg-emerald-950/30 border-emerald-800/60 text-emerald-200"
              : "bg-red-950/40 border-red-800/60 text-red-200"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Current Dataset Summary */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Backup &amp; Restore</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Export or restore user accounts, balances, API keys, allocations, numbers, messages, and settings.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadSummary}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2A45] text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
          {[
            { label: "Accounts", value: c?.users ?? 0 },
            { label: "Numbers", value: c?.numbers ?? 0 },
            { label: "Messages", value: c?.messages ?? 0 },
            { label: "Billing Txs", value: c?.billingTransactions ?? 0 },
            { label: "Tickets", value: c?.tickets ?? 0 },
            { label: "Backup Size", value: summary ? formatBytes(summary.approxSizeBytes) : "—" },
          ].map((item) => (
            <div key={item.label} className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-3">
              <p className="text-[11px] text-slate-500">{item.label}</p>
              <p className="text-base font-semibold text-white font-mono tabular-nums mt-0.5">
                {typeof item.value === "number" ? item.value.toLocaleString() : item.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Export Card */}
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Download className="h-4 w-4 text-emerald-400" />
            <span>Download Backup (Export)</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Backups are signed with a SHA-256 integrity checksum. Server-only runtime API tokens (IVASMS key, webhook secret, Telegram bot token) are excluded for safety.
          </p>

          <div className="space-y-3 pt-1">
            <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-white">Full Backup (Accounts + All Data)</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Users, wallets, 2FA, alerts, numbers, messages, billing, tickets, notices, pricing &amp; logs.
                </p>
              </div>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleExport("all")}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{exporting === "all" ? "Exporting..." : "Export Full"}</span>
              </button>
            </div>

            <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-white">Accounts &amp; Billing Only</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Users, balances, transactions, deposits, range pricing, notices &amp; tickets (smaller file).
                </p>
              </div>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleExport("users")}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] disabled:opacity-50 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{exporting === "users" ? "Exporting..." : "Export Accounts"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Import Card */}
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Upload className="h-4 w-4 text-violet-400" />
            <span>Import / Restore Backup</span>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Select backup JSON file</label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileSelected}
              className="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-[#19233D] file:text-white hover:file:bg-[#223052] cursor-pointer"
            />
          </div>

          {preview && (
            <div className="rounded-lg bg-[#090D16] border border-[#1E2A45] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-white truncate">{preview.fileName}</span>
                <span className="font-mono text-slate-400 shrink-0">{formatBytes(preview.fileSizeBytes)}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Scope: <span className="text-slate-300">{preview.scope}</span>
                {preview.exportedAt ? ` · Exported ${formatDateTime(preview.exportedAt)}` : ""}
                {preview.exportedBy ? ` by ${preview.exportedBy}` : ""}
              </p>
              <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[11px] text-slate-300 tabular-nums">
                <span>Users: {preview.usersCount}</span>
                <span>Numbers: {preview.numbersCount}</span>
                <span>Messages: {preview.messagesCount}</span>
                <span>Billing Txs: {preview.transactionsCount}</span>
                <span>Deposits: {preview.depositsCount}</span>
                <span>Tickets: {preview.ticketsCount}</span>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs text-slate-300">Import mode</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setImportMode("merge");
                  setConfirmReplace(false);
                }}
                className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer ${
                  importMode === "merge"
                    ? "bg-blue-600/20 border-blue-500/60 text-white"
                    : "bg-[#090D16] border-[#1E2A45] text-slate-400"
                }`}
              >
                <span className="block">Merge (Safe)</span>
                <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
                  Add missing &amp; update matching
                </span>
              </button>
              <button
                type="button"
                onClick={() => setImportMode("replace")}
                className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer ${
                  importMode === "replace"
                    ? "bg-rose-600/20 border-rose-500/60 text-rose-100"
                    : "bg-[#090D16] border-[#1E2A45] text-slate-400"
                }`}
              >
                <span className="block">Replace All</span>
                <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
                  Overwrite current store
                </span>
              </button>
            </div>
          </div>

          {importMode === "replace" && (
            <label className="flex items-start gap-2.5 text-xs text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmReplace}
                onChange={(e) => setConfirmReplace(e.target.checked)}
                className="mt-0.5 accent-rose-500"
              />
              <span>
                I understand this replaces existing records with the backup file (your current admin account is kept safe to prevent lockout).
              </span>
            </label>
          )}

          <div className="flex items-center justify-between pt-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-blue-400" />
              SHA-256 verified on upload
            </span>
            <button
              type="button"
              disabled={!preview || importing || (importMode === "replace" && !confirmReplace)}
              onClick={handleImport}
              className={`px-4 py-2 rounded-lg text-xs font-medium text-white disabled:opacity-50 cursor-pointer ${
                importMode === "replace"
                  ? "bg-rose-600 hover:bg-rose-500"
                  : "bg-blue-600 hover:bg-blue-500"
              }`}
            >
              {importing ? "Importing..." : importMode === "replace" ? "Replace & Restore" : "Merge & Restore"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
