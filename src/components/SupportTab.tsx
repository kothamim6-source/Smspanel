import { useCallback, useEffect, useState } from "react";
import {
  Megaphone,
  MessageSquarePlus,
  Send,
  AlertCircle,
  CheckCircle2,
  Pin,
} from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type { AnnouncementItem, SupportTicket } from "../types";

export default function SupportTab() {
  const [notices, setNotices] = useState<AnnouncementItem[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState<"low" | "normal" | "high">("normal");
  const [body, setBody] = useState("");
  const [creating, setCreating] = useState(false);

  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [nRes, tRes] = await Promise.all([
        apiRequest<{ success: boolean; notices: AnnouncementItem[] }>("/api/notices"),
        apiRequest<{ success: boolean; tickets: SupportTicket[] }>("/api/tickets"),
      ]);
      setNotices(nRes.notices);
      setTickets(tRes.tickets);
      if (!selectedId && tRes.tickets.length > 0) {
        setSelectedId(tRes.tickets[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notices and tickets.");
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNoticeMsg(null);
    try {
      const res = await apiRequest<{ success: boolean; ticket: SupportTicket }>("/api/tickets", {
        method: "POST",
        body: JSON.stringify({ subject, priority, message: body }),
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setSelectedId(res.ticket.id);
      setSubject("");
      setBody("");
      setPriority("normal");
      setNoticeMsg("Support ticket submitted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit ticket.");
    } finally {
      setCreating(false);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setReplying(true);
    setError(null);
    try {
      const res = await apiRequest<{ success: boolean; ticket: SupportTicket }>(
        `/api/tickets/${selectedId}/reply`,
        {
          method: "POST",
          body: JSON.stringify({ message: replyText }),
        }
      );
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      setReplyText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reply.");
    } finally {
      setReplying(false);
    }
  };

  const activeTicket = tickets.find((t) => t.id === selectedId) || null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white tracking-tight">Notices & Support</h2>
        <p className="text-sm text-slate-400 mt-1">
          Latest panel announcements and direct support tickets.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-sm text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {noticeMsg && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-sm text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* Announcements */}
      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <Megaphone className="w-4 h-4 text-blue-400" />
          Notice Board
        </div>
        {loading ? (
          <p className="text-xs text-slate-500">Loading notices...</p>
        ) : notices.length === 0 ? (
          <p className="text-xs text-slate-500">No announcements posted yet.</p>
        ) : (
          <div className="divide-y divide-[#1E2A45]/70">
            {notices.map((n) => (
              <div key={n.id} className="py-3 first:pt-1 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {n.pinned && <Pin className="w-3.5 h-3.5 text-amber-400" />}
                    <span className="text-sm font-medium text-slate-100">{n.title}</span>
                  </div>
                  <span className="text-[11px] text-slate-500">{formatDateTime(n.createdAt)}</span>
                </div>
                <p className="text-xs text-slate-300 mt-1 whitespace-pre-wrap">{n.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tickets Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-4">
          <form
            onSubmit={handleCreateTicket}
            className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <MessageSquarePlus className="w-4 h-4 text-violet-400" />
              Open New Ticket
            </div>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as "low" | "normal" | "high")}
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-xs text-slate-200"
            >
              <option value="low">Priority: Low</option>
              <option value="normal">Priority: Normal</option>
              <option value="high">Priority: High</option>
            </select>
            <textarea
              required
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe your issue or request..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500"
            />
            <button
              type="submit"
              disabled={creating}
              className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition"
            >
              {creating ? "Submitting..." : "Submit Ticket"}
            </button>
          </form>

          <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E2A45] text-xs font-medium text-slate-300">
              Your Tickets ({tickets.length})
            </div>
            <div className="divide-y divide-[#1E2A45]/70 max-h-72 overflow-y-auto">
              {tickets.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No tickets yet.</div>
              ) : (
                tickets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full text-left px-4 py-3 transition ${
                      selectedId === t.id ? "bg-blue-600/15" : "hover:bg-white/[0.02]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-100 truncate">{t.subject}</span>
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
                    <div className="text-[11px] text-slate-500 mt-1">{formatDateTime(t.updatedAt)}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Thread */}
        <div className="lg:col-span-2 rounded-xl bg-[#0F1629] border border-[#1E2A45] flex flex-col min-h-[380px]">
          {!activeTicket ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-6">
              Select a ticket to view the conversation.
            </div>
          ) : (
            <>
              <div className="px-5 py-4 border-b border-[#1E2A45] flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-medium text-white">{activeTicket.subject}</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Priority: {activeTicket.priority} · Updated {formatDateTime(activeTicket.updatedAt)}
                  </p>
                </div>
                <span
                  className={`text-xs font-medium uppercase ${
                    activeTicket.status === "answered"
                      ? "text-emerald-400"
                      : activeTicket.status === "closed"
                      ? "text-slate-500"
                      : "text-amber-400"
                  }`}
                >
                  {activeTicket.status}
                </span>
              </div>

              <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-96">
                {activeTicket.replies.map((r) => (
                  <div
                    key={r.id}
                    className={`rounded-lg p-3 border text-xs ${
                      r.authorRole === "admin"
                        ? "bg-blue-500/10 border-blue-500/30 ml-6"
                        : "bg-[#0B1120] border-[#1E2A45] mr-6"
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

              {activeTicket.status !== "closed" && (
                <form onSubmit={handleReply} className="p-4 border-t border-[#1E2A45] flex gap-2">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply..."
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white placeholder-slate-500"
                  />
                  <button
                    type="submit"
                    disabled={replying || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Reply
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
