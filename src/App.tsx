import { useEffect, useState, useCallback, lazy, Suspense } from "react";
import {
  Activity,
  MessageSquare,
  Phone,
  Code2,
  Shield,
  LogOut,
  Menu,
  X,
  RefreshCw,
  Wallet,
  BarChart3,
  Bell,
  Network,
  LifeBuoy,
  Send,
  Radio,
} from "lucide-react";
import { apiRequest, ApiError, setSessionToken, getSessionToken } from "./api";
import type {
  ActivityEvent,
  LiveFeedItem,
  MessageRecord,
  OverviewResponse,
  PublicUser,
  SetupStatus,
} from "./types";
import { AuthView } from "./components/AuthView";
import { OverviewTab } from "./components/OverviewTab";
import { LiveFeedTab } from "./components/LiveFeedTab";
import { MessagesTab } from "./components/MessagesTab";
import { NumbersTab } from "./components/NumbersTab";
import { NumberRequestsTab } from "./components/NumberRequestsTab";
import { ApiDocsTab } from "./components/ApiDocsTab";
import type { AdminSubTab } from "./components/AdminTab";
import AlertsTab from "./components/AlertsTab";
import ResellerTab from "./components/ResellerTab";
import SupportTab from "./components/SupportTab";

const BillingTab = lazy(() =>
  import("./components/BillingTab").then((m) => ({ default: m.BillingTab }))
);
const AdminTab = lazy(() =>
  import("./components/AdminTab").then((m) => ({ default: m.AdminTab }))
);
const ReportsTab = lazy(() => import("./components/ReportsTab"));

type ActiveTab =
  | "overview"
  | "feed"
  | "requests"
  | "messages"
  | "numbers"
  | "reports"
  | "billing"
  | "reseller"
  | "alerts"
  | "support"
  | "api"
  | "admin";

