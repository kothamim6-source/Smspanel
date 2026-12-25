export type UserRole = "admin" | "user";
export type AllocationMode = "all" | "restricted";

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  banned: boolean;
  rateLimitPerMin: number;
  notes: string;
  apiKeyPrefix: string;
  createdAt: string;
  lastActiveAt: string | null;
  lifetimeRequests: number;
  lifetimeOtps: number;
  last24hRequests: number;
  last24hOtps: number;
  // Billing
  balanceUsd: number;
  totalDepositedUsd: number;
  totalSpentUsd: number;
  customOtpCostUsd: number | null;
  effectiveOtpCostUsd: number;
  // Number / Country-range allocation
  allocationMode: AllocationMode;
  allowedRanges: string[];
  allowedNumbers: string[];
  // Reseller & 2FA
  isReseller: boolean;
  parentResellerId: string | null;
  twoFactorEnabled: boolean;
  // OTP efficiency stats
  performance?: UserPerformanceStats;
}

export type PerformanceTier =
  | "none"
  | "danger"
  | "very_low"
  | "low"
  | "medium"
  | "good"
  | "excellent";

export interface UserPerformanceStats {
  assignedNumbersCount: number;
  numbersWithOtpCount: number;
  wastedNumbersCount: number;
  totalOtpsReceived: number;
  conversionPct: number;
  tier: PerformanceTier;
  label: string;
  hint: string;
}

export interface NumberRecord {
  number: string;
  range_name: string;
  a2p_rate: number;
  currency: string;
  assigned_at: string;
  otp_count?: number;
  last_otp_at?: string | null;
  tag?: string;
  note?: string;
  flagged?: boolean;
  flagReason?: string;
  flaggedAt?: string | null;
  reclaimAt?: string | null;
  reclaimRemainingMs?: number | null;
  reclaimProtected?: boolean;
}

export interface NumberFlagReport {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  number: string;
  rangeName: string;
  reason: string;
  note: string;
  status: "pending" | "dismissed" | "removed";
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  replacedWith?: string | null;
}

export interface HotRangeItem {
  rangeName: string;
  numberCount: number;
  unassignedCount: number;
  messages1h: number;
  messages24h: number;
  otps24h: number;
  numbersWithOtpCount: number;
  successRatePct: number;
  successTier: "none" | "very_low" | "low" | "medium" | "good" | "high";
  successLabel: string;
  serviceFiltered?: string | null;
  serviceOtps24h?: number;
  serviceMessages24h?: number;
  topSources: string[];
  lastMessageAt: string | null;
}

export interface NumberRequest {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  rangeName: string;
  requestedCount: number;
  approvedCount: number;
  assignedNumbers: string[];
  serviceNote: string;
  status: "pending" | "approved" | "rejected";
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  totalInRange?: number;
  availableCount?: number;
}

export interface MessageRecord {
  id: string;
  source: string;
  number: string;
  message: string;
  otpCode: string | null;
  rate: number;
  currency: string;
  status: string;
  type: string;
  range_name: string;
  received_at: string;
  via: "poll" | "webhook";
  expiresAt?: string | null;
}

export interface ActivityEvent {
  id: string;
  type: "otp" | "api_request" | "webhook" | "system";
  title: string;
  detail: string;
  source?: string;
  number?: string;
  statusCode?: number;
  timestamp: string;
}

export interface LiveFeedItem {
  id: string;
  rangeName: string;
  numberMasked: string;
  source: string;
  messageMasked: string;
  timestamp: string;
}

export interface TrafficBucket {
  label: string;
  messages: number;
  requests: number;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "update";
  pinned: boolean;
  createdBy: string;
  createdAt: string;
}

export interface OverviewResponse {
  connected: boolean;
  apiSource: "env" | "runtime" | "none";
  lastSyncAt: string | null;
  rateLimitCooldownUntil: string | null;
  summary: {
    totalMessages: number;
    messages24h: number;
    totalNumbers: number;
    totalRequests: number;
    requests24h: number;
    activeUsers: number;
    earningsUsd: number;
  };
  traffic: TrafficBucket[];
  topSources: { source: string; count: number }[];
  topNumbers: { number: string; range_name: string; count: number }[];
  recentActivity: ActivityEvent[];
  liveFeed?: LiveFeedItem[];
  hotRanges?: HotRangeItem[];
  performance?: UserPerformanceStats;
  pendingNumberRequestsCount?: number;
  announcements?: AnnouncementItem[];
  access?: {
    allowUserDashboardOtpView: boolean;
  };
  billing?: {
    balanceUsd: number;
    defaultOtpCostUsd: number;
    effectiveOtpCostUsd: number;
    chargeOnApiMessageRead: boolean;
    minimumBalanceEnabled: boolean;
    allowUserDashboardOtpView?: boolean;
  };
  allocation?: {
    mode: AllocationMode;
    allowedRanges: string[];
    allowedNumbers: string[];
  };
  retention?: {
    autoCleanupEnabled: boolean;
    otpExpiryMinutes: number;
  };
}

