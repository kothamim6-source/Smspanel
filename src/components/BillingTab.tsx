import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import { apiRequest, formatDateTime } from "../api";
import type {
  BillingSettings,
  BillingTransaction,
  DepositRequest,
  PublicUser,
} from "../types";

interface BillingTabProps {
  onUserUpdated: (user: PublicUser) => void;
}

const METHODS = ["bKash", "Nagad", "Binance Pay", "USDT (TRC20)", "Bank Transfer"];

export function BillingTab({ onUserUpdated }: BillingTabProps) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [settings, setSettings] = useState<BillingSettings | null>(null);
  const [transactions, setTransactions] = useState<BillingTransaction[]>([]);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("bKash");
  const [reference, setReference] = useState("");
  const [userNote, setUserNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const [activeView, setActiveView] = useState<"transactions" | "deposits">("transactions");

  const onUserUpdatedRef = useRef(onUserUpdated);
  onUserUpdatedRef.current = onUserUpdated;

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        user: PublicUser;
        settings: BillingSettings;
        transactions: BillingTransaction[];
        deposits: DepositRequest[];
      }>("/api/billing/overview");
      setUser(res.user);
      setSettings(res.settings);
      setTransactions(res.transactions);
      setDeposits(res.deposits);
      onUserUpdatedRef.current(res.user);
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to load billing details.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  async function handleDepositSubmit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ deposit: DepositRequest }>("/api/billing/deposits", {
        method: "POST",
        body: JSON.stringify({
          amountUsd: Number(amount),
          method,
          reference,
          userNote,
        }),
      });
      setDeposits((prev) => [res.deposit, ...prev]);
      setAmount("");
      setReference("");
      setUserNote("");
      setActiveView("deposits");
      setNotice({
        tone: "success",
        text: `Deposit request of $${res.deposit.amountUsd.toFixed(2)} submitted for review.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not submit deposit request.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Available Balance</span>
            <Wallet className="h-4 w-4 text-blue-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            ${(user?.balanceUsd ?? 0).toFixed(4)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {settings?.chargeOnApiMessageRead
              ? "Auto-charged per new OTP"
              : "Per-OTP billing paused"}
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Total Deposited</p>
          <p className="mt-2 text-2xl font-semibold text-emerald-300 font-mono tabular-nums">
            ${(user?.totalDepositedUsd ?? 0).toFixed(2)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {deposits.filter((d) => d.status === "pending").length} pending requests
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Total Spent</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            ${(user?.totalSpentUsd ?? 0).toFixed(4)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {user?.lifetimeOtps.toLocaleString() ?? 0} lifetime OTPs
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-5">
          <p className="text-xs text-slate-400">Rate Per OTP</p>
          <p className="mt-2 text-2xl font-semibold text-violet-300 font-mono tabular-nums">
            ${(user?.effectiveOtpCostUsd ?? 0).toFixed(4)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {user?.customOtpCostUsd !== null && user?.customOtpCostUsd !== undefined
              ? "Custom account rate"
              : "Standard rate"}
          </p>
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

      {/* Main 2-column layout: Deposit Form + Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleDepositSubmit}
          className="lg:col-span-5 rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-white">Request Credit Top-Up</h2>
            {settings?.paymentInstructions && (
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {settings.paymentInstructions}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Amount (USD)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="10.00"
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Payment method
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Transaction ID / Reference
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. TRX9A2B3C4D"
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Note (optional)
            </label>
            <input
              type="text"
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              placeholder="Sender number or extra details"
              className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 transition-all cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? "Submitting..." : "Submit Deposit Request"}</span>
          </button>
        </form>

        <section className="lg:col-span-7 rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#1E2A45]">
            <div className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-[#1E2A45] rounded-lg">
              <button
                type="button"
                onClick={() => setActiveView("transactions")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  activeView === "transactions"
                    ? "bg-[#19233D] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Transactions ({transactions.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveView("deposits")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  activeView === "deposits"
                    ? "bg-[#19233D] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Deposit Requests ({deposits.length})
              </button>
            </div>
            <button
              type="button"
              onClick={loadBilling}
              className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {activeView === "transactions" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">Time</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18233D] text-xs">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-12 px-4 text-center text-slate-500">
                        No balance transactions recorded yet.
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
                          <td className="py-3 px-4 text-slate-200">
                            {tx.description}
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
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2A45] text-xs font-medium text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">Date</th>
                    <th className="py-3 px-4">Method &amp; Reference</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18233D] text-xs">
                  {deposits.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-12 px-4 text-center text-slate-500">
                        No deposit requests submitted yet.
                      </td>
                    </tr>
                  ) : (
                    deposits.map((dep) => (
                      <tr key={dep.id} className="hover:bg-[#141E36]/60">
                        <td className="py-3 px-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDateTime(dep.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-slate-100 font-medium">{dep.method}</p>
                          <p className="font-mono text-[11px] text-slate-400 mt-0.5">
                            {dep.reference}
                          </p>
                          {dep.adminNote && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Note: {dep.adminNote}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-white tabular-nums whitespace-nowrap">
                          ${dep.amountUsd.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap capitalize">
                          <span
                            className={
                              dep.status === "approved"
                                ? "text-emerald-300"
                                : dep.status === "rejected"
                                  ? "text-red-300"
                                  : "text-amber-300"
                            }
                          >
                            {dep.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