export default function App() {
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [restoringSession, setRestoringSession] = useState<boolean>(
    () => Boolean(getSessionToken())
  );
  const [freshApiKey, setFreshApiKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [adminSubTab, setAdminSubTab] = useState<AdminSubTab>("requests");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [liveMessages, setLiveMessages] = useState<MessageRecord[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveFeedItem[]>([]);
  const [numberFilter, setNumberFilter] = useState("");
  const [requestedRange, setRequestedRange] = useState("");
  const [sseConnected, setSseConnected] = useState(false);
  const [isSetupRoute, setIsSetupRoute] = useState(
    () => window.location.hash === "#setup"
  );

  useEffect(() => {
    const onHashChange = () => {
      setIsSetupRoute(window.location.hash === "#setup");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Check initial setup status and restore saved session on reload
  useEffect(() => {
    let active = true;
    apiRequest<SetupStatus>("/api/auth/setup-status")
      .then((res) => {
        if (active) setSetupStatus(res);
      })
      .catch(() => {
        if (active) {
          setSetupStatus({
            adminClaimRequired: false,
            envAdminConfigured: false,
          });
        }
      });

    if (getSessionToken()) {
      apiRequest<{ user: PublicUser }>("/api/auth/me")
        .then((res) => {
          if (active) setUser(res.user);
        })
        .catch((err) => {
          if (!active) return;
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            setSessionToken(null);
            setUser(null);
          }
        })
        .finally(() => {
          if (active) setRestoringSession(false);
        });
    } else {
      setRestoringSession(false);
    }

    return () => {
      active = false;
    };
  }, []);

  const loadOverview = useCallback(async () => {
    if (!getSessionToken()) return;
    setOverviewLoading(true);
    try {
      const res = await apiRequest<OverviewResponse>("/api/dashboard/overview");
      setOverview(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken(null);
        setUser(null);
      }
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadOverview();
  }, [user, loadOverview]);

  // Real-time Server-Sent Events subscription using a one-time ticket
  useEffect(() => {
    if (!user || !getSessionToken()) return;
    let source: EventSource | null = null;
    let cancelled = false;
    let retryTimer: number | null = null;

    async function connect() {
      if (cancelled) return;
      try {
        const res = await apiRequest<{ ticket: string }>("/api/auth/sse-ticket", {
          method: "POST",
        });
        if (cancelled) return;

        source = new EventSource(`/api/stream?ticket=${encodeURIComponent(res.ticket)}`);
        source.addEventListener("connected", () => {
          if (!cancelled) setSseConnected(true);
        });
        source.addEventListener("message", (evt) => {
          try {
            const msg = JSON.parse((evt as MessageEvent).data) as MessageRecord;
            setLiveMessages((prev) => [msg, ...prev].slice(0, 20));
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener("activity", (evt) => {
          try {
            const act = JSON.parse((evt as MessageEvent).data) as ActivityEvent;
            setOverview((prev) =>
              prev
                ? {
                    ...prev,
                    recentActivity: [act, ...prev.recentActivity].slice(0, 25),
                  }
                : prev
            );
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener("feed", (evt) => {
          try {
            const feedItem = JSON.parse((evt as MessageEvent).data) as LiveFeedItem;
            setLiveFeed((prev) =>
              prev.some((i) => i.id === feedItem.id)
                ? prev
                : [feedItem, ...prev].slice(0, 80)
            );
            setOverview((prev) => {
              if (!prev) return prev;
              const existing = prev.liveFeed || [];
              if (existing.some((i) => i.id === feedItem.id)) return prev;
              return {
                ...prev,
                liveFeed: [feedItem, ...existing].slice(0, 15),
              };
            });
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener("overview", (evt) => {
          try {
            const updated = JSON.parse((evt as MessageEvent).data) as OverviewResponse;
            setOverview(updated);
          } catch {
            // ignore malformed event
          }
        });
        source.onerror = () => {
          setSseConnected(false);
          source?.close();
          if (!cancelled) {
            retryTimer = window.setTimeout(connect, 4000);
          }
        };
      } catch {
        setSseConnected(false);
        if (!cancelled) {
          retryTimer = window.setTimeout(connect, 6000);
        }
      }
    }

    connect();
    return () => {
      cancelled = true;
      setSseConnected(false);
      source?.close();
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [user]);

  function handleLogout() {
    setSessionToken(null);
    setUser(null);
    setFreshApiKey(null);
    setOverview(null);
    setLiveMessages([]);
    setLiveFeed([]);
    setActiveTab("overview");
    apiRequest<SetupStatus>("/api/auth/setup-status")
      .then((res) => setSetupStatus(res))
      .catch(() => {});
  }

  const canViewDashboardOtps =
    !user
      ? false
      : user.role === "admin" || overview?.access?.allowUserDashboardOtpView !== false;

  function handleViewNumberMessages(num: string) {
    if (!canViewDashboardOtps) {
      setActiveTab("api");
      return;
    }
    setNumberFilter(num);
    setActiveTab("messages");
  }

  function handleRequestRange(rangeName: string) {
    setRequestedRange(rangeName);
    setActiveTab("requests");
  }

  function handleGoToAdminApi() {
    setAdminSubTab("provider");
    setActiveTab("admin");
  }

  if (!setupStatus || restoringSession) {
    return (
      <div className="min-h-screen bg-[#090D16] flex items-center justify-center text-sm text-slate-400">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        setupStatus={setupStatus}
        isSetupRoute={isSetupRoute}
        onAuthenticated={(authUser, apiKey) => {
          setUser(authUser);
          if (apiKey) setFreshApiKey(apiKey);
          setSetupStatus((prev) =>
            prev ? { ...prev, adminClaimRequired: false } : prev
          );
        }}
      />
    );
  }

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: typeof Activity;
    adminOnly?: boolean;
    resellerOnly?: boolean;
    badge?: number;
  }[] = [
    { id: "overview", label: "Live Traffic", icon: Activity },
    { id: "feed", label: "Live Feed", icon: Radio },
    {
      id: "requests",
      label: "Request Numbers",
      icon: Send,
      badge: overview?.pendingNumberRequestsCount || undefined,
    },
    { id: "messages", label: "OTP Inbox", icon: MessageSquare },
    { id: "numbers", label: "My Numbers", icon: Phone },
    { id: "api", label: "API Access", icon: Code2 },
    { id: "reports", label: "Reports & Pricing", icon: BarChart3, adminOnly: true },
    { id: "billing", label: "Billing", icon: Wallet, adminOnly: true },
    { id: "reseller", label: "Reseller", icon: Network, resellerOnly: true },
    { id: "alerts", label: "Alerts & 2FA", icon: Bell },
    { id: "support", label: "Support", icon: LifeBuoy },
    { id: "admin", label: "Admin Panel", icon: Shield, adminOnly: true },
  ];

  const visibleNav = navItems.filter((item) => {
    if (item.adminOnly && user.role !== "admin") return false;
    if (item.resellerOnly && !user.isReseller && user.role !== "admin") return false;
    if (item.id === "messages" && !canViewDashboardOtps) return false;
    return true;
  });
  const activeLabel = visibleNav.find((n) => n.id === activeTab)?.label || "Live Traffic";

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col bg-[#0C1222] border-r border-[#1A2540]">
        <div className="h-16 px-5 flex items-center border-b border-[#1A2540]">
          <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
            19-20 sms panel
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-blue-600/20 to-violet-600/20 text-white border border-blue-500/30"
                    : "text-slate-400 hover:text-slate-100 hover:bg-[#141D35] border border-transparent"
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? "text-blue-400" : "text-slate-500"}`} />
                <span className="flex-1 text-left">{item.label}</span>
                {item.badge ? (
                  <span className="text-[11px] font-mono tabular-nums text-amber-300">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1A2540] space-y-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white truncate">
              {user.displayName}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {user.email || `@${user.username}`}
            </p>
            <p className="text-[11px] text-blue-300 font-mono tabular-nums mt-0.5">
              {user.role === "admin"
                ? "Administrator"
                : `${overview?.summary.totalNumbers ?? user.allowedNumbers.length} assigned numbers`}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-[#1E2A45] bg-[#090D16] hover:bg-[#141D35] py-2 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-[#0C1222] border-r border-[#1A2540] flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#1A2540]">
              <span className="text-base font-semibold text-white">
                19-20 sms panel
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-medium cursor-pointer ${
                      active
                        ? "bg-blue-600/20 text-white"
                        : "text-slate-400 hover:text-white hover:bg-[#141D35]"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-[#1A2540]">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-[#1E2A45] bg-[#090D16] py-2 text-xs text-slate-300 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-5 sm:px-8 flex items-center justify-between gap-4 border-b border-[#1A2540] bg-[#090D16]/90 backdrop-blur-sm sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-[#141D35] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline">Workspace</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-semibold text-white truncate">
                {activeLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={loadOverview}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2A45] bg-[#0F1629] hover:bg-[#16213B] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${overviewLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1320px] mx-auto px-5 sm:px-8 py-6">
          {activeTab === "overview" && (
            <OverviewTab
              overview={overview}
              loading={overviewLoading}
              isAdmin={user.role === "admin"}
              sseConnected={sseConnected}
              onRefresh={loadOverview}
              onGoToAdminApi={handleGoToAdminApi}
              onFilterNumber={handleViewNumberMessages}
              onRequestRange={handleRequestRange}
              onOpenLiveFeed={() => setActiveTab("feed")}
            />
          )}

          {activeTab === "feed" && (
            <LiveFeedTab
              liveFeed={liveFeed}
              sseConnected={sseConnected}
              onRequestRange={handleRequestRange}
            />
          )}

          {activeTab === "requests" && (
            <NumberRequestsTab
              prefilledRange={requestedRange}
              onClearPrefill={() => setRequestedRange("")}
              onOpenMyNumbers={() => setActiveTab("numbers")}
              onOpenOtpInbox={() => setActiveTab("messages")}
              onOpenApiDocs={() => setActiveTab("api")}
            />
          )}

          {activeTab === "messages" && (
            canViewDashboardOtps ? (
              <MessagesTab
                initialNumberFilter={numberFilter}
                onClearNumberFilter={() => setNumberFilter("")}
                liveMessages={liveMessages}
              />
            ) : (
              <div className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-8 text-center space-y-4">
                <div className="mx-auto w-11 h-11 rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
                  <Code2 className="h-5 w-5" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h2 className="text-base font-semibold text-white">
                    OTP delivery is API-only for user accounts
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Fetch assigned numbers via <code className="font-mono text-slate-200">GET /api/v1/numbers</code> and
                    retrieve OTP codes directly via <code className="font-mono text-slate-200">GET /api/v1/otp?number=...&amp;wait=20</code> using your personal API key.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("api")}
                  className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>Open API Access</span>
                </button>
              </div>
            )
          )}

          {activeTab === "numbers" && (
            <NumbersTab
              onViewMessages={handleViewNumberMessages}
              apiOnlyOtpMode={!canViewDashboardOtps}
              onOpenApiDocs={() => setActiveTab("api")}
            />
          )}

          {activeTab === "reports" && user.role === "admin" && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-400">Loading reports...</div>}>
              <ReportsTab />
            </Suspense>
          )}

          {activeTab === "billing" && user.role === "admin" && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-400">Loading billing...</div>}>
              <BillingTab onUserUpdated={setUser} />
            </Suspense>
          )}

          {activeTab === "reseller" && (user.isReseller || user.role === "admin") && (
            <ResellerTab />
          )}

          {activeTab === "alerts" && (
            <AlertsTab user={user} onUserUpdated={setUser} />
          )}

          {activeTab === "support" && <SupportTab />}

          {activeTab === "api" && (
            <ApiDocsTab
              user={user}
              freshApiKey={freshApiKey}
              onKeyRotated={(plainKey, updatedUser) => {
                setFreshApiKey(plainKey);
                setUser(updatedUser);
              }}
            />
          )}

          {activeTab === "admin" && user.role === "admin" && (
            <Suspense fallback={<div className="py-12 text-center text-xs text-slate-400">Loading admin console...</div>}>
              <AdminTab
                currentUserId={user.id}
                initialSubTab={adminSubTab}
                onSyncComplete={loadOverview}
              />
            </Suspense>
          )}
        </main>
      </div>
    </div>
  );
}