export interface AdminIvasmsConfig {
  baseUrl: string;
  apiKeyConfigured: boolean;
  apiKeySource: "env" | "runtime" | "none";
  apiKeyMasked: string;
  webhookSecretConfigured: boolean;
  webhookSecretSource: "env" | "runtime" | "none";
  webhookSecretMasked?: string;
  webhookUrl: string;
  pollingEnabled: boolean;
  pollingIntervalSec: number;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastError: string | null;
  cooldownUntil: string | null;
}

export interface WebhookLogEntry {
  id: string;
  event: string;
  deliveryId: string;
  signatureValid: boolean;
  statusCode: number;
  summary: string;
  receivedAt: string;
}

export interface SetupStatus {
  adminClaimRequired: boolean;
  envAdminConfigured: boolean;
  ivasmsConfigured?: boolean;
}

export interface BillingSettings {
  defaultOtpCostUsd: number;
  chargeOnApiMessageRead: boolean;
  minimumBalanceEnabled: boolean;
  allowUserDashboardOtpView?: boolean;
  paymentInstructions: string;
}

export interface BillingTransaction {
  id: string;
  userId: string;
  username: string;
  type: "credit" | "debit" | "adjustment" | "refund";
  amountUsd: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  createdBy: string;
  createdAt: string;
}

export interface DepositRequest {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  amountUsd: number;
  method: string;
  reference: string;
  userNote: string;
  status: "pending" | "approved" | "rejected";
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ApiLogEntry {
  id: string;
  userId: string;
  username: string;
  method: string;
  path: string;
  query: string;
  statusCode: number;
  otpsReturned: number;
  costUsd: number;
  durationMs: number;
  ip: string;
  userAgent: string;
  errorCode: string | null;
  timestamp: string;
}

export interface RetentionSettings {
  autoCleanupEnabled: boolean;
  otpExpiryMinutes: number;
  apiLogExpiryHours: number;
  lastCleanupAt: string | null;
  lastPurgedMessages: number;
  lastPurgedLogs: number;
  autoReclaimEnabled: boolean;
  autoReclaimHours: number;
  lastReclaimAt: string | null;
  lastReclaimedCount: number;
  totalReclaimedCount: number;
}

export interface RetentionOverview {
  settings: RetentionSettings;
  stats: {
    totalMessages: number;
    expiringMessagesCount: number;
    totalApiLogs: number;
    expiringLogsCount: number;
    reclaimDueCount: number;
  };
}

export interface IvasmsStatisticsSnapshot {
  syncedAt: string | null;
  period: {
    startDate: string;
    endDate: string;
    groupBy: string;
  };
  summary: {
    totalMessages: number;
    a2pMessages: number;
    p2pMessages: number;
    earningsUsd: number;
  };
  breakdown: {
    period: string;
    messages: number;
    a2pMessages: number;
    p2pMessages: number;
    earningsUsd: number;
  }[];
  topNumbers: {
    number: string;
    range_name: string;
    messages: number;
    earningsUsd: number;
  }[];
}

export interface RangePricingRule {
  rangeName: string;
  sellPricePerOtpUsd: number;
  updatedAt: string;
}

export interface RangeProfitRow {
  rangeName: string;
  numberCount: number;
  messageCount: number;
  otpCount: number;
  avgUpstreamRate: number;
  sellPricePerOtpUsd: number;
  upstreamValueUsd: number;
  projectedSellUsd: number;
  projectedProfitUsd: number;
}

export interface UserWebhookLogEntry {
  id: string;
  event: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
  timestamp: string;
}

export interface UserAlertSettings {
  telegramEnabled: boolean;
  telegramChatId: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecretConfigured: boolean;
  webhookSecretMasked?: string;
  webhookLogs?: UserWebhookLogEntry[];
  sourcesFilter: string[];
  lastTriggeredAt: string | null;
  lastStatus: string;
}

export interface RangeAlertSettings {
  enabled: boolean;
  downtimeMinutes: number;
  badReportThreshold: number;
  telegramAlertEnabled: boolean;
  telegramChatId: string;
  lastCheckedAt: string | null;
}

export interface RangeHealthAlert {
  id: string;
  key: string;
  kind: "downtime" | "quality";
  severity: "warning" | "critical";
  rangeName: string;
  title: string;
  detail: string;
  silentMinutes?: number;
  pendingBadCount?: number;
  lastMessageAt: string | null;
  detectedAt: string;
}

export interface TicketReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  message: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  subject: string;
  priority: "low" | "normal" | "high";
  status: "open" | "answered" | "closed";
  createdAt: string;
  updatedAt: string;
  replies: TicketReply[];
}

export interface ReportsResponse {
  ivasmsStatistics: IvasmsStatisticsSnapshot | null;
  localBreakdown: {
    totalMessages: number;
    a2pMessages: number;
    p2pMessages: number;
    deliveredCount: number;
    sources: { source: string; count: number }[];
    daily: { date: string; total: number; a2p: number; p2p: number; earningsUsd: number }[];
  };
  rangeProfit: RangeProfitRow[];
  pricingRules: RangePricingRule[];
  isAdmin: boolean;
  defaultOtpCostUsd: number;
}
