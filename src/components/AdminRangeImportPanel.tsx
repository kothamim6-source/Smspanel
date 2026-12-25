import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Upload,
  Download,
  Search,
  RefreshCw,
  Plus,
  Flame,
  FileText,
  Users,
  Database,
  CheckCircle2,
  X,
} from "lucide-react";
import { apiRequest, downloadAdminNumbersExport, formatRelativeTime } from "../api";
import type { HotRangeItem } from "../types";

interface AssignableUser {
  id: string;
  username: string;
  displayName: string;
  assignedCount: number;
}

interface RangeFinderResponse {
  success: boolean;
  ranges: HotRangeItem[];
  availableServices: string[];
  users: AssignableUser[];
  summary: {
    totalRanges: number;
    totalPool: number;
    totalFree: number;
    activeTraffic24h: number;
  };
}

interface ImportResult {
  success: boolean;
  rangeName: string;
  addedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
  invalidCount: number;
  truncated: boolean;
  assignedToUsername: string | null;
  assignedCount: number;
  totalInRange: number;
}

interface AdminRangeImportPanelProps {
  onUpdated: () => void;
}

const QUICK_SERVICES = ["", "Facebook", "Instagram", "WhatsApp", "Telegram", "Google", "TikTok"];

function countParsedCandidates(text: string): number {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(/[,\t;]+/).map((c) => c.trim().replace(/^["']|["']$/g, ""));
    let matched = false;
    for (const col of cols) {
      const stripped = col.replace(/[+\s\-().]/g, "");
      if (/^\d{6,18}$/.test(stripped)) {
        seen.add(stripped);
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const part of trimmed.split(/\s+/)) {
        const clean = part.replace(/^["'+(\[]|[)"'\],;]+$/g, "").replace(/[+\s\-().]/g, "");
        if (/^\d{6,18}$/.test(clean)) seen.add(clean);
      }
    }
  }
  return seen.size;
}

export function AdminRangeImportPanel({ onUpdated }: AdminRangeImportPanelProps) {
  const [ranges, setRanges] = useState<HotRangeItem[]>([]);
  const [availableServices, setAvailableServices] = useState<string[]>([]);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [summary, setSummary] = useState({
    totalRanges: 0,
    totalPool: 0,
    totalFree: 0,
    activeTraffic24h: 0,
  });

  // Finder filters
  const [serviceFilter, setServiceFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"rate" | "active" | "free">("rate");
  const [loading, setLoading] = useState(true);

  // Import form state
  const [rangeName, setRangeName] = useState("");
  const [numbersText, setNumbersText] = useState("");
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [overwriteRange, setOverwriteRange] = useState(false);
  const [assignUserId, setAssignUserId] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  // Export controls
  const [exportStatus, setExportStatus] = useState<"all" | "free" | "assigned">("all");
  const [exportRange, setExportRange] = useState("");
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);

  // Notice
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const importCardRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectedCount = useMemo(() => countParsedCandidates(numbersText), [numbersText]);

  const loadFinder = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ sort: sortBy, limit: "500" });
      if (serviceFilter.trim()) params.set("service", serviceFilter.trim());
      if (searchQuery.trim()) params.set("search", searchQuery.trim());
      const res = await apiRequest<RangeFinderResponse>(
        `/api/admin/range-finder?${params.toString()}`
      );
      setRanges(res.ranges);
      setAvailableServices(res.availableServices);
      setUsers(res.users);
      setSummary(res.summary);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load range finder.",
      });
    } finally {
      setLoading(false);
    }
  }, [serviceFilter, searchQuery, sortBy]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadFinder();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadFinder]);

  const allRangeNames = useMemo(() => {
    const set = new Set<string>();
    for (const r of ranges) set.add(r.rangeName);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [ranges]);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setNotice({ tone: "error", text: "File is too large (max 5 MB)." });
      return;
    }
    try {
      const content = await file.text();
      setNumbersText(content);
      setUploadedFileName(file.name);
      setImportResult(null);
      setNotice(null);
    } catch {
      setNotice({ tone: "error", text: "Could not read selected file." });
    } finally {
      e.target.value = "";
    }
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setImportResult(null);
    const cleanRange = rangeName.trim();
    if (!cleanRange) {
      setNotice({ tone: "error", text: "Enter an existing or new range name." });
      return;
    }
    if (!numbersText.trim() || detectedCount === 0) {
      setNotice({ tone: "error", text: "Upload a .txt/.csv file or paste at least one valid number." });
      return;
    }
    setImporting(true);
    try {
      const res = await apiRequest<ImportResult>("/api/admin/numbers/import", {
        method: "POST",
        body: JSON.stringify({
          rangeName: cleanRange,
          numbers: numbersText,
          overwriteRange,
          assignUserId: assignUserId || undefined,
        }),
      });
      setImportResult(res);
      setNumbersText("");
      setUploadedFileName(null);
      setNotice({
        tone: "success",
        text: `Imported into "${res.rangeName}": ${res.addedCount} added, ${res.updatedCount} updated, ${res.skippedDuplicates} skipped duplicate(s).`,
      });
      await loadFinder();
      onUpdated();
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to import numbers.",
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleExport(format: "txt" | "csv", specificRange?: string) {
    const key = `${specificRange || "all"}_${format}`;
    setExportingFmt(key);
    setNotice(null);
    try {
      await downloadAdminNumbersExport(format, {
        range: specificRange !== undefined ? specificRange : exportRange || undefined,
        status: specificRange ? "all" : exportStatus,
        search: specificRange ? undefined : searchQuery || undefined,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Export failed.",
      });
    } finally {
      setExportingFmt(null);
    }
  }

  function handlePrefillRange(targetRange: string) {
    setRangeName(targetRange);
    setImportResult(null);
    importCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const serviceDropdownOptions = useMemo(() => {
    const merged = new Set<string>(QUICK_SERVICES.filter(Boolean));
    for (const s of availableServices) merged.add(s);
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [availableServices]);

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-xs text-slate-400">Total Ranges</p>
          <p className="mt-1.5 text-2xl font-semibold text-white font-mono tabular-nums">
            {summary.totalRanges.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Visible to users for requests</p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-xs text-slate-400">Total Pool Numbers</p>
          <p className="mt-1.5 text-2xl font-semibold text-blue-300 font-mono tabular-nums">
            {summary.totalPool.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">All imported &amp; synced numbers</p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-xs text-slate-400">Free Available</p>
          <p className="mt-1.5 text-2xl font-semibold text-emerald-300 font-mono tabular-nums">
            {summary.totalFree.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Ready to assign to users</p>
        </div>
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4">
          <p className="text-xs text-slate-400">Active Traffic (24h)</p>
          <p className="mt-1.5 text-2xl font-semibold text-amber-300 font-mono tabular-nums">
            {summary.activeTraffic24h.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Messages across all ranges</p>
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
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Import & File Upload Card */}
      <section
        ref={importCardRef}
        className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Upload className="h-4 w-4 text-blue-400" />
              Bulk Number Import (.txt / .csv Upload or Paste)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Add numbers into an existing range or create a brand-new range. Imported ranges immediately appear for users to request.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.csv,text/plain,text/csv"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-600/15 text-xs font-medium text-blue-200 hover:bg-blue-600/25 cursor-pointer whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Upload .txt / .csv</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleImport} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Range Name (existing or new)
              </label>
              <input
                type="text"
                list="admin-existing-ranges"
                required
                value={rangeName}
                onChange={(e) => setRangeName(e.target.value)}
                placeholder="e.g. MOZAMBIQUE 25884 or IVORY COAST 22507"
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <datalist id="admin-existing-ranges">
                {allRangeNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <span>Assign immediately to user (optional)</span>
              </label>
              <select
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                <option value="">Leave free in pool (for user requests)</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    @{u.username} — {u.displayName} ({u.assignedCount} assigned)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs text-slate-300">
                Phone Numbers (one per line or CSV; max 5,000 per batch)
              </label>
              <div className="flex items-center gap-3 text-[11px]">
                {uploadedFileName && (
                  <span className="text-blue-300 font-mono truncate max-w-[200px]">
                    File: {uploadedFileName}
                  </span>
                )}
                <span className="font-mono text-emerald-300 tabular-nums">
                  {detectedCount.toLocaleString()} detected
                </span>
              </div>
            </div>
            <textarea
              rows={5}
              value={numbersText}
              onChange={(e) => {
                setNumbersText(e.target.value);
                if (uploadedFileName && !e.target.value) setUploadedFileName(null);
              }}
              placeholder={"+258841234567\n258841234568\n258841234569,MOZAMBIQUE 25884"}
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={overwriteRange}
                onChange={(e) => setOverwriteRange(e.target.checked)}
                className="rounded border-[#1E2A45] bg-[#090D16] text-blue-600 focus:ring-blue-500/40"
              />
              <span>Update range if a number already exists in pool</span>
            </label>

            <button
              type="submit"
              disabled={importing || !rangeName.trim() || detectedCount === 0}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {importing
                  ? "Importing..."
                  : `Import ${detectedCount > 0 ? detectedCount.toLocaleString() : ""} Numbers to Pool`}
              </span>
            </button>
          </div>
        </form>

        {importResult && (
          <div className="rounded-lg bg-emerald-950/25 border border-emerald-800/50 px-4 py-3 text-xs text-emerald-100 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {importResult.rangeName}
            </span>
            <span>Added: <strong>{importResult.addedCount}</strong></span>
            <span>Updated: <strong>{importResult.updatedCount}</strong></span>
            <span>Skipped dupes: <strong>{importResult.skippedDuplicates}</strong></span>
            {importResult.invalidCount > 0 && (
              <span className="text-amber-300">Invalid: <strong>{importResult.invalidCount}</strong></span>
            )}
            {importResult.assignedToUsername && (
              <span className="text-blue-200">
                Assigned <strong>{importResult.assignedCount}</strong> to @{importResult.assignedToUsername}
              </span>
            )}
            <span className="text-slate-300">
              Total in range: <strong>{importResult.totalInRange}</strong>
            </span>
          </div>
        )}
      </section>

      {/* Admin Pool Export Toolbar */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-violet-400 shrink-0" />
          <div>
            <h3 className="text-xs font-semibold text-white">Export Pool Numbers</h3>
            <p className="text-[11px] text-slate-400">
              Download filtered numbers as plain .txt or spreadsheet-safe .csv
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={exportStatus}
            onChange={(e) => setExportStatus(e.target.value as "all" | "free" | "assigned")}
            className="rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-1.5 text-xs text-white focus:outline-none"
          >
            <option value="all">All Pool</option>
            <option value="free">Free Only</option>
            <option value="assigned">Assigned Only</option>
          </select>
          <select
            value={exportRange}
            onChange={(e) => setExportRange(e.target.value)}
            className="rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-1.5 text-xs text-white max-w-[210px] focus:outline-none"
          >
            <option value="">All Ranges</option>
            {allRangeNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => void handleExport("txt")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2A45] bg-[#090D16] hover:bg-[#141E36] text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingFmt === "all_txt" ? "Exporting..." : ".TXT"}</span>
          </button>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => void handleExport("csv")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-500/40 bg-violet-600/20 hover:bg-violet-600/30 text-xs font-medium text-violet-100 cursor-pointer disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingFmt === "all_csv" ? "Exporting..." : ".CSV"}</span>
          </button>
        </div>
      </section>

      {/* Live Social-Media Traffic Range Finder */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="p-4 border-b border-[#1E2A45] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">
                Live Traffic &amp; Social-Media Range Finder
              </h2>
              <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                ({ranges.length} shown)
              </span>
            </div>
            <button
              type="button"
              onClick={() => void loadFinder()}
              className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {/* Service Quick Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SERVICES.map((svc) => {
              const active = serviceFilter.toLowerCase() === svc.toLowerCase();
              return (
                <button
                  key={svc || "__all__"}
                  type="button"
                  onClick={() => setServiceFilter(svc)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                    active
                      ? "bg-blue-600/25 border-blue-500/60 text-white"
                      : "bg-[#090D16] border-[#1E2A45] text-slate-400 hover:text-white"
                  }`}
                >
                  {svc || "All Traffic"}
                </button>
              );
            })}
          </div>

          {/* Search + Dropdown + Sort */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-6 relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search range name or service..."
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={serviceFilter}
                onChange={(e) => setServiceFilter(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="">All Services</option>
                {serviceDropdownOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "rate" | "active" | "free")}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="rate">Sort: Highest Success Rate</option>
                <option value="active">Sort: Most Active (1h/24h)</option>
                <option value="free">Sort: Most Free Numbers</option>
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                <th className="py-2.5 px-4">Range</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Success Rate</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">
                  {serviceFilter ? `${serviceFilter} OTP / Msg (24h)` : "1h / 24h Traffic"}
                </th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Free / Total</th>
                <th className="py-2.5 px-4">Top Services</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#18233D] text-xs">
              {ranges.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                    {serviceFilter
                      ? `No ranges found with "${serviceFilter}" traffic in the last 24h.`
                      : "No ranges found yet. Import numbers above to create your first range."}
                  </td>
                </tr>
              ) : (
                ranges.map((r, idx) => {
                  const badgeCls =
                    r.successTier === "high"
                      ? "bg-violet-950/50 border-violet-700/60 text-violet-300"
                      : r.successTier === "good"
                      ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-300"
                      : r.successTier === "medium"
                      ? "bg-blue-950/50 border-blue-700/60 text-blue-300"
                      : r.successTier === "low"
                      ? "bg-orange-950/50 border-orange-700/60 text-orange-300"
                      : r.successTier === "very_low"
                      ? "bg-red-950/60 border-red-700/70 text-red-300"
                      : "bg-slate-800/80 border-slate-700/70 text-slate-400";
                  return (
                    <tr key={r.rangeName} className="hover:bg-[#141E36]/60">
                      <td className="py-3 px-4">
                        <p className="font-mono text-blue-300 font-medium">
                          <span className="text-[10px] text-slate-500 mr-1.5">#{idx + 1}</span>
                          {r.rangeName}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {r.lastMessageAt
                            ? `Active ${formatRelativeTime(r.lastMessageAt)}`
                            : "No SMS traffic yet"}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-white tabular-nums">
                            {(r.successRatePct ?? 0).toFixed(1)}%
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${badgeCls}`}>
                            {r.successLabel || "No Data"}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {serviceFilter ? (
                          <>
                            <span className="text-emerald-300">{r.serviceOtps24h ?? 0}</span>
                            <span className="text-slate-600"> / </span>
                            <span className="text-slate-300">{r.serviceMessages24h ?? 0}</span>
                          </>
                        ) : (
                          <>
                            <span className={r.messages1h > 0 ? "text-emerald-300" : "text-slate-400"}>
                              {r.messages1h}
                            </span>
                            <span className="text-slate-600"> / </span>
                            <span className="text-slate-200">{r.messages24h}</span>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className={r.unassignedCount > 0 ? "text-emerald-300" : "text-slate-500"}>
                          {r.unassignedCount}
                        </span>
                        <span className="text-slate-600"> / </span>
                        <span className="text-slate-200">{r.numberCount}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-300 max-w-[200px] truncate">
                        {r.topSources.length > 0 ? r.topSources.join(", ") : "—"}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePrefillRange(r.rangeName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:text-white cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add Numbers</span>
                          </button>
                          <button
                            type="button"
                            disabled={exportingFmt === `${r.rangeName}_txt` || r.numberCount === 0}
                            onClick={() => void handleExport("txt", r.rangeName)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#1E2A45] bg-[#090D16] text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                            title="Export range as .txt"
                          >
                            <Download className="h-3 w-3" />
                            <span>.txt</span>
                          </button>
                        </div>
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
  );
}
