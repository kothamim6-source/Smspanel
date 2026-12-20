import { useCallback, useEffect, useState } from "react";
import { Megaphone, Trash2, Pin, Send, CheckCircle2, XCircle } from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { AnnouncementItem, SupportTicket } from "../types";

export function AdminSupportPanel() {
  const [notices, setNotices] = useState<AnnouncementItem[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState<"info" | "warning" | "update">("info");
  const [pinned, setPinned] = useState(true);
  const [replyText, setReplyText] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [nRes, tRes] = await Promise.all([
        apiRequest<{ notices: AnnouncementItem[] }>("/api/notices"),
        apiRequest<{ tickets: SupportTicket[] }>("/api/admin/tickets"),
      ]);
      setNotices(nRes.notices);
      setTickets(tRes.tickets);
      if (!selectedId && tRes.tickets.length > 0) setSelectedId(tRes.tickets[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notices and tickets.");
    }
  }, [selectedId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handlePostNotice(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{ notices: AnnouncementItem[] }>("/api/admin/notices", {
        method: "POST",
        body: JSON.stringify({ title, body, severity, pinned }),
      });
      setNotices(res.notices);
      setTitle("");
      setBody("");
      setStatusMsg("Announcement published.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish notice.");
    }
  }

  async function handleDeleteNotice(id: string) {
    setError(null);
    try {
      const res = await apiRequest<{ notices: AnnouncementItem[] }>(`/api/admin/notices/${id}`, {
        method: "DELETE",
      });
      setNotices(res.notices);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete notice.");
    }
  }

  async function handleReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setError(null);
    try {
      const res = await apiRequest<{ ticket: SupportTicket }>(`/api/admin/tickets/${selectedId}/reply`, {
        method: "POST",
        body: JSON.stringify({ message: replyText }),
      });
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      setReplyText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reply.");
    }
  }

  async function handleSetStatus(id: string, status: "open" | "answered" | "closed") {
    setError(null);
    try {
      const res = await apiRequest<{ ticket: SupportTicket }>(`/api/admin/tickets/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update ticket status.");
    }
  }

  const activeTicket = tickets.find((t) => t.id === selectedId) || null;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-lg bg-emerald-950/30 border border-emerald-800/60 px-4 py-2.5 text-xs text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Notices Management */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handlePostNotice}
          className="lg:col-span-5 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Megaphone className="h-4 w-4 text-blue-400" />
            <span>Post Announcement</span>
          </div>
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Announcement title"
            className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white"
          />
          <textarea
            required
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Message shown to users..."
            className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white"
          />
          <div className="flex items-center justify-between gap-3">
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "info" | "warning" | "update")}
              className="rounded-lg bg-[#090D16] border border-[#1E2A45] px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="info">Info</option>
              <option value="update">Update</option>
              <option value="warning">Warning</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
              />
              <span>Pin to Overview</span>
            </label>
          </div>
          <button
            type="submit"
            className="w-full py-2 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 cursor-pointer"
          >
            Publish Notice
          </button>
        </form>

        <div className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2A45] text-sm font-semibold text-white">
            Published Notices ({notices.length})
          </div>
          <div className="divide-y divide-[#18233D] max-h-72 overflow-y-auto">
            {notices.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">No announcements yet.</div>
            ) : (
              notices.map((n) => (
                <div key={n.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      {n.pinned && <Pin className="h-3 w-3 text-amber-400 shrink-0" />}
                      <span className="truncate">{n.title}</span>
                      <span className="text-[10px] uppercase text-slate-500 ml-1">{n.severity}</span>
                    </div>
                    <p className="text-slate-400 mt-1 whitespace-pre-wrap">{n.body}</p>
                    <p className="text-[11px] text-slate-500 mt-1">{formatDateTime(n.createdAt)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteNotice(n.id)}
                    className="p-1.5 rounded text-slate-400 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                    title="Delete notice"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Support Tickets Management */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E2A45] text-xs font-semibold text-white">
            All Support Tickets ({tickets.length})
          </div>
          <div className="divide-y divide-[#18233D] max-h-96 overflow-y-auto">
            {tickets.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">No tickets submitted yet.</div>
            ) : (
              tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full text-left px-4 py-3 cursor-pointer transition-colors ${
                    selectedId === t.id ? "bg-blue-600/15" : "hover:bg-[#141E36]/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white truncate">{t.subject}</span>
                    <span
                      className={`text-[10px] uppercase font-medium ${
                        t.status === "answered"
                          ? "text-emerald-400"
                          : t.status === "closed"
                          ? "text-slate-500"
                          : "text-amber-400"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {t.displayName} (@{t.username}) · {t.priority}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-8 rounded-xl bg-[#0F1629] border border-[#1E2A45] flex flex-col min-h-[340px]">
          {!activeTicket ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-6">
              Select a ticket to reply or close.
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-[#1E2A45] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">{activeTicket.subject}</h3>
                  <p className="text-[11px] text-slate-500">
                    From {activeTicket.displayName} (@{activeTicket.username}) · {activeTicket.priority} priority
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {activeTicket.status !== "closed" ? (
                    <button
                      type="button"
                      onClick={() => handleSetStatus(activeTicket.id, "closed")}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#1E2A45] text-[11px] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <XCircle className="h-3 w-3" />
                      Close
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSetStatus(activeTicket.id, "open")}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-700/60 text-[11px] text-emerald-300 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Reopen
                    </button>
                  )}
                </div>
              </div>
              <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-80">
                {activeTicket.replies.map((r) => (
                  <div
                    key={r.id}
                    className={`rounded-lg p-3 border text-xs ${
                      r.authorRole === "admin"
                        ? "bg-blue-500/10 border-blue-500/30 ml-8"
                        : "bg-[#090D16] border-[#1E2A45] mr-8"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span className="font-medium text-slate-200">{r.authorName}</span>
                      <span>{formatDateTime(r.createdAt)}</span>
                    </div>
                    <p className="text-slate-200 whitespace-pre-wrap">{r.message}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleReply} className="p-4 border-t border-[#1E2A45] flex gap-2">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write support reply..."
                  className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={!replyText.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Reply
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
