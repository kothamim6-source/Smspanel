import { useCallback, useEffect, useState } from "react";
import {
  UserPlus,
  ArrowLeftRight,
  Ban,
  CheckCircle2,
  AlertCircle,
  Wallet,
  Copy,
  Check,
  X,
} from "lucide-react";
import { apiRequest, formatRelativeTime } from "../api";
import type { PublicUser } from "../types";

export default function ResellerTab() {
  const [subUsers, setSubUsers] = useState<PublicUser[]>([]);
  const [walletBalance, setWalletBalance] = useState(0);
  const [isAdmin, setIsAdmin] = useState(false);
  const [availableRanges, setAvailableRanges] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [initialBalance, setInitialBalance] = useState("0");
  const [selectedRanges, setSelectedRanges] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Transfer modal
  const [transferTarget, setTransferTarget] = useState<PublicUser | null>(null);
  const [transferDir, setTransferDir] = useState<"send" | "reclaim">("send");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferNote, setTransferNote] = useState("");
  const [transferring, setTransferring] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        walletBalanceUsd: number;
        isAdmin: boolean;
        availableRanges: string[];
        subUsers: PublicUser[];
      }>("/api/reseller/sub-users");
      setSubUsers(res.subUsers);
      setWalletBalance(res.walletBalanceUsd);
      setIsAdmin(res.isAdmin);
      setAvailableRanges(res.availableRanges);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sub-users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleRange = (range: string) => {
    setSelectedRanges((prev) =>
      prev.includes(range) ? prev.filter((r) => r !== range) : [...prev, range]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        apiKey: string;
        user: PublicUser;
        walletBalanceUsd: number;
      }>("/api/reseller/sub-users", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          initialBalanceUsd: Number(initialBalance) || 0,
          allocationMode: selectedRanges.length > 0 ? "restricted" : "all",
          allowedRanges: selectedRanges,
        }),
      });
      setSubUsers((prev) => [res.user, ...prev]);
      setWalletBalance(res.walletBalanceUsd);
      setCreatedKey(res.apiKey);
      setName("");
      setEmail("");
      setPassword("");
      setInitialBalance("0");
      setSelectedRanges([]);
      setNotice(`Created sub-user ${res.user.displayName}. Save the API key shown below.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create sub-user.");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleBan = async (u: PublicUser) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ success: boolean; user: PublicUser }>(`/api/reseller/sub-users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ banned: !u.banned }),
      });
      setSubUsers((prev) => prev.map((x) => (x.id === u.id ? res.user : x)));
      setNotice(`${res.user.displayName} is now ${res.user.banned ? "suspended" : "active"}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update sub-user.");
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setTransferring(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        success: boolean;
        user: PublicUser;
        walletBalanceUsd: number;
      }>(`/api/reseller/sub-users/${transferTarget.id}/transfer`, {
        method: "POST",
        body: JSON.stringify({
          direction: transferDir,
          amountUsd: Number(transferAmount),
          note: transferNote,
        }),
      });
      setSubUsers((prev) => prev.map((x) => (x.id === res.user.id ? res.user : x)));
      setWalletBalance(res.walletBalanceUsd);
      setNotice(
        `${transferDir === "send" ? "Sent" : "Reclaimed"} $${Number(transferAmount).toFixed(4)} ${
          transferDir === "send" ? "to" : "from"
        } ${res.user.displayName}.`
      );
      setTransferTarget(null);
      setTransferAmount("");
      setTransferNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setTransferring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white tracking-tight">Reseller Panel</h2>
          <p className="text-sm text-slate-400 mt-1">
            Create sub-users, allocate ranges within your access, and transfer wallet balance.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="px-3.5 py-2 rounded-lg bg-[#0F1629] border border-[#1E2A45] flex items-center gap-2 text-xs">
            <Wallet className="w-4 h-4 text-emerald-400" />
            <span className="text-slate-400">{isAdmin ? "Admin Pool" : "Wallet"}:</span>
            <span className="font-semibold text-white tabular-nums">
              {isAdmin ? "Unlimited" : `$${walletBalance.toFixed(4)}`}
            </span>
          </div>
          <button
            onClick={() => {
              setCreatedKey(null);
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition"
          >
            <UserPlus className="w-3.5 h-3.5" />
            New Sub-User
          </button>
        </div>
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

      {createdKey && (
        <div className="rounded-xl bg-[#0F1629] border border-emerald-500/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-emerald-300">Sub-user API key (shown once):</p>
            <code className="text-xs font-mono text-white break-all">{createdKey}</code>
          </div>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(createdKey);
              setCopiedKey(true);
              setTimeout(() => setCopiedKey(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E2A45] text-xs text-white"
          >
            {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey ? "Copied" : "Copy Key"}
          </button>
        </div>
      )}

      <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B1120] text-slate-400 border-b border-[#1E2A45]">
              <tr>
                <th className="px-5 py-3 font-medium">Sub-User</th>
                <th className="px-5 py-3 font-medium">Access</th>
                <th className="px-5 py-3 font-medium text-right">Balance</th>
                <th className="px-5 py-3 font-medium text-right">OTPs</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Last Active</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2A45]/70">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    Loading sub-users...
                  </td>
                </tr>
              ) : subUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    No sub-users created yet.
                  </td>
                </tr>
              ) : (
                subUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3">
                      <div className="text-slate-100 font-medium">{u.displayName}</div>
                      <div className="text-[11px] text-slate-500">{u.email || u.username}</div>
                    </td>
                    <td className="px-5 py-3 text-slate-300">
                      {u.allocationMode === "restricted"
                        ? `${u.allowedRanges.length} range(s)`
                        : "All assigned"}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-emerald-400 tabular-nums">
                      ${u.balanceUsd.toFixed(4)}
                    </td>
                    <td className="px-5 py-3 text-right text-slate-300 tabular-nums">{u.lifetimeOtps}</td>
                    <td className={`px-5 py-3 font-medium ${u.banned ? "text-rose-400" : "text-emerald-400"}`}>
                      {u.banned ? "Suspended" : "Active"}
                    </td>
                    <td className="px-5 py-3 text-slate-400">{formatRelativeTime(u.lastActiveAt)}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => {
                            setTransferTarget(u);
                            setTransferDir("send");
                            setTransferAmount("");
                            setTransferNote("");
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 transition"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          Transfer
                        </button>
                        <button
                          onClick={() => handleToggleBan(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1E2A45] text-slate-200 hover:bg-slate-700 transition"
                        >
                          <Ban className="w-3 h-3" />
                          {u.banned ? "Activate" : "Suspend"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Sub-User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Create Sub-User</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Full Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Email</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Password</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Initial Credit (USD)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={initialBalance}
                  onChange={(e) => setInitialBalance(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white tabular-nums"
                />
              </div>
            </div>

            {availableRanges.length > 0 && (
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">
                  Allowed Ranges (optional — leave empty for all your ranges)
                </label>
                <div className="max-h-32 overflow-y-auto rounded-lg bg-[#0B1120] border border-[#1E2A45] p-2 space-y-1">
                  {availableRanges.map((r) => (
                    <label key={r} className="flex items-center gap-2 text-xs text-slate-300 px-1 py-0.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedRanges.includes(r)}
                        onChange={() => toggleRange(r)}
                      />
                      <span>{r}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3.5 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                {creating ? "Creating..." : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Balance Transfer Modal */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleTransfer}
            className="w-full max-w-sm rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Balance Transfer</h3>
              <button type="button" onClick={() => setTransferTarget(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Account: <span className="text-white">{transferTarget.displayName}</span> (Balance: $
              {transferTarget.balanceUsd.toFixed(4)})
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTransferDir("send")}
                className={`py-2 rounded-lg text-xs font-medium border ${
                  transferDir === "send"
                    ? "bg-blue-600/20 border-blue-500 text-blue-200"
                    : "bg-[#0B1120] border-[#1E2A45] text-slate-400"
                }`}
              >
                Send Credit
              </button>
              <button
                type="button"
                onClick={() => setTransferDir("reclaim")}
                className={`py-2 rounded-lg text-xs font-medium border ${
                  transferDir === "reclaim"
                    ? "bg-amber-600/20 border-amber-500 text-amber-200"
                    : "bg-[#0B1120] border-[#1E2A45] text-slate-400"
                }`}
              >
                Reclaim Balance
              </button>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Amount (USD)</label>
              <input
                required
                type="number"
                min="0.0001"
                step="0.0001"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Note (optional)</label>
              <input
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B1120] border border-[#1E2A45] text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-[#1E2A45] text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={transferring}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                {transferring ? "Processing..." : "Confirm Transfer"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
