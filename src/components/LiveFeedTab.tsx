import { useEffect, useState, useCallback } from "react";
import { Radio, Search, RefreshCw, Copy, Check, Send } from "lucide-react";
import { apiRequest, formatRelativeTime } from "../api";
import type { LiveFeedItem } from "../types";

interface LiveFeedTabProps {
  liveFeed: LiveFeedItem[];
  sseConnected: boolean;
  onRequestRange: (rangeName: string) => void;
}

export function LiveFeedTab({
  liveFeed,
  sseConnected,
  onRequestRange,
}: LiveFeedTabProps) {
  const [items, setItems] = useState<LiveFeedItem[]>(liveFeed);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim()
        ? `?limit=80&search=${encodeURIComponent(search.trim())}`
        : "?limit=80";
      const res = await apiRequest<{ items: LiveFeedItem[] }>(
        `/api/dashboard/live-feed${qs}`
      );
      setItems(res.items || []);
    } catch {
      // keep existing items visible on transient errors
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  // Merge incoming real-time SSE feed cards at the top
  useEffect(() => {
    if (liveFeed.length === 0) return;
    const q = search.trim().toLowerCase();
    setItems((prev) => {
      const existing = new Set(prev.map((i) => i.id));
      const fresh = liveFeed.filter((item) => {
        if (existing.has(item.id)) return false;
        if (!q) return true;
        return (
          item.rangeName.toLowerCase().includes(q) ||
          item.source.toLowerCase().includes(q) ||
          item.numberMasked.toLowerCase().includes(q)
        );
      });
      if (fresh.length === 0) return prev;
      return [...fresh, ...prev].slice(0, 100);
    });
  }, [liveFeed, search]);

  async function copyRange(id: string, rangeName: string) {
    try {
      await navigator.clipboard.writeText(rangeName);
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Live SMS Feed</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Real-time masked OTP traffic showing which ranges and services are active right now. Copy any range to request numbers.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-700/50 bg-emerald-950/30 px-3 py-1.5 text-xs text-emerald-300">
            <span
              className={`h-2 w-2 rounded-full ${
                sseConnected ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
              }`}
            />
            <span>{sseConnected ? "Listening" : "Reconnecting"}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadFeed()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2A45] bg-[#0F1629] hover:bg-[#19233D] px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by range or service (e.g. Facebook, Bangladesh)..."
          className="w-full rounded-lg bg-[#0F1629] border border-[#1E2A45] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
      </div>

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-32 rounded-xl bg-[#0F1629] border border-[#1E2A45] animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] py-16 px-6 text-center space-y-2">
          <Radio className="h-6 w-6 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">
            Waiting for live SMS traffic
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            As soon as OTP messages arrive on active ranges, masked previews appear here in real time. Verification codes and account details are always hidden for privacy.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => (
            <article
              key={item.id}
              className="rounded-xl bg-[#0F1629] border border-[#1E2A45] hover:border-[#2C3E66] p-4 flex flex-col justify-between gap-3 transition-colors"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white truncate">
                      {item.rangeName}
                    </h3>
                    <p className="text-xs font-mono text-blue-300 tabular-nums mt-0.5">
                      {item.numberMasked}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {formatRelativeTime(item.timestamp)}
                  </span>
                </div>

                <p className="text-xs text-slate-400">
                  From{" "}
                  <span className="text-slate-100 font-medium">
                    {item.source}
                  </span>
                </p>

                <p className="text-xs text-slate-200 bg-[#090D16] border border-[#1A2540] rounded-lg px-3 py-2 leading-relaxed break-words">
                  {item.messageMasked}
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void copyRange(item.id, item.rangeName)}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Range</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onRequestRange(item.rangeName)}
                  className="inline-flex items-center gap-1.5 text-xs text-violet-300 hover:text-white cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Request</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
