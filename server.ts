import dotenv from "dotenv";
import crypto from "crypto";
import dns from "dns/promises";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import express, { type Request, type Response, type NextFunction } from "express";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type UserRole = "admin" | "user";
type AllocationMode = "all" | "restricted";

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  passwordSalt: string;
  passwordHash: string;
  banned: boolean;
  rateLimitPerMin: number;
  notes: string;
  apiKeyHash: string;
  apiKeyPrefix: string;
  createdAt: string;
  lastActiveAt: string | null;
  lifetimeRequests: number;
  lifetimeOtps: number;
  // Billing
  balanceUsd: number;
  totalDepositedUsd: number;
  totalSpentUsd: number;
  customOtpCostUsd: number | null;
  billedMessageIds: string[];
  // Allocation
  allocationMode: AllocationMode;
  allowedRanges: string[];
  allowedNumbers: string[];
  assignedNumberAt?: Record<string, string>;
  numberMeta?: Record<string, UserNumberMeta>;
  // Reseller
  isReseller: boolean;
  parentResellerId: string | null;
  // Two-Factor Auth (TOTP)
  twoFactorEnabled: boolean;
  twoFactorSecret: string | null;
  twoFactorPendingSecret: string | null;
  // Per-user OTP alerts
  alertSettings: StoredAlertSettings;
}

interface UserNumberMeta {
  tag?: string;
  note?: string;
  flagged?: boolean;
  flagReason?: string;
  flaggedAt?: string | null;
  updatedAt: string;
}

interface NumberFlagReport {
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

interface UserWebhookLogEntry {
  id: string;
  event: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
  timestamp: string;
}

interface RangeAlertSettings {
  enabled: boolean;
  downtimeMinutes: number;
  badReportThreshold: number;
  telegramAlertEnabled: boolean;
  telegramChatId: string;
  lastCheckedAt: string | null;
  lastAlertedKeys: Record<string, string>;
}

interface RangeHealthAlert {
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

interface StoredAlertSettings {
  telegramEnabled: boolean;
  telegramChatId: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecret: string;
  webhookLogs?: UserWebhookLogEntry[];
  sourcesFilter: string[];
  lastTriggeredAt: string | null;
  lastStatus: string;
}

interface NumberRecord {
  number: string;
  range_name: string;
  a2p_rate: number;
  currency: string;
  assigned_at: string;
}

interface MessageRecord {
  id: string;
  fingerprint: string;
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
}

interface RequestLogEntry {
  userId: string;
  endpoint: string;
  statusCode: number;
  otpCount: number;
  timestamp: number;
}

interface ApiLogEntry {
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

interface BillingSettings {
  defaultOtpCostUsd: number;
  chargeOnApiMessageRead: boolean;
  minimumBalanceEnabled: boolean;
  allowUserDashboardOtpView: boolean;
  paymentInstructions: string;
}

interface BillingTransaction {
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

interface DepositRequest {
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

interface RetentionSettings {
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

interface ActivityEvent {
  id: string;
  type: "otp" | "api_request" | "webhook" | "system";
  title: string;
  detail: string;
  source?: string;
  number?: string;
  statusCode?: number;
  timestamp: string;
}

interface WebhookLogEntry {
  id: string;
  event: string;
  deliveryId: string;
  signatureValid: boolean;
  statusCode: number;
  summary: string;
  receivedAt: string;
}

interface IvasmsSettings {
  baseUrl: string;
  pollingEnabled: boolean;
  pollingIntervalSec: number;
  lastSyncAt: string | null;
  lastSyncStatus: string;
  lastError: string | null;
  cooldownUntil: number;
  savedApiKey?: string;
  savedWebhookSecret?: string;
}

interface IvasmsStatisticsSnapshot {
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

interface RangePricingRule {
  rangeName: string;
  sellPricePerOtpUsd: number;
  updatedAt: string;
}

interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  severity: "info" | "warning" | "update";
  pinned: boolean;
  createdBy: string;
  createdAt: string;
}

interface TicketReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  message: string;
  createdAt: string;
}

interface SupportTicket {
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

interface NumberRequest {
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
}

interface HotRangeItem {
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

interface LiveFeedItem {
  id: string;
  rangeName: string;
  numberMasked: string;
  source: string;
  messageMasked: string;
  timestamp: string;
}

const MAX_LIVE_FEED = 120;

interface StoreData {
  users: StoredUser[];
  numbers: NumberRecord[];
  messages: MessageRecord[];
  liveFeed: LiveFeedItem[];
  requestLogs: RequestLogEntry[];
  apiLogs: ApiLogEntry[];
  billingSettings: BillingSettings;
  billingTransactions: BillingTransaction[];
  depositRequests: DepositRequest[];
  numberRequests: NumberRequest[];
  numberReports: NumberFlagReport[];
  retentionSettings: RetentionSettings;
  rangeAlertSettings: RangeAlertSettings;
  activity: ActivityEvent[];
  webhookLogs: WebhookLogEntry[];
  dailyEarningsUsd: number;
  ivasmsSettings: IvasmsSettings;
  ivasmsStatistics: IvasmsStatisticsSnapshot | null;
  rangePricing: RangePricingRule[];
  announcements: AnnouncementItem[];
  tickets: SupportTicket[];
  savedTelegramBotToken?: string;
  sessionSecret?: string;
}

interface AuthSession {
  userId: string;
  role: UserRole;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: StoredUser;
      rawBody?: Buffer;
    }
  }
}

// ---------------------------------------------------------------------------
// Security & Config Constants
// ---------------------------------------------------------------------------

const APP_ROOT = (() => {
  if (typeof import.meta.dirname === "string" && import.meta.dirname.length > 0) {
    return import.meta.dirname;
  }
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

try {
  dotenv.config({ path: path.resolve(APP_ROOT, ".env"), override: false });
} catch {
  // Missing or unreadable .env is non-fatal; environment variables or safe defaults are used.
}

const rawPort = (process.env.PORT ?? "").trim();
const isNamedSocket =
  rawPort.length > 0 &&
  (rawPort.toLowerCase() === "passenger" ||
    rawPort.includes("/") ||
    rawPort.includes("\\"));
const parsedPort = /^\d+$/.test(rawPort) ? Number.parseInt(rawPort, 10) : NaN;
const HAS_EXPLICIT_PORT = isNamedSocket || (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535);
const PORT: number | string = isNamedSocket
  ? rawPort
  : Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3000;
if (rawPort && !HAS_EXPLICIT_PORT) {
  console.warn(`[config] Invalid PORT "${rawPort}", falling back to port 3000.`);
}

const envSessionSecret = (process.env.SESSION_SECRET || "").trim();
let SESSION_SECRET = envSessionSecret || crypto.randomBytes(32).toString("hex");

const DATA_DIR = path.resolve(APP_ROOT, "data");
const STORE_PATH = path.resolve(DATA_DIR, "store.json");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 5000;
const MAX_ACTIVITY = 150;
const MAX_WEBHOOK_LOGS = 120;
const MAX_REQUEST_LOGS = 20000;
const MAX_API_LOGS = 2500;
const MAX_BILLING_TXS = 3000;
const MAX_DEPOSIT_REQUESTS = 1000;
const MAX_BILLED_MSG_IDS = 2000;
const DEFAULT_IVASMS_BASE_URL = "https://www.ivasms.com/api/v1";

// Server-side credential overrides (persisted in data/store.json with 0600 perms, never sent unmasked to browsers or backups)
let runtimeIvasmsApiKey: string | null = null;
let runtimeWebhookSecret: string | null = null;
let runtimeTelegramBotToken: string | null = null;

// Short-lived SSE tickets (single-use, 30s TTL)
const sseTickets = new Map<string, { userId: string; role: UserRole; exp: number }>();

// Per-user API rate limiting windows
const apiRateWindows = new Map<string, number[]>();

// Login throttle per IP
const loginAttempts = new Map<string, number[]>();

// Connected SSE clients
interface SseClient {
  id: string;
  res: Response;
  userId: string;
  role: UserRole;
}
const sseClients = new Map<string, SseClient>();

// ---------------------------------------------------------------------------
// Helpers: Crypto, Validation & URL Safety
// ---------------------------------------------------------------------------

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, actualSalt, 64).toString("hex");
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function generateUserApiKey(): { plainKey: string; hash: string; prefix: string } {
  const raw = crypto.randomBytes(24).toString("base64url");
  const plainKey = `pk_live_${raw}`;
  const prefix = `${plainKey.slice(0, 12)}...${plainKey.slice(-4)}`;
  return { plainKey, hash: sha256Hex(plainKey), prefix };
}

function maskSecret(secret: string): string {
  if (!secret) return "";
  if (secret.length <= 10) return "••••••";
  return `${secret.slice(0, 7)}••••${secret.slice(-4)}`;
}

function signSessionToken(payload: AuthSession): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): AuthSession | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as AuthSession;
    if (!parsed || typeof parsed.userId !== "string" || typeof parsed.exp !== "number") return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function validateIvasmsBaseUrl(rawUrl: string): string | null {
  try {
    const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
    const u = new URL(trimmed);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    // Allowlist IVASMS domains strictly (prevents SSRF)
    if (host !== "www.ivasms.com" && host !== "ivasms.com") return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

function extractOtpCode(text: string): string | null {
  if (!text) return null;
  const patterns = [
    /(?:G|FB|WA|IG)-(\d{4,8})\b/i,
    /(?:code|otp|pin|verification|verify|passcode|password)\D{0,16}(\d{4,8})\b/i,
    /\b(\d{4,8})\b/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

function computeMessageFingerprint(m: {
  received_at?: string;
  number?: string;
  source?: string;
  message?: string;
}): string {
  return sha256Hex(`${m.received_at ?? ""}|${m.number ?? ""}|${m.source ?? ""}|${m.message ?? ""}`);
}

function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function getEffectiveIvasmsApiKey(): { key: string; source: "env" | "runtime" | "none" } {
  const envKey = (process.env.IVASMS_API_KEY || "").trim();
  if (envKey) return { key: envKey, source: "env" };
  if (runtimeIvasmsApiKey) return { key: runtimeIvasmsApiKey, source: "runtime" };
  return { key: "", source: "none" };
}

function getEffectiveWebhookSecret(): { secret: string; source: "env" | "runtime" | "none" } {
  const envSec = (process.env.IVAS_WEBHOOK_SECRET || "").trim();
  if (envSec) return { secret: envSec, source: "env" };
  if (runtimeWebhookSecret) return { secret: runtimeWebhookSecret, source: "runtime" };
  return { secret: "", source: "none" };
}

function isEnvAdminConfigured(): boolean {
  return Boolean((process.env.ADMIN_USERNAME || "").trim() && (process.env.ADMIN_PASSWORD || "").trim());
}

// ---------------------------------------------------------------------------
// Persistent Store (Atomic Disk Writes inside ./data)
// ---------------------------------------------------------------------------

function defaultStore(): StoreData {
  const defaultBase =
    validateIvasmsBaseUrl(process.env.IVASMS_API_BASE_URL || DEFAULT_IVASMS_BASE_URL) ||
    DEFAULT_IVASMS_BASE_URL;
  return {
    users: [],
    numbers: [],
    messages: [],
    requestLogs: [],
    apiLogs: [],
    billingSettings: {
      defaultOtpCostUsd: 0,
      chargeOnApiMessageRead: false,
      minimumBalanceEnabled: false,
      allowUserDashboardOtpView: true,
      paymentInstructions: "Submit your deposit amount and transaction reference. Your balance will be credited once verified.",
    },
    billingTransactions: [],
    depositRequests: [],
    numberRequests: [],
    numberReports: [],
    retentionSettings: {
      autoCleanupEnabled: false,
      otpExpiryMinutes: 1440,
      apiLogExpiryHours: 168,
      lastCleanupAt: null,
      lastPurgedMessages: 0,
      lastPurgedLogs: 0,
      autoReclaimEnabled: false,
      autoReclaimHours: 24,
      lastReclaimAt: null,
      lastReclaimedCount: 0,
      totalReclaimedCount: 0,
    },
    rangeAlertSettings: {
      enabled: true,
      downtimeMinutes: 60,
      badReportThreshold: 2,
      telegramAlertEnabled: false,
      telegramChatId: "",
      lastCheckedAt: null,
      lastAlertedKeys: {},
    },
    activity: [],
    liveFeed: [],
    webhookLogs: [],
    dailyEarningsUsd: 0,
    ivasmsSettings: {
      baseUrl: defaultBase,
      pollingEnabled: true,
      pollingIntervalSec: 20,
      lastSyncAt: null,
      lastSyncStatus: "idle",
      lastError: null,
      cooldownUntil: 0,
    },
    ivasmsStatistics: null,
    rangePricing: [],
    announcements: [],
    tickets: [],
  };
}

function defaultAlertSettings(): StoredAlertSettings {
  return {
    telegramEnabled: false,
    telegramChatId: "",
    webhookEnabled: false,
    webhookUrl: "",
    webhookSecret: "",
    webhookLogs: [],
    sourcesFilter: [],
    lastTriggeredAt: null,
    lastStatus: "idle",
  };
}

function normalizeUserRecord(raw: StoredUser): StoredUser {
  const rawAlert = (raw.alertSettings || {}) as Partial<StoredAlertSettings>;
  return {
    ...raw,
    balanceUsd: Number.isFinite(Number(raw.balanceUsd)) ? roundMoney(Number(raw.balanceUsd)) : 0,
    totalDepositedUsd: Number.isFinite(Number(raw.totalDepositedUsd)) ? roundMoney(Number(raw.totalDepositedUsd)) : 0,
    totalSpentUsd: Number.isFinite(Number(raw.totalSpentUsd)) ? roundMoney(Number(raw.totalSpentUsd)) : 0,
    customOtpCostUsd:
      raw.customOtpCostUsd !== null && raw.customOtpCostUsd !== undefined && Number.isFinite(Number(raw.customOtpCostUsd))
        ? Math.max(0, roundMoney(Number(raw.customOtpCostUsd)))
        : null,
    billedMessageIds: Array.isArray(raw.billedMessageIds) ? raw.billedMessageIds.slice(-MAX_BILLED_MSG_IDS) : [],
    allocationMode: raw.allocationMode === "restricted" ? "restricted" : "all",
    allowedRanges: Array.isArray(raw.allowedRanges)
      ? raw.allowedRanges.map((s) => String(s || "").trim()).filter(Boolean)
      : [],
    allowedNumbers: Array.isArray(raw.allowedNumbers)
      ? raw.allowedNumbers.map((s) => String(s || "").trim()).filter(Boolean)
      : [],
    assignedNumberAt:
      raw.assignedNumberAt && typeof raw.assignedNumberAt === "object" && !Array.isArray(raw.assignedNumberAt)
        ? Object.fromEntries(
            Object.entries(raw.assignedNumberAt as Record<string, unknown>)
              .filter(([k, v]) => k && typeof v === "string" && !Number.isNaN(Date.parse(v)))
              .map(([k, v]) => [normalizeDigits(k) || k, String(v)])
          )
        : {},
    numberMeta:
      raw.numberMeta && typeof raw.numberMeta === "object" && !Array.isArray(raw.numberMeta)
        ? Object.fromEntries(
            Object.entries(raw.numberMeta as Record<string, unknown>)
              .filter(([k, v]) => k && v && typeof v === "object")
              .map(([k, v]) => {
                const rec = v as Record<string, unknown>;
                const digits = normalizeDigits(k) || k;
                return [
                  digits,
                  {
                    tag: typeof rec.tag === "string" ? rec.tag.trim().slice(0, 40) : "",
                    note: typeof rec.note === "string" ? rec.note.trim().slice(0, 240) : "",
                    flagged: Boolean(rec.flagged),
                    flagReason: typeof rec.flagReason === "string" ? rec.flagReason.trim().slice(0, 120) : "",
                    flaggedAt: typeof rec.flaggedAt === "string" ? rec.flaggedAt : null,
                    updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
                  },
                ];
              })
          )
        : {},
    isReseller: Boolean(raw.isReseller),
    parentResellerId: typeof raw.parentResellerId === "string" && raw.parentResellerId ? raw.parentResellerId : null,
    twoFactorEnabled: Boolean(raw.twoFactorEnabled && raw.twoFactorSecret),
    twoFactorSecret: typeof raw.twoFactorSecret === "string" && raw.twoFactorSecret ? raw.twoFactorSecret : null,
    twoFactorPendingSecret:
      typeof raw.twoFactorPendingSecret === "string" && raw.twoFactorPendingSecret
        ? raw.twoFactorPendingSecret
        : null,
    alertSettings: {
      telegramEnabled: Boolean(rawAlert.telegramEnabled),
      telegramChatId: String(rawAlert.telegramChatId || "").trim().slice(0, 64),
      webhookEnabled: Boolean(rawAlert.webhookEnabled),
      webhookUrl: String(rawAlert.webhookUrl || "").trim().slice(0, 300),
      webhookSecret: String(rawAlert.webhookSecret || "").slice(0, 128),
      webhookLogs: Array.isArray(rawAlert.webhookLogs)
        ? rawAlert.webhookLogs.slice(0, 15).map((entry) => ({
            id: String(entry.id || `whlog_${crypto.randomUUID().slice(0, 8)}`),
            event: String(entry.event || "otp.received").slice(0, 40),
            ok: Boolean(entry.ok),
            statusCode: typeof entry.statusCode === "number" ? entry.statusCode : null,
            latencyMs: typeof entry.latencyMs === "number" ? Math.max(0, Math.round(entry.latencyMs)) : 0,
            error: typeof entry.error === "string" && entry.error ? entry.error.slice(0, 160) : null,
            timestamp: typeof entry.timestamp === "string" ? entry.timestamp : new Date().toISOString(),
          }))
        : [],
      sourcesFilter: Array.isArray(rawAlert.sourcesFilter)
        ? rawAlert.sourcesFilter.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 30)
        : [],
      lastTriggeredAt: typeof rawAlert.lastTriggeredAt === "string" ? rawAlert.lastTriggeredAt : null,
      lastStatus: String(rawAlert.lastStatus || "idle").slice(0, 120),
    },
  };
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

function loadStore(): StoreData {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (err) {
    console.error(`[storage] Could not create data directory (${DATA_DIR}):`, err);
    return defaultStore();
  }
  const resolved = path.resolve(STORE_PATH);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    console.error("[storage] Invalid store path detected, using in-memory defaults.");
    return defaultStore();
  }
  if (!fs.existsSync(resolved)) {
    return defaultStore();
  }
  try {
    const raw = fs.readFileSync(resolved, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    const base = defaultStore();
    return {
      users: Array.isArray(parsed.users) ? parsed.users.map(normalizeUserRecord) : [],
      numbers: Array.isArray(parsed.numbers) ? parsed.numbers : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      requestLogs: Array.isArray(parsed.requestLogs) ? parsed.requestLogs : [],
      apiLogs: Array.isArray(parsed.apiLogs) ? parsed.apiLogs : [],
      billingSettings: {
        ...base.billingSettings,
        ...(parsed.billingSettings || {}),
      },
      billingTransactions: Array.isArray(parsed.billingTransactions) ? parsed.billingTransactions : [],
      depositRequests: Array.isArray(parsed.depositRequests) ? parsed.depositRequests : [],
      numberRequests: Array.isArray(parsed.numberRequests) ? parsed.numberRequests : [],
      numberReports: Array.isArray(parsed.numberReports) ? parsed.numberReports : [],
      retentionSettings: {
        ...base.retentionSettings,
        ...(parsed.retentionSettings || {}),
      },
      rangeAlertSettings: {
        ...base.rangeAlertSettings,
        ...(parsed.rangeAlertSettings || {}),
        lastAlertedKeys:
          parsed.rangeAlertSettings?.lastAlertedKeys &&
          typeof parsed.rangeAlertSettings.lastAlertedKeys === "object" &&
          !Array.isArray(parsed.rangeAlertSettings.lastAlertedKeys)
            ? parsed.rangeAlertSettings.lastAlertedKeys
            : {},
      },
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      webhookLogs: Array.isArray(parsed.webhookLogs) ? parsed.webhookLogs : [],
      dailyEarningsUsd: typeof parsed.dailyEarningsUsd === "number" ? parsed.dailyEarningsUsd : 0,
      ivasmsSettings: {
        ...base.ivasmsSettings,
        ...(parsed.ivasmsSettings || {}),
      },
      ivasmsStatistics: parsed.ivasmsStatistics || null,
      rangePricing: Array.isArray(parsed.rangePricing) ? parsed.rangePricing : [],
      announcements: Array.isArray(parsed.announcements) ? parsed.announcements : [],
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
      liveFeed: Array.isArray(parsed.liveFeed) ? parsed.liveFeed.slice(0, MAX_LIVE_FEED) : [],
      savedTelegramBotToken:
        typeof parsed.savedTelegramBotToken === "string" && parsed.savedTelegramBotToken.trim()
          ? parsed.savedTelegramBotToken.trim()
          : undefined,
      sessionSecret:
        typeof parsed.sessionSecret === "string" && parsed.sessionSecret.length >= 32
          ? parsed.sessionSecret
          : undefined,
    };
  } catch {
    return defaultStore();
  }
}

let store: StoreData = loadStore();
let saveScheduled = false;

// Hydrate persisted server credentials & session secret so restarts never wipe admin keys or log users out
if (store.ivasmsSettings.savedApiKey) {
  runtimeIvasmsApiKey = store.ivasmsSettings.savedApiKey;
}
if (store.ivasmsSettings.savedWebhookSecret) {
  runtimeWebhookSecret = store.ivasmsSettings.savedWebhookSecret;
}
if (store.savedTelegramBotToken) {
  runtimeTelegramBotToken = store.savedTelegramBotToken;
}
if (!envSessionSecret) {
  if (store.sessionSecret && store.sessionSecret.length >= 32) {
    SESSION_SECRET = store.sessionSecret;
  } else {
    store.sessionSecret = SESSION_SECRET;
  }
}

function persistStoreImmediate(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (err) {
    console.error(`[storage] Could not ensure data directory (${DATA_DIR}):`, err);
    return;
  }
  const resolved = path.resolve(STORE_PATH);
  const tmpPath = path.resolve(DATA_DIR, `store.${process.pid}.${Date.now()}.tmp`);
  if (!resolved.startsWith(DATA_DIR + path.sep) || !tmpPath.startsWith(DATA_DIR + path.sep)) {
    return;
  }
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    console.error("[storage] Failed to persist store.json:", err);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
}

if (!envSessionSecret && !fs.existsSync(STORE_PATH)) {
  persistStoreImmediate();
}

function schedulePersist(): void {
  if (saveScheduled) return;
  saveScheduled = true;
  setTimeout(() => {
    saveScheduled = false;
    persistStoreImmediate();
  }, 400);
}

// Seed/sync admin account strictly from env vars when configured
function syncEnvAdmin(): void {
  const envUser = (process.env.ADMIN_USERNAME || "").trim();
  const envPass = (process.env.ADMIN_PASSWORD || "").trim();
  if (!envUser || !envPass) return;

  const existing = store.users.find(
    (u) => u.username.toLowerCase() === envUser.toLowerCase()
  );
  const { salt, hash } = hashPassword(envPass);
  if (existing) {
    existing.role = "admin";
    existing.banned = false;
    existing.passwordSalt = salt;
    existing.passwordHash = hash;
  } else {
    const key = generateUserApiKey();
    store.users.unshift({
      id: `usr_${crypto.randomUUID().slice(0, 8)}`,
      username: envUser,
      displayName: "Administrator",
      email: "",
      role: "admin",
      passwordSalt: salt,
      passwordHash: hash,
      banned: false,
      rateLimitPerMin: 120,
      notes: "Configured via environment variables",
      apiKeyHash: key.hash,
      apiKeyPrefix: key.prefix,
      createdAt: new Date().toISOString(),
      lastActiveAt: null,
      lifetimeRequests: 0,
      lifetimeOtps: 0,
      balanceUsd: 0,
      totalDepositedUsd: 0,
      totalSpentUsd: 0,
      customOtpCostUsd: null,
      billedMessageIds: [],
      allocationMode: "all",
      allowedRanges: [],
      allowedNumbers: [],
      isReseller: false,
      parentResellerId: null,
      twoFactorEnabled: false,
      twoFactorSecret: null,
      twoFactorPendingSecret: null,
      alertSettings: defaultAlertSettings(),
    });
  }
  persistStoreImmediate();
}

syncEnvAdmin();

// ---------------------------------------------------------------------------
// SSE Real-Time Broadcaster
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Allocation, Billing, API Logging & Auto-Expiry Helpers
// ---------------------------------------------------------------------------

function normalizeDigits(val: string): string {
  return String(val || "").replace(/\D/g, "");
}

function matchesNumberFilter(recordNumber: string, filterValue: string): boolean {
  const cleanRecord = String(recordNumber || "").trim();
  const cleanFilter = String(filterValue || "").trim();
  if (!cleanFilter) return true;
  if (cleanRecord === cleanFilter) return true;
  const recordDigits = normalizeDigits(cleanRecord);
  const filterDigits = normalizeDigits(cleanFilter);
  return filterDigits.length >= 3 && recordDigits === filterDigits;
}

function canUserViewDashboardOtps(user: StoredUser): boolean {
  return user.role === "admin" || Boolean(store.billingSettings.allowUserDashboardOtpView);
}

function redactActivityForUser(event: ActivityEvent, user: StoredUser | undefined): ActivityEvent {
  if (!user || canUserViewDashboardOtps(user)) return event;
  if (event.type !== "otp") return event;
  return {
    ...event,
    detail: event.number
      ? `SMS received on ${event.number} (fetch OTP via API)`
      : "New SMS received (fetch OTP via API)",
  };
}

function disconnectUserSseAndCleanup(userId: string): void {
  apiRateWindows.delete(userId);
  for (const [ticket, info] of sseTickets.entries()) {
    if (info.userId === userId) sseTickets.delete(ticket);
  }
  for (const [clientId, client] of sseClients.entries()) {
    if (client.userId === userId) {
      sseClients.delete(clientId);
      try {
        client.res.end();
      } catch {
        // ignore closed stream
      }
    }
  }
}

function canUserAccessNumber(user: StoredUser, number: string, rangeName = ""): boolean {
  if (user.role === "admin" || user.allocationMode !== "restricted") return true;
  const numClean = String(number || "").trim();
  const numDigits = normalizeDigits(numClean);
  const rangeLower = String(rangeName || "").trim().toLowerCase();

  if (
    user.allowedNumbers.some((allowed) => {
      const aClean = allowed.trim();
      if (!aClean) return false;
      if (aClean === numClean) return true;
      const aDigits = normalizeDigits(aClean);
      return aDigits.length >= 6 && aDigits === numDigits;
    })
  ) {
    return true;
  }

  if (rangeLower) {
    if (
      user.allowedRanges.some((allowed) => {
        const aLower = allowed.trim().toLowerCase();
        return aLower.length > 0 && (rangeLower === aLower || rangeLower.includes(aLower));
      })
    ) {
      return true;
    }
  }
  return false;
}

function filterNumbersForUser(user: StoredUser, numbers: NumberRecord[]): NumberRecord[] {
  if (user.role === "admin" || user.allocationMode !== "restricted") return numbers;
  return numbers.filter((n) => canUserAccessNumber(user, n.number, n.range_name));
}

function filterMessagesForUser(user: StoredUser, messages: MessageRecord[]): MessageRecord[] {
  if (user.role === "admin" || user.allocationMode !== "restricted") return messages;
  return messages.filter((m) => canUserAccessNumber(user, m.number, m.range_name));
}

function findRangePricingRule(rangeName?: string): RangePricingRule | null {
  const target = String(rangeName || "").trim().toLowerCase();
  if (!target) return null;
  const exact = store.rangePricing.find((r) => r.rangeName.trim().toLowerCase() === target);
  if (exact) return exact;
  return (
    store.rangePricing.find((r) => {
      const rn = r.rangeName.trim().toLowerCase();
      return rn.length > 0 && target.includes(rn);
    }) || null
  );
}

function getEffectiveOtpCost(user: StoredUser, rangeName?: string): number {
  if (user.role === "admin") return 0;
  if (user.customOtpCostUsd !== null && user.customOtpCostUsd !== undefined) {
    return Math.max(0, roundMoney(user.customOtpCostUsd));
  }
  const rule = findRangePricingRule(rangeName);
  if (rule) {
    return Math.max(0, roundMoney(rule.sellPricePerOtpUsd));
  }
  return Math.max(0, roundMoney(store.billingSettings.defaultOtpCostUsd));
}

// ---------------------------------------------------------------------------
// Pure-Node TOTP 2FA (RFC 6238) & Temp 2FA Login Token
// ---------------------------------------------------------------------------

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

function computeTotpAtCounter(secretBase32: string, counter: number): string {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

function verifyTotpCode(secretBase32: string, code: string): boolean {
  const cleaned = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;
  const nowCounter = Math.floor(Date.now() / 30000);
  for (let delta = -1; delta <= 1; delta++) {
    const expected = computeTotpAtCounter(secretBase32, nowCounter + delta);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(cleaned))) {
      return true;
    }
  }
  return false;
}

function buildOtpAuthUri(accountLabel: string, secret: string): string {
  const issuer = "19-20 SMS Panel";
  const label = encodeURIComponent(`${issuer}:${accountLabel}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

function signTemp2faToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, purpose: "2fa", exp: Date.now() + 5 * 60 * 1000 })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyTemp2faToken(token: string): string | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      userId?: string;
      purpose?: string;
      exp?: number;
    };
    if (decoded.purpose !== "2fa" || !decoded.userId || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return decoded.userId;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Outbound Alerts: Telegram Bot & SSRF-Safe User Webhooks
// ---------------------------------------------------------------------------

function getEffectiveTelegramToken(): { token: string; source: "env" | "runtime" | "none" } {
  if (runtimeTelegramBotToken) return { token: runtimeTelegramBotToken, source: "runtime" };
  const envTok = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  if (envTok) return { token: envTok, source: "env" };
  return { token: "", source: "none" };
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:")) return true;
    if (normalized.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(normalized.slice(7));
    }
  }
  return false;
}

async function validateOutboundWebhookUrl(rawUrl: string): Promise<{ ok: boolean; url?: string; error?: string }> {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { ok: false, error: "Webhook URL is required." };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use https://." };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: "Local or internal hostnames are not allowed." };
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: "Private or reserved IP addresses are not allowed." };
    }
    return { ok: true, url: parsed.toString() };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) return { ok: false, error: "Could not resolve webhook hostname." };
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        return { ok: false, error: "Webhook hostname resolves to a restricted IP." };
      }
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: "Could not resolve webhook hostname." };
  }
}

async function sendTelegramMessage(chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const { token } = getEffectiveTelegramToken();
  if (!token) return { ok: false, error: "Telegram bot token is not configured on the server." };
  const cleanChatId = String(chatId || "").trim();
  if (!/^-?\d{4,20}$/.test(cleanChatId) && !/^@[a-zA-Z0-9_]{5,32}$/.test(cleanChatId)) {
    return { ok: false, error: "Invalid Telegram chat ID." };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: text.slice(0, 3500),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { description?: string };
      return { ok: false, error: errJson.description || `Telegram HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Telegram request failed" };
  } finally {
    clearTimeout(timeout);
  }
}

async function sendUserWebhookPayload(
  url: string,
  secret: string,
  event: string,
  data: Record<string, unknown>
): Promise<{ ok: boolean; status?: number; latencyMs: number; error?: string }> {
  const startedAt = Date.now();
  const check = await validateOutboundWebhookUrl(url);
  if (!check.ok || !check.url) {
    return { ok: false, latencyMs: Date.now() - startedAt, error: check.error || "Invalid webhook URL" };
  }
  const body = JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    data,
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "19-20-SMS-Panel-Webhook/1.0",
    "X-Panel-Event": event,
  };
  if (secret) {
    const sig = crypto.createHmac("sha256", secret).update(body).digest("hex");
    headers["X-Panel-Signature"] = `sha256=${sig}`;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(check.url, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) return { ok: false, status: res.status, latencyMs, error: `Webhook returned HTTP ${res.status}` };
    return { ok: true, status: res.status, latencyMs };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Webhook delivery failed",
    };
  } finally {
    clearTimeout(timeout);
  }
}

function recordUserWebhookLog(
  alerts: StoredAlertSettings,
  event: string,
  res: { ok: boolean; status?: number; latencyMs: number; error?: string }
): void {
  const entry: UserWebhookLogEntry = {
    id: `whlog_${crypto.randomUUID().slice(0, 10)}`,
    event,
    ok: res.ok,
    statusCode: typeof res.status === "number" ? res.status : null,
    latencyMs: res.latencyMs,
    error: res.ok ? null : (res.error || "Delivery failed").slice(0, 160),
    timestamp: new Date().toISOString(),
  };
  const existing = Array.isArray(alerts.webhookLogs) ? alerts.webhookLogs : [];
  alerts.webhookLogs = [entry, ...existing].slice(0, 15);
}

function maskSecretValue(secret: string): string {
  if (!secret) return "";
  if (secret.length <= 10) return `${secret.slice(0, 2)}••••${secret.slice(-2)}`;
  return `${secret.slice(0, 6)}••••••${secret.slice(-4)}`;
}

function toPublicAlertSettings(a: StoredAlertSettings) {
  return {
    telegramEnabled: a.telegramEnabled,
    telegramChatId: a.telegramChatId,
    webhookEnabled: a.webhookEnabled,
    webhookUrl: a.webhookUrl,
    webhookSecretConfigured: Boolean(a.webhookSecret),
    webhookSecretMasked: maskSecretValue(a.webhookSecret),
    webhookLogs: Array.isArray(a.webhookLogs) ? a.webhookLogs.slice(0, 15) : [],
    sourcesFilter: a.sourcesFilter,
    lastTriggeredAt: a.lastTriggeredAt,
    lastStatus: a.lastStatus,
  };
}

function evaluateRangeHealthAlerts(nowMs = Date.now()): RangeHealthAlert[] {
  const settings = store.rangeAlertSettings;
  if (!settings || !settings.enabled) return [];
  const downtimeMs = Math.max(10, Number(settings.downtimeMinutes) || 60) * 60_000;
  const badThreshold = Math.max(1, Number(settings.badReportThreshold) || 2);
  const cutoff24h = nowMs - 24 * 60 * 60_000;
  const nowIso = new Date(nowMs).toISOString();

  const alerts: RangeHealthAlert[] = [];

  // 1) Downtime detection for active ranges with traffic in last 24h
  const rangeLastMsg = new Map<string, { name: string; lastMs: number; count24h: number }>();
  for (const m of store.messages) {
    const cleanName = String(m.range_name || "General").trim() || "General";
    const key = cleanName.toLowerCase();
    const ts = Date.parse(m.received_at);
    if (Number.isNaN(ts) || ts < cutoff24h) continue;
    const prev = rangeLastMsg.get(key);
    if (!prev) {
      rangeLastMsg.set(key, { name: cleanName, lastMs: ts, count24h: 1 });
    } else {
      prev.count24h += 1;
      if (ts > prev.lastMs) prev.lastMs = ts;
    }
  }
  for (const [key, info] of rangeLastMsg.entries()) {
    const silentMs = nowMs - info.lastMs;
    if (silentMs >= downtimeMs) {
      const silentMinutes = Math.floor(silentMs / 60_000);
      const critical = silentMinutes >= Math.max(settings.downtimeMinutes * 3, 180);
      alerts.push({
        id: `rng_down_${key}`,
        key: `downtime:${key}`,
        kind: "downtime",
        severity: critical ? "critical" : "warning",
        rangeName: info.name,
        title: `${info.name} has gone silent`,
        detail: `No incoming SMS for ${silentMinutes}m (${info.count24h} msg in last 24h).`,
        silentMinutes,
        lastMessageAt: new Date(info.lastMs).toISOString(),
        detectedAt: nowIso,
      });
    }
  }

  // 2) Quality spike detection for pending bad-number reports
  const pendingByRange = new Map<string, { name: string; count: number; latestMs: number }>();
  for (const r of store.numberReports) {
    if (r.status !== "pending") continue;
    const cleanName = String(r.rangeName || "General").trim() || "General";
    const key = cleanName.toLowerCase();
    const ts = Date.parse(r.createdAt) || nowMs;
    const prev = pendingByRange.get(key);
    if (!prev) {
      pendingByRange.set(key, { name: cleanName, count: 1, latestMs: ts });
    } else {
      prev.count += 1;
      if (ts > prev.latestMs) prev.latestMs = ts;
    }
  }
  for (const [key, info] of pendingByRange.entries()) {
    if (info.count >= badThreshold) {
      const critical = info.count >= badThreshold * 2;
      alerts.push({
        id: `rng_qual_${key}`,
        key: `quality:${key}`,
        kind: "quality",
        severity: critical ? "critical" : "warning",
        rangeName: info.name,
        title: `${info.name} has high bad-number reports`,
        detail: `${info.count} pending bad-number report(s) awaiting review (threshold: ${badThreshold}).`,
        pendingBadCount: info.count,
        lastMessageAt: rangeLastMsg.get(key)
          ? new Date(rangeLastMsg.get(key)!.lastMs).toISOString()
          : null,
        detectedAt: nowIso,
      });
    }
  }

  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === "downtime" ? -1 : 1;
    return a.rangeName.localeCompare(b.rangeName);
  });

  return alerts;
}

let lastRangeAlertRunMs = 0;

async function runRangeAlertCheck(force = false): Promise<{ alerts: RangeHealthAlert[]; notifiedCount: number }> {
  const nowMs = Date.now();
  if (!force && nowMs - lastRangeAlertRunMs < 110_000) {
    return { alerts: evaluateRangeHealthAlerts(nowMs), notifiedCount: 0 };
  }
  lastRangeAlertRunMs = nowMs;
  const settings = store.rangeAlertSettings;
  const alerts = evaluateRangeHealthAlerts(nowMs);
  settings.lastCheckedAt = new Date(nowMs).toISOString();

  let notifiedCount = 0;
  const cooldownMs = 6 * 60 * 60_000;
  const tgToken = getEffectiveTelegramToken().token;

  if (settings.enabled && settings.telegramAlertEnabled && settings.telegramChatId && tgToken) {
    const newAlerts = alerts.filter((a) => {
      const lastIso = settings.lastAlertedKeys?.[a.key];
      const lastTs = lastIso ? Date.parse(lastIso) : 0;
      return !lastTs || nowMs - lastTs >= cooldownMs || force;
    });
    if (newAlerts.length > 0) {
      const lines = [
        `Range Health Alert (${newAlerts.length})`,
        ...newAlerts.slice(0, 8).map((a) => `• [${a.severity.toUpperCase()}] ${a.title} — ${a.detail}`),
      ];
      const tgRes = await sendTelegramMessage(settings.telegramChatId, lines.join("\n"));
      if (tgRes.ok) {
        notifiedCount = newAlerts.length;
        for (const a of newAlerts) {
          settings.lastAlertedKeys[a.key] = new Date(nowMs).toISOString();
        }
      }
    }
  }
  schedulePersist();
  return { alerts, notifiedCount };
}

function dispatchOtpAlerts(record: MessageRecord): void {
  const msgSourceLower = (record.source || "").toLowerCase();
  const { token: tgToken } = getEffectiveTelegramToken();
  for (const user of store.users) {
    if (user.banned) continue;
    const alerts = user.alertSettings;
    if (!alerts || (!alerts.telegramEnabled && !alerts.webhookEnabled)) continue;
    if (!canUserAccessNumber(user, record.number, record.range_name)) continue;
    if (alerts.sourcesFilter.length > 0) {
      const matched = alerts.sourcesFilter.some((s) => msgSourceLower.includes(s.toLowerCase()));
      if (!matched) continue;
    }

    if (alerts.telegramEnabled && alerts.telegramChatId && tgToken) {
      const text = [
        `New OTP Alert (${record.source})`,
        `Number: ${record.number}`,
        record.otpCode ? `Code: ${record.otpCode}` : null,
        record.range_name ? `Range: ${record.range_name}` : null,
        `Message: ${record.message}`,
      ]
        .filter(Boolean)
        .join("\n");
      void sendTelegramMessage(alerts.telegramChatId, text).then((res) => {
        alerts.lastTriggeredAt = new Date().toISOString();
        alerts.lastStatus = res.ok ? "telegram_ok" : `telegram_err: ${(res.error || "").slice(0, 60)}`;
        schedulePersist();
      });
    }

    if (alerts.webhookEnabled && alerts.webhookUrl) {
      void sendUserWebhookPayload(alerts.webhookUrl, alerts.webhookSecret, "otp.received", {
        id: record.id,
        source: record.source,
        number: record.number,
        otp_code: record.otpCode,
        message: record.message,
        range_name: record.range_name,
        type: record.type,
        status: record.status,
        received_at: record.received_at,
      }).then((res) => {
        alerts.lastTriggeredAt = new Date().toISOString();
        alerts.lastStatus = res.ok ? "webhook_ok" : `webhook_err: ${(res.error || "").slice(0, 60)}`;
        recordUserWebhookLog(alerts, "otp.received", res);
        schedulePersist();
      });
    }
  }
}

function recordBillingTransaction(
  user: StoredUser,
  type: BillingTransaction["type"],
  amountUsd: number,
  description: string,
  createdBy: string,
  balanceBefore: number,
  balanceAfter: number
): BillingTransaction {
  const tx: BillingTransaction = {
    id: `tx_${crypto.randomUUID().slice(0, 10)}`,
    userId: user.id,
    username: user.username,
    type,
    amountUsd: roundMoney(amountUsd),
    balanceBefore: roundMoney(balanceBefore),
    balanceAfter: roundMoney(balanceAfter),
    description: description.slice(0, 200),
    createdBy,
    createdAt: new Date().toISOString(),
  };
  store.billingTransactions.unshift(tx);
  if (store.billingTransactions.length > MAX_BILLING_TXS) {
    store.billingTransactions = store.billingTransactions.slice(0, MAX_BILLING_TXS);
  }
  return tx;
}

function sanitizeApiQuery(rawQuery: Request["query"]): string {
  const allowed = ["page", "per_page", "number", "source", "search", "start_date", "end_date"];
  const params = new URLSearchParams();
  for (const key of allowed) {
    const val = rawQuery[key];
    if (typeof val === "string" && val.trim()) {
      params.set(key, val.trim().slice(0, 80));
    }
  }
  return params.toString();
}

function recordDetailedApiLog(opts: {
  user: StoredUser;
  req: Request;
  statusCode: number;
  otpsReturned: number;
  costUsd?: number;
  startedAtMs?: number;
  errorCode?: string | null;
}): void {
  const durationMs = opts.startedAtMs ? Math.max(1, Date.now() - opts.startedAtMs) : 1;
  const entry: ApiLogEntry = {
    id: `log_${crypto.randomUUID().slice(0, 10)}`,
    userId: opts.user.id,
    username: opts.user.username,
    method: opts.req.method,
    path: opts.req.path,
    query: sanitizeApiQuery(opts.req.query),
    statusCode: opts.statusCode,
    otpsReturned: opts.otpsReturned,
    costUsd: roundMoney(opts.costUsd || 0),
    durationMs,
    ip: String(opts.req.ip || "").slice(0, 64),
    userAgent: String(opts.req.headers["user-agent"] || "").slice(0, 120),
    errorCode: opts.errorCode || null,
    timestamp: new Date().toISOString(),
  };
  store.apiLogs.unshift(entry);
  if (store.apiLogs.length > MAX_API_LOGS) {
    store.apiLogs = store.apiLogs.slice(0, MAX_API_LOGS);
  }
  schedulePersist();
}

function computeMessageExpiresAt(receivedAtIso: string): string | null {
  if (!store.retentionSettings.autoCleanupEnabled) return null;
  const mins = Number(store.retentionSettings.otpExpiryMinutes) || 0;
  if (mins <= 0) return null;
  const t = Date.parse(receivedAtIso);
  if (Number.isNaN(t)) return null;
  return new Date(t + mins * 60 * 1000).toISOString();
}

function serializeMessageForDashboard(m: MessageRecord) {
  return {
    ...m,
    expiresAt: computeMessageExpiresAt(m.received_at),
  };
}

function buildLatestOtpByDigits(): Map<string, number> {
  const latest = new Map<string, number>();
  for (const m of store.messages) {
    if (!m.otpCode) continue;
    const digits = normalizeDigits(m.number);
    if (!digits) continue;
    const ts = Date.parse(m.received_at);
    if (!Number.isNaN(ts) && ts > (latest.get(digits) || 0)) {
      latest.set(digits, ts);
    }
  }
  return latest;
}

function getReclaimDueCount(reclaimHours?: number): number {
  const hrs = Math.max(1, Number(reclaimHours ?? store.retentionSettings.autoReclaimHours) || 24);
  const thresholdMs = hrs * 60 * 60 * 1000;
  const now = Date.now();
  const latestOtp = buildLatestOtpByDigits();
  let due = 0;

  for (const u of store.users) {
    if (u.role === "admin" || u.allowedNumbers.length === 0) continue;
    const fallbackIso = u.lastActiveAt || u.createdAt;
    for (const num of u.allowedNumbers) {
      const digits = normalizeDigits(num);
      if (!digits) continue;
      const assignedIso = u.assignedNumberAt?.[digits] || fallbackIso;
      const assignedMs = Date.parse(assignedIso);
      if (Number.isNaN(assignedMs) || now - assignedMs < thresholdMs) continue;
      const lastOtpMs = latestOtp.get(digits) || 0;
      if (lastOtpMs < assignedMs) due += 1;
    }
  }
  return due;
}

function runAutoReclaim(force = false): { reclaimedCount: number; affectedUsers: number } {
  if (!force && !store.retentionSettings.autoReclaimEnabled) {
    return { reclaimedCount: 0, affectedUsers: 0 };
  }
  const hrs = Math.max(1, Number(store.retentionSettings.autoReclaimHours) || 24);
  const thresholdMs = hrs * 60 * 60 * 1000;
  const now = Date.now();
  const latestOtp = buildLatestOtpByDigits();
  let reclaimedCount = 0;
  let affectedUsers = 0;

  for (const u of store.users) {
    if (u.role === "admin" || u.allowedNumbers.length === 0) continue;
    const fallbackIso = u.lastActiveAt || u.createdAt;
    const kept: string[] = [];
    let removedForUser = 0;

    for (const num of u.allowedNumbers) {
      const digits = normalizeDigits(num);
      if (!digits) {
        kept.push(num);
        continue;
      }
      const assignedIso = u.assignedNumberAt?.[digits] || fallbackIso;
      const assignedMs = Date.parse(assignedIso);
      const isIdle = !Number.isNaN(assignedMs) && now - assignedMs >= thresholdMs;
      const lastOtpMs = latestOtp.get(digits) || 0;
      if (isIdle && lastOtpMs < assignedMs) {
        removedForUser += 1;
        reclaimedCount += 1;
        if (u.assignedNumberAt && digits in u.assignedNumberAt) {
          delete u.assignedNumberAt[digits];
        }
      } else {
        kept.push(num);
      }
    }

    if (removedForUser > 0) {
      u.allowedNumbers = kept;
      affectedUsers += 1;
    }
  }

  store.retentionSettings.lastReclaimAt = new Date(now).toISOString();
  store.retentionSettings.lastReclaimedCount = reclaimedCount;
  store.retentionSettings.totalReclaimedCount =
    (Number(store.retentionSettings.totalReclaimedCount) || 0) + reclaimedCount;

  if (reclaimedCount > 0 || force) {
    persistStoreImmediate();
    if (reclaimedCount > 0) {
      pushActivity({
        type: "system",
        title: "Idle numbers reclaimed",
        detail: `Auto-reclaimed ${reclaimedCount} idle number(s) from ${affectedUsers} user(s) back to the free pool (>${hrs}h with no OTP)`,
      });
      broadcastOverviewToClients();
    }
  }
  return { reclaimedCount, affectedUsers };
}

function getRetentionStats() {
  const now = Date.now();
  const msgMins = Number(store.retentionSettings.otpExpiryMinutes) || 0;
  const logHours = Number(store.retentionSettings.apiLogExpiryHours) || 0;
  let expiringMessagesCount = 0;
  if (msgMins > 0) {
    const cutoff = now - msgMins * 60 * 1000;
    for (const m of store.messages) {
      const t = Date.parse(m.received_at);
      if (!Number.isNaN(t) && t < cutoff) expiringMessagesCount += 1;
    }
  }
  let expiringLogsCount = 0;
  if (logHours > 0) {
    const cutoff = now - logHours * 60 * 60 * 1000;
    for (const l of store.apiLogs) {
      const t = Date.parse(l.timestamp);
      if (!Number.isNaN(t) && t < cutoff) expiringLogsCount += 1;
    }
  }
  return {
    totalMessages: store.messages.length,
    expiringMessagesCount,
    totalApiLogs: store.apiLogs.length,
    expiringLogsCount,
    reclaimDueCount: getReclaimDueCount(),
  };
}

function runAutoExpiryCleanup(force = false): { purgedMessages: number; purgedLogs: number } {
  if (!force && !store.retentionSettings.autoCleanupEnabled) {
    return { purgedMessages: 0, purgedLogs: 0 };
  }
  const now = Date.now();
  const msgMins = Number(store.retentionSettings.otpExpiryMinutes) || 0;
  const logHours = Number(store.retentionSettings.apiLogExpiryHours) || 0;

  let purgedMessages = 0;
  if (msgMins > 0) {
    const cutoff = now - msgMins * 60 * 1000;
    const kept: MessageRecord[] = [];
    const removedIds = new Set<string>();
    for (const m of store.messages) {
      const t = Date.parse(m.received_at);
      if (!Number.isNaN(t) && t < cutoff) {
        purgedMessages += 1;
        removedIds.add(m.id);
      } else {
        kept.push(m);
      }
    }
    if (purgedMessages > 0) {
      store.messages = kept;
      for (const u of store.users) {
        if (u.billedMessageIds.length > 0) {
          u.billedMessageIds = u.billedMessageIds.filter((id) => !removedIds.has(id));
        }
      }
    }
  }

  let purgedLogs = 0;
  if (logHours > 0) {
    const cutoff = now - logHours * 60 * 60 * 1000;
    const before = store.apiLogs.length;
    store.apiLogs = store.apiLogs.filter((l) => {
      const t = Date.parse(l.timestamp);
      return Number.isNaN(t) || t >= cutoff;
    });
    purgedLogs = before - store.apiLogs.length;
  }

  store.retentionSettings.lastCleanupAt = new Date(now).toISOString();
  store.retentionSettings.lastPurgedMessages = purgedMessages;
  store.retentionSettings.lastPurgedLogs = purgedLogs;

  if (purgedMessages > 0 || purgedLogs > 0 || force) {
    persistStoreImmediate();
    if (purgedMessages > 0 || purgedLogs > 0) {
      pushActivity({
        type: "system",
        title: "Auto-expiry cleanup completed",
        detail: `Purged ${purgedMessages} expired messages and ${purgedLogs} old API logs`,
      });
      broadcastOverviewToClients();
    }
  }
  return { purgedMessages, purgedLogs };
}

interface OtpWaiter {
  userId: string;
  numberFilter: string;
  sourceFilter: string;
  sinceMs: number;
  resolve: (msg: MessageRecord | null) => void;
}
const otpWaiters = new Set<OtpWaiter>();

function notifyOtpWaiters(record: MessageRecord): void {
  if (!record.otpCode || otpWaiters.size === 0) return;
  const recMs = Date.parse(record.received_at);
  for (const waiter of Array.from(otpWaiters)) {
    const user = store.users.find((u) => u.id === waiter.userId);
    if (!user || user.banned) {
      otpWaiters.delete(waiter);
      waiter.resolve(null);
      continue;
    }
    if (!canUserAccessNumber(user, record.number, record.range_name)) continue;
    if (waiter.numberFilter && !matchesNumberFilter(record.number, waiter.numberFilter)) continue;
    if (waiter.sourceFilter && record.source.toLowerCase() !== waiter.sourceFilter) continue;
    if (waiter.sinceMs > 0 && !Number.isNaN(recMs) && recMs <= waiter.sinceMs) continue;
    otpWaiters.delete(waiter);
    waiter.resolve(record);
  }
}

function getAssignedNumbersSet(excludeUserId?: string): Set<string> {
  const assigned = new Set<string>();
  for (const u of store.users) {
    if (u.role === "admin" || u.allocationMode !== "restricted") continue;
    if (excludeUserId && u.id === excludeUserId) continue;
    for (const num of u.allowedNumbers) {
      const digits = normalizeDigits(num);
      if (digits) assigned.add(digits);
    }
  }
  return assigned;
}

function classifyRangeSuccess(
  pct: number,
  hasData: boolean
): { tier: HotRangeItem["successTier"]; label: string } {
  if (!hasData) return { tier: "none", label: "No Data" };
  if (pct >= 50) return { tier: "high", label: "High" };
  if (pct >= 30) return { tier: "good", label: "Good" };
  if (pct >= 15) return { tier: "medium", label: "Medium" };
  if (pct >= 5) return { tier: "low", label: "Low" };
  return { tier: "very_low", label: "Very Low" };
}

function getAvailableServices(): string[] {
  const counts = new Map<string, number>();
  for (const m of store.messages) {
    const src = String(m.source || "").trim();
    if (!src) continue;
    counts.set(src, (counts.get(src) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([src]) => src);
}

function buildHotRangesData(
  limit = 25,
  sortBy: "active" | "rate" = "active",
  serviceFilter = ""
): HotRangeItem[] {
  const now = Date.now();
  const cutoff1h = now - 60 * 60 * 1000;
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const assignedDigits = getAssignedNumbersSet();
  const svcQuery = String(serviceFilter || "").trim().toLowerCase();

  const map = new Map<
    string,
    {
      rangeName: string;
      numbers: Set<string>;
      msgNumbers: Set<string>;
      otpNumbers: Set<string>;
      svcMsgNumbers: Set<string>;
      svcOtpNumbers: Set<string>;
      unassigned: number;
      messages1h: number;
      messages24h: number;
      otps24h: number;
      svcMessages24h: number;
      svcOtps24h: number;
      sources: Map<string, number>;
      lastMessageMs: number;
    }
  >();

  const ensureEntry = (rawRange: string) => {
    const clean = String(rawRange || "General").trim() || "General";
    const key = clean.toLowerCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        rangeName: clean,
        numbers: new Set(),
        msgNumbers: new Set(),
        otpNumbers: new Set(),
        svcMsgNumbers: new Set(),
        svcOtpNumbers: new Set(),
        unassigned: 0,
        messages1h: 0,
        messages24h: 0,
        otps24h: 0,
        svcMessages24h: 0,
        svcOtps24h: 0,
        sources: new Map(),
        lastMessageMs: 0,
      };
      map.set(key, entry);
    }
    return entry;
  };

  for (const n of store.numbers) {
    const entry = ensureEntry(n.range_name);
    const digits = normalizeDigits(n.number) || n.number.trim();
    if (!entry.numbers.has(digits)) {
      entry.numbers.add(digits);
      if (!assignedDigits.has(digits)) entry.unassigned += 1;
    }
  }

  for (const m of store.messages) {
    const entry = ensureEntry(m.range_name);
    const digits = normalizeDigits(m.number) || m.number.trim();
    const matchesSvc = svcQuery
      ? String(m.source || "").toLowerCase().includes(svcQuery)
      : false;
    if (digits) {
      entry.msgNumbers.add(digits);
      if (m.otpCode) entry.otpNumbers.add(digits);
      if (matchesSvc) {
        entry.svcMsgNumbers.add(digits);
        if (m.otpCode) entry.svcOtpNumbers.add(digits);
      }
    }
    const ts = Date.parse(m.received_at);
    if (!Number.isNaN(ts)) {
      if (ts > entry.lastMessageMs) entry.lastMessageMs = ts;
      if (ts >= cutoff24h) {
        entry.messages24h += 1;
        if (m.otpCode) entry.otps24h += 1;
        if (matchesSvc) {
          entry.svcMessages24h += 1;
          if (m.otpCode) entry.svcOtps24h += 1;
        }
        if (m.source) {
          entry.sources.set(m.source, (entry.sources.get(m.source) || 0) + 1);
        }
      }
      if (ts >= cutoff1h) {
        entry.messages1h += 1;
      }
    }
  }

  const enriched = Array.from(map.values()).map((entry) => {
    const denominator = entry.numbers.size > 0 ? entry.numbers.size : entry.msgNumbers.size;
    const numbersWithOtpCount = svcQuery ? entry.svcOtpNumbers.size : entry.otpNumbers.size;
    const successRatePct =
      denominator > 0
        ? Math.min(100, Math.round((numbersWithOtpCount / denominator) * 1000) / 10)
        : 0;
    const hasData = svcQuery
      ? entry.svcMsgNumbers.size > 0 || entry.svcMessages24h > 0
      : denominator > 0 && (entry.msgNumbers.size > 0 || entry.messages24h > 0);
    const { tier, label } = classifyRangeSuccess(successRatePct, hasData);
    return {
      entry,
      numbersWithOtpCount,
      successRatePct,
      successTier: tier,
      successLabel: label,
    };
  });

  const filtered = svcQuery
    ? enriched.filter(
        (item) => item.entry.svcMessages24h > 0 || item.entry.svcMsgNumbers.size > 0
      )
    : enriched;

  filtered.sort((a, b) => {
    if (svcQuery) {
      if (b.entry.svcOtps24h !== a.entry.svcOtps24h) return b.entry.svcOtps24h - a.entry.svcOtps24h;
      if (b.successRatePct !== a.successRatePct) return b.successRatePct - a.successRatePct;
    }
    if (sortBy === "rate") {
      if (b.successRatePct !== a.successRatePct) return b.successRatePct - a.successRatePct;
      if (b.numbersWithOtpCount !== a.numbersWithOtpCount) return b.numbersWithOtpCount - a.numbersWithOtpCount;
    }
    if (b.entry.messages1h !== a.entry.messages1h) return b.entry.messages1h - a.entry.messages1h;
    if (b.entry.messages24h !== a.entry.messages24h) return b.entry.messages24h - a.entry.messages24h;
    if (b.successRatePct !== a.successRatePct) return b.successRatePct - a.successRatePct;
    if (b.entry.lastMessageMs !== a.entry.lastMessageMs) return b.entry.lastMessageMs - a.entry.lastMessageMs;
    return b.entry.numbers.size - a.entry.numbers.size;
  });

  return filtered.slice(0, Math.max(1, limit)).map(({ entry, numbersWithOtpCount, successRatePct, successTier, successLabel }) => ({
    rangeName: entry.rangeName,
    numberCount: entry.numbers.size,
    unassignedCount: entry.unassigned,
    messages1h: entry.messages1h,
    messages24h: entry.messages24h,
    otps24h: entry.otps24h,
    numbersWithOtpCount,
    successRatePct,
    successTier,
    successLabel,
    serviceFiltered: svcQuery ? serviceFilter.trim() : null,
    serviceOtps24h: svcQuery ? entry.svcOtps24h : undefined,
    serviceMessages24h: svcQuery ? entry.svcMessages24h : undefined,
    topSources: Array.from(entry.sources.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([src]) => src),
    lastMessageAt: entry.lastMessageMs > 0 ? new Date(entry.lastMessageMs).toISOString() : null,
  }));
}

function broadcastEvent(event: string, data: unknown, adminOnly = false): void {
  const defaultPayload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [id, client] of sseClients.entries()) {
    const user = store.users.find((u) => u.id === client.userId);
    if (!user || user.banned) {
      sseClients.delete(id);
      try {
        client.res.end();
      } catch {
        // ignore
      }
      continue;
    }
    if (adminOnly && user.role !== "admin") continue;
    if (event === "activity" && data && typeof data === "object") {
      const act = data as ActivityEvent;
      if (user.role !== "admin") {
        // Non-admin users must only receive live OTP activity for their own assigned numbers
        // (never system, IVASMS sync, webhook, or other users' events).
        if (act.type !== "otp" || !act.number || !canUserAccessNumber(user, act.number, "")) {
          continue;
        }
      }
    }
    const payload =
      event === "activity" && data && typeof data === "object"
        ? `event: activity\ndata: ${JSON.stringify(redactActivityForUser(data as ActivityEvent, user))}\n\n`
        : defaultPayload;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(id);
    }
  }
}

function maskPhoneForFeed(rawNumber: string): string {
  const digits = normalizeDigits(rawNumber);
  if (digits.length < 7) return digits ? `${digits.slice(0, 2)}***` : "—";
  const prefixLen = Math.min(6, Math.max(3, digits.length - 5));
  const suffixLen = 2;
  return `${digits.slice(0, prefixLen)}****${digits.slice(-suffixLen)}`;
}

function maskMessageForFeed(rawMessage: string, otpCode?: string | null, rawNumber?: string): string {
  let out = String(rawMessage || "").trim().slice(0, 260);
  if (!out) return "Verification message received";
  if (otpCode && otpCode.trim().length >= 3) {
    const escaped = otpCode.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), "X".repeat(Math.min(8, otpCode.trim().length)));
  }
  if (rawNumber) {
    const digits = normalizeDigits(rawNumber);
    if (digits.length >= 7) {
      out = out.replace(new RegExp(digits, "g"), maskPhoneForFeed(rawNumber));
    }
  }
  out = out.replace(/\b(FB|G)-(\d{4,8})\b/gi, (_m, pfx, code) => `${pfx}-${"X".repeat(code.length)}`);
  out = out.replace(/#(\d{4,8})\b/g, (_m, code) => `#${"X".repeat(code.length)}`);
  out = out.replace(/\b(\d{3})-(\d{3,4})\b/g, (_m, a, b) => `${"X".repeat(a.length)}-${"X".repeat(b.length)}`);
  out = out.replace(/\b\d{4,8}\b/g, (code) => "X".repeat(code.length));
  return out;
}

function buildLiveFeedItemFromMessage(record: MessageRecord): LiveFeedItem {
  return {
    id: `feed_${record.id}`,
    rangeName: (record.range_name || "ACTIVE RANGE").trim().toUpperCase(),
    numberMasked: maskPhoneForFeed(record.number),
    source: (record.source || "SMS").trim().slice(0, 48),
    messageMasked: maskMessageForFeed(record.message, record.otpCode, record.number),
    timestamp: record.received_at || new Date().toISOString(),
  };
}

function recordLiveFeedItem(item: LiveFeedItem): void {
  if (!Array.isArray(store.liveFeed)) store.liveFeed = [];
  if (store.liveFeed.some((f) => f.id === item.id)) return;
  store.liveFeed.unshift(item);
  if (store.liveFeed.length > MAX_LIVE_FEED) {
    store.liveFeed = store.liveFeed.slice(0, MAX_LIVE_FEED);
  }
  schedulePersist();
  // Safe to broadcast to all authenticated users: OTP codes and phone digits are masked,
  // and no user/account/provider details are attached.
  broadcastEvent("feed", item);
}

function getLiveFeedItems(limit = 50, search = ""): LiveFeedItem[] {
  const sourceList =
    Array.isArray(store.liveFeed) && store.liveFeed.length > 0
      ? store.liveFeed
      : store.messages.slice(0, MAX_LIVE_FEED).map(buildLiveFeedItemFromMessage);
  const q = search.trim().toLowerCase();
  const filtered = q
    ? sourceList.filter(
        (item) =>
          item.rangeName.toLowerCase().includes(q) ||
          item.source.toLowerCase().includes(q) ||
          item.numberMasked.toLowerCase().includes(q)
      )
    : sourceList;
  return filtered.slice(0, Math.min(MAX_LIVE_FEED, Math.max(1, limit)));
}

function broadcastMessageEvent(record: MessageRecord): void {
  notifyOtpWaiters(record);
  // Push masked, white-labeled card into the shared Live Test Feed for all users
  recordLiveFeedItem(buildLiveFeedItemFromMessage(record));
  const serialized = serializeMessageForDashboard(record);
  const payload = `event: message\ndata: ${JSON.stringify(serialized)}\n\n`;
  for (const [id, client] of sseClients.entries()) {
    const user = store.users.find((u) => u.id === client.userId);
    if (!user || user.banned) continue;
    if (!canUserViewDashboardOtps(user)) continue;
    if (!canUserAccessNumber(user, record.number, record.range_name)) continue;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(id);
    }
  }
}

function broadcastOverviewToClients(): void {
  for (const [id, client] of sseClients.entries()) {
    const user = store.users.find((u) => u.id === client.userId);
    if (!user || user.banned) continue;
    const payload = `event: overview\ndata: ${JSON.stringify(buildOverviewData(user))}\n\n`;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(id);
    }
  }
}

function pushActivity(entry: Omit<ActivityEvent, "id" | "timestamp">): ActivityEvent {
  const full: ActivityEvent = {
    id: `act_${crypto.randomUUID().slice(0, 10)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  store.activity.unshift(full);
  if (store.activity.length > MAX_ACTIVITY) {
    store.activity = store.activity.slice(0, MAX_ACTIVITY);
  }
  schedulePersist();
  broadcastEvent("activity", full);
  return full;
}

function recordUserApiUsage(user: StoredUser, endpoint: string, statusCode: number, otpCount: number): void {
  const now = Date.now();
  user.lastActiveAt = new Date(now).toISOString();
  user.lifetimeRequests += 1;
  user.lifetimeOtps += otpCount;
  store.requestLogs.push({
    userId: user.id,
    endpoint,
    statusCode,
    otpCount,
    timestamp: now,
  });
  const cutoff = now - 30 * 24 * 60 * 60 * 1000;
  if (store.requestLogs.length > MAX_REQUEST_LOGS) {
    store.requestLogs = store.requestLogs.filter((l) => l.timestamp >= cutoff).slice(-MAX_REQUEST_LOGS);
  }
  schedulePersist();
}

type PerformanceTier = "none" | "danger" | "very_low" | "low" | "medium" | "good" | "excellent";

interface UserPerformanceStats {
  assignedNumbersCount: number;
  numbersWithOtpCount: number;
  wastedNumbersCount: number;
  totalOtpsReceived: number;
  conversionPct: number;
  tier: PerformanceTier;
  label: string;
  hint: string;
}

function computeUserPerformance(u: StoredUser): UserPerformanceStats {
  const scopedNumbers = filterNumbersForUser(u, store.numbers);
  const assignedDigitSet = new Set<string>();
  for (const n of scopedNumbers) {
    const d = normalizeDigits(n.number);
    if (d) assignedDigitSet.add(d);
  }
  if (u.role !== "admin" && u.allocationMode === "restricted") {
    for (const raw of u.allowedNumbers) {
      const d = normalizeDigits(raw);
      if (d) assignedDigitSet.add(d);
    }
  }
  const assignedNumbersCount = assignedDigitSet.size;
  const activeOtpDigits = new Set<string>();
  let totalOtpsReceived = 0;

  for (const m of store.messages) {
    if (!m.otpCode) continue;
    const d = normalizeDigits(m.number);
    if (!d) continue;
    const belongsToUser =
      assignedDigitSet.has(d) ||
      (u.role === "admin" || u.allocationMode === "all");
    if (!belongsToUser) continue;
    totalOtpsReceived += 1;
    if (assignedDigitSet.has(d)) activeOtpDigits.add(d);
  }

  const numbersWithOtpCount = activeOtpDigits.size;
  const wastedNumbersCount = Math.max(0, assignedNumbersCount - numbersWithOtpCount);
  const conversionPct =
    assignedNumbersCount > 0
      ? Math.min(100, Number(((numbersWithOtpCount / assignedNumbersCount) * 100).toFixed(1)))
      : 0;

  let tier: PerformanceTier = "none";
  let label = "No Numbers";
  let hint = "Request numbers from an active range to start tracking OTP efficiency.";
  if (assignedNumbersCount > 0) {
    if (conversionPct < 5) {
      tier = "danger";
      label = "Danger";
      hint = "Less than 5% of your numbers received an OTP. Switch to busier ranges to avoid wasting numbers.";
    } else if (conversionPct < 15) {
      tier = "very_low";
      label = "Very Low";
      hint = "OTP rate is very low (5–14%). Focus on high-traffic ranges from Live Feed.";
    } else if (conversionPct < 30) {
      tier = "low";
      label = "Low";
      hint = "OTP rate is low (15–29%). Try sending requests only to verified active services.";
    } else if (conversionPct < 50) {
      tier = "medium";
      label = "Medium";
      hint = "Solid progress (30–49%). Keep focusing on working ranges to reduce unused numbers.";
    } else if (conversionPct < 75) {
      tier = "good";
      label = "Good";
      hint = "Good OTP efficiency (50–74%). You are using your assigned numbers effectively.";
    } else {
      tier = "excellent";
      label = "High";
      hint = "Excellent OTP rate (75%+). Very low number waste!";
    }
  }

  return {
    assignedNumbersCount,
    numbersWithOtpCount,
    wastedNumbersCount,
    totalOtpsReceived,
    conversionPct,
    tier,
    label,
    hint,
  };
}

function toPublicUser(u: StoredUser) {
  const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
  let last24hRequests = 0;
  let last24hOtps = 0;
  for (const log of store.requestLogs) {
    if (log.userId === u.id && log.timestamp >= cutoff24h) {
      last24hRequests += 1;
      last24hOtps += log.otpCount;
    }
  }
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    role: u.role,
    banned: u.banned,
    rateLimitPerMin: u.rateLimitPerMin,
    notes: u.notes,
    apiKeyPrefix: u.apiKeyPrefix,
    createdAt: u.createdAt,
    lastActiveAt: u.lastActiveAt,
    lifetimeRequests: u.lifetimeRequests,
    lifetimeOtps: u.lifetimeOtps,
    last24hRequests,
    last24hOtps,
    balanceUsd: roundMoney(u.balanceUsd),
    totalDepositedUsd: roundMoney(u.totalDepositedUsd),
    totalSpentUsd: roundMoney(u.totalSpentUsd),
    customOtpCostUsd: u.customOtpCostUsd,
    effectiveOtpCostUsd: getEffectiveOtpCost(u),
    allocationMode: u.allocationMode,
    allowedRanges: u.allowedRanges,
    allowedNumbers: u.allowedNumbers,
    isReseller: Boolean(u.isReseller),
    parentResellerId: u.parentResellerId || null,
    twoFactorEnabled: Boolean(u.twoFactorEnabled),
    performance: computeUserPerformance(u),
  };
}

function buildOverviewData(forUser?: StoredUser) {
  const now = Date.now();
  const cutoff24h = now - 24 * 60 * 60 * 1000;

  const scopedMessages = forUser ? filterMessagesForUser(forUser, store.messages) : store.messages;
  const scopedNumbers = forUser ? filterNumbersForUser(forUser, store.numbers) : store.numbers;
  const isRestrictedUser = Boolean(forUser && forUser.role !== "admin");

  let messages24h = 0;
  const sourceCounts = new Map<string, number>();
  const numberCounts = new Map<string, { range_name: string; count: number }>();

  for (const m of scopedMessages) {
    const t = Date.parse(m.received_at);
    if (!Number.isNaN(t) && t >= cutoff24h) messages24h += 1;
    const src = m.source || "Unknown";
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
    const prev = numberCounts.get(m.number);
    numberCounts.set(m.number, {
      range_name: m.range_name || prev?.range_name || "",
      count: (prev?.count || 0) + 1,
    });
  }

  let requests24h = 0;
  for (const r of store.requestLogs) {
    if (r.timestamp >= cutoff24h && (!isRestrictedUser || r.userId === forUser!.id)) {
      requests24h += 1;
    }
  }

  // Build 12 two-hour buckets for the last 24h
  const traffic: { label: string; messages: number; requests: number }[] = [];
  const bucketMs = 2 * 60 * 60 * 1000;
  const alignedEnd = Math.ceil(now / bucketMs) * bucketMs;
  for (let i = 11; i >= 0; i--) {
    const start = alignedEnd - (i + 1) * bucketMs;
    const end = alignedEnd - i * bucketMs;
    const d = new Date(start);
    const label = `${String(d.getUTCHours()).padStart(2, "0")}:00`;
    let msgCnt = 0;
    let reqCnt = 0;
    for (const m of scopedMessages) {
      const t = Date.parse(m.received_at);
      if (!Number.isNaN(t) && t >= start && t < end) msgCnt += 1;
    }
    for (const r of store.requestLogs) {
      if (r.timestamp >= start && r.timestamp < end && (!isRestrictedUser || r.userId === forUser!.id)) {
        reqCnt += 1;
      }
    }
    traffic.push({ label, messages: msgCnt, requests: reqCnt });
  }

  const topSources = Array.from(sourceCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([source, count]) => ({ source, count }));

  const topNumbers = Array.from(numberCounts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 6)
    .map(([number, info]) => ({ number, range_name: info.range_name, count: info.count }));

  const earningsSum = scopedMessages.reduce((acc, m) => acc + (Number(m.rate) || 0), 0);
  const { source } = getEffectiveIvasmsApiKey();

  return {
    connected: isRestrictedUser ? true : source !== "none",
    apiSource: isRestrictedUser ? "none" : source,
    lastSyncAt: isRestrictedUser ? null : store.ivasmsSettings.lastSyncAt,
    rateLimitCooldownUntil:
      !isRestrictedUser && store.ivasmsSettings.cooldownUntil > now
        ? new Date(store.ivasmsSettings.cooldownUntil).toISOString()
        : null,
    summary: {
      totalMessages: scopedMessages.length,
      messages24h,
      totalNumbers: scopedNumbers.length,
      totalRequests: isRestrictedUser
        ? forUser!.lifetimeRequests
        : store.users.reduce((a, u) => a + u.lifetimeRequests, 0),
      requests24h,
      activeUsers: isRestrictedUser ? 1 : store.users.filter((u) => !u.banned).length,
      earningsUsd: isRestrictedUser
        ? 0
        : Number(Math.max(earningsSum, store.dailyEarningsUsd).toFixed(4)),
    },
    traffic,
    topSources,
    topNumbers,
    recentActivity: (isRestrictedUser
      ? store.activity
          .filter(
            (a) =>
              a.type === "otp" &&
              Boolean(a.number) &&
              canUserAccessNumber(forUser!, a.number!, "")
          )
          .slice(0, 25)
      : store.activity.slice(0, 25)
    ).map((a) => redactActivityForUser(a, forUser)),
    liveFeed: getLiveFeedItems(15),
    hotRanges: buildHotRangesData(12),
    performance: forUser ? computeUserPerformance(forUser) : undefined,
    pendingNumberRequestsCount:
      forUser?.role === "admin"
        ? store.numberRequests.filter((r) => r.status === "pending").length
        : store.numberRequests.filter((r) => r.userId === forUser?.id && r.status === "pending").length,
    access: {
      allowUserDashboardOtpView: Boolean(store.billingSettings.allowUserDashboardOtpView),
    },
    billing: forUser
      ? {
          balanceUsd: roundMoney(forUser.balanceUsd),
          defaultOtpCostUsd: roundMoney(store.billingSettings.defaultOtpCostUsd),
          effectiveOtpCostUsd: getEffectiveOtpCost(forUser),
          chargeOnApiMessageRead: store.billingSettings.chargeOnApiMessageRead,
          minimumBalanceEnabled: store.billingSettings.minimumBalanceEnabled,
          allowUserDashboardOtpView: Boolean(store.billingSettings.allowUserDashboardOtpView),
        }
      : undefined,
    allocation: forUser
      ? {
          mode: forUser.allocationMode,
          allowedRanges: forUser.allowedRanges,
          allowedNumbers: forUser.allowedNumbers,
        }
      : undefined,
    retention: {
      autoCleanupEnabled: store.retentionSettings.autoCleanupEnabled,
      otpExpiryMinutes: store.retentionSettings.otpExpiryMinutes,
    },
    announcements: store.announcements.filter((a) => a.pinned).slice(0, 5),
  };
}

// ---------------------------------------------------------------------------
// IVASMS Upstream Client (Rate-Limit Safe)
// ---------------------------------------------------------------------------

function upsertMessage(
  raw: Record<string, unknown>,
  via: "poll" | "webhook"
): MessageRecord | null {
  const number = String(raw.number || "").trim();
  const message = String(raw.message || "").trim();
  const source = String(raw.source || "Unknown").trim();
  const receivedAt = String(raw.received_at || new Date().toISOString()).trim();
  if (!number || !message) return null;

  const fp = computeMessageFingerprint({
    received_at: receivedAt,
    number,
    source,
    message,
  });
  if (store.messages.some((m) => m.fingerprint === fp)) {
    return null;
  }

  const record: MessageRecord = {
    id: `msg_${fp.slice(0, 14)}`,
    fingerprint: fp,
    source,
    number,
    message,
    otpCode: extractOtpCode(message),
    rate: Number(raw.rate) || 0,
    currency: String(raw.currency || "USD"),
    status: String(raw.status || "delivered"),
    type: String(raw.type || "a2p"),
    range_name: String(raw.range_name || ""),
    received_at: receivedAt,
    via,
  };
  store.messages.unshift(record);
  if (store.messages.length > MAX_MESSAGES) {
    store.messages = store.messages.slice(0, MAX_MESSAGES);
  }
  return record;
}

function upsertNumber(raw: Record<string, unknown>): NumberRecord | null {
  const num = String(raw.number || "").trim();
  if (!num) return null;
  const entry: NumberRecord = {
    number: num,
    range_name: String(raw.range_name || ""),
    a2p_rate: Number(raw.a2p_rate) || 0,
    currency: String(raw.currency || "USD"),
    assigned_at: String(raw.assigned_at || raw.at || new Date().toISOString()),
  };
  const idx = store.numbers.findIndex((n) => n.number === num);
  if (idx >= 0) {
    store.numbers[idx] = entry;
  } else {
    store.numbers.unshift(entry);
  }
  return entry;
}

async function callIvasmsGet(
  endpointPath: string,
  params: Record<string, string | number> = {}
): Promise<{ ok: boolean; status: number; data?: Record<string, unknown>; error?: string; retryAfter?: number }> {
  const { key } = getEffectiveIvasmsApiKey();
  if (!key) {
    return { ok: false, status: 400, error: "IVASMS API key is not configured." };
  }
  const baseUrl = validateIvasmsBaseUrl(store.ivasmsSettings.baseUrl);
  if (!baseUrl) {
    return { ok: false, status: 400, error: "Invalid IVASMS base URL (must be https://www.ivasms.com/...)." };
  }

  const now = Date.now();
  if (store.ivasmsSettings.cooldownUntil > now) {
    const secs = Math.ceil((store.ivasmsSettings.cooldownUntil - now) / 1000);
    return {
      ok: false,
      status: 429,
      error: `Cooling down after rate limit. Retry in ${secs}s.`,
      retryAfter: secs,
    };
  }

  const url = new URL(`${baseUrl}${endpointPath}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (res.status === 429) {
      const retryHeader = Number(res.headers.get("retry-after")) || 0;
      const errObj = (json.error || {}) as Record<string, unknown>;
      const retryAfter = Math.max(retryHeader, Number(errObj.retry_after) || 30);
      store.ivasmsSettings.cooldownUntil = Date.now() + retryAfter * 1000;
      store.ivasmsSettings.lastError = `Rate limit reached. Retry after ${retryAfter}s.`;
      store.ivasmsSettings.lastSyncStatus = "rate_limited";
      schedulePersist();
      return {
        ok: false,
        status: 429,
        error: store.ivasmsSettings.lastError,
        retryAfter,
      };
    }

    if (!res.ok || json.success === false) {
      const errObj = (json.error || {}) as Record<string, unknown>;
      const msg = String(errObj.message || `HTTP ${res.status}`);
      return { ok: false, status: res.status, error: msg };
    }

    return { ok: true, status: res.status, data: json };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network request failed";
    return { ok: false, status: 502, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

async function syncMessagesFromIvasms(): Promise<{ added: number; error?: string }> {
  const yesterday = new Date(Date.now() - 86400 * 1000).toISOString().slice(0, 10);
  const result = await callIvasmsGet("/messages", {
    per_page: 200,
    start_date: yesterday,
  });

  if (!result.ok) {
    store.ivasmsSettings.lastError = result.error || "Sync failed";
    if (result.status !== 429) store.ivasmsSettings.lastSyncStatus = "error";
    schedulePersist();
    return { added: 0, error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? (result.data.data as Record<string, unknown>[]) : [];
  let added = 0;
  for (const item of [...rawList].reverse()) {
    const inserted = upsertMessage(item, "poll");
    if (inserted) {
      added += 1;
      broadcastMessageEvent(inserted);
      dispatchOtpAlerts(inserted);
      pushActivity({
        type: "otp",
        title: `New message from ${inserted.source}`,
        detail: inserted.otpCode
          ? `OTP ${inserted.otpCode} received on ${inserted.number}`
          : `Message received on ${inserted.number}`,
        source: inserted.source,
        number: inserted.number,
      });
    }
  }

  store.ivasmsSettings.lastSyncAt = new Date().toISOString();
  store.ivasmsSettings.lastSyncStatus = "ok";
  store.ivasmsSettings.lastError = null;
  schedulePersist();
  if (added > 0) {
    broadcastOverviewToClients();
  }
  return { added };
}

async function syncNumbersFromIvasms(): Promise<{ synced: number; error?: string }> {
  let page = 1;
  let lastPage = 1;
  let synced = 0;
  // Cap at 5 pages per manual sync to stay well inside 10 req/min limit
  while (page <= Math.min(lastPage, 5)) {
    const result = await callIvasmsGet("/numbers", { per_page: 100, page });
    if (!result.ok) {
      return { synced, error: result.error };
    }
    const items = Array.isArray(result.data?.data) ? (result.data.data as Record<string, unknown>[]) : [];
    for (const item of items) {
      if (upsertNumber(item)) synced += 1;
    }
    const pagination = (result.data?.pagination || {}) as Record<string, unknown>;
    lastPage = Number(pagination.last_page) || 1;
    page += 1;
  }
  store.ivasmsSettings.lastSyncAt = new Date().toISOString();
  store.ivasmsSettings.lastSyncStatus = "ok";
  store.ivasmsSettings.lastError = null;
  schedulePersist();
  pushActivity({
    type: "system",
    title: "Numbers synced from IVASMS",
    detail: `Synchronized ${synced} assigned numbers`,
  });
  return { synced };
}

async function syncStatisticsFromIvasms(
  startDateInput?: string,
  endDateInput?: string
): Promise<{ ok: boolean; snapshot?: IvasmsStatisticsSnapshot; error?: string }> {
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 14 * 86400 * 1000).toISOString().slice(0, 10);
  const startDate = startDateInput && dateRegex.test(startDateInput) ? startDateInput : weekAgo;
  const endDate = endDateInput && dateRegex.test(endDateInput) ? endDateInput : today;

  const result = await callIvasmsGet("/statistics", {
    start_date: startDate,
    end_date: endDate,
  });
  if (!result.ok || !result.data) {
    return { ok: false, error: result.error || "Statistics sync failed" };
  }

  const rawSummary = (result.data.summary || {}) as Record<string, unknown>;
  const rawEarnings = (rawSummary.earnings || {}) as Record<string, unknown>;
  const rawPeriod = (result.data.period || {}) as Record<string, unknown>;
  const rawBreakdown = Array.isArray(result.data.breakdown)
    ? (result.data.breakdown as Record<string, unknown>[])
    : [];
  const rawTop = Array.isArray(result.data.top_numbers)
    ? (result.data.top_numbers as Record<string, unknown>[])
    : [];

  const snapshot: IvasmsStatisticsSnapshot = {
    syncedAt: new Date().toISOString(),
    period: {
      startDate: String(rawPeriod.start_date || startDate),
      endDate: String(rawPeriod.end_date || endDate),
      groupBy: String(rawPeriod.group_by || "day"),
    },
    summary: {
      totalMessages: Number(rawSummary.total_messages) || 0,
      a2pMessages: Number(rawSummary.a2p_messages) || 0,
      p2pMessages: Number(rawSummary.p2p_messages) || 0,
      earningsUsd: roundMoney(Number(rawEarnings.USD) || 0),
    },
    breakdown: rawBreakdown.map((row) => {
      const e = (row.earnings || {}) as Record<string, unknown>;
      return {
        period: String(row.period || ""),
        messages: Number(row.messages) || 0,
        a2pMessages: Number(row.a2p_messages) || 0,
        p2pMessages: Number(row.p2p_messages) || 0,
        earningsUsd: roundMoney(Number(e.USD) || 0),
      };
    }),
    topNumbers: rawTop.map((row) => {
      const e = (row.earnings || {}) as Record<string, unknown>;
      return {
        number: String(row.number || ""),
        range_name: String(row.range_name || ""),
        messages: Number(row.messages) || 0,
        earningsUsd: roundMoney(Number(e.USD) || 0),
      };
    }),
  };

  store.ivasmsStatistics = snapshot;
  if (snapshot.summary.earningsUsd > 0) {
    store.dailyEarningsUsd = Math.max(store.dailyEarningsUsd, snapshot.summary.earningsUsd);
  }
  store.ivasmsSettings.lastSyncAt = new Date().toISOString();
  schedulePersist();
  pushActivity({
    type: "system",
    title: "Statistics synced from IVASMS",
    detail: `${snapshot.summary.totalMessages} msgs (${snapshot.period.startDate} to ${snapshot.period.endDate})`,
  });
  return { ok: true, snapshot };
}

function buildReportsData(forUser: StoredUser) {
  const scopedMessages = filterMessagesForUser(forUser, store.messages);
  const scopedNumbers = filterNumbersForUser(forUser, store.numbers);

  let a2pMessages = 0;
  let p2pMessages = 0;
  let deliveredCount = 0;
  const sourceCounts = new Map<string, number>();
  const dailyMap = new Map<string, { total: number; a2p: number; p2p: number; earningsUsd: number }>();

  const rangeMap = new Map<
    string,
    {
      numberSet: Set<string>;
      messageCount: number;
      otpCount: number;
      upstreamRateSum: number;
      rateCount: number;
      upstreamValueUsd: number;
    }
  >();

  for (const n of scopedNumbers) {
    const key = (n.range_name || "Unassigned").trim();
    if (!rangeMap.has(key)) {
      rangeMap.set(key, {
        numberSet: new Set<string>(),
        messageCount: 0,
        otpCount: 0,
        upstreamRateSum: 0,
        rateCount: 0,
        upstreamValueUsd: 0,
      });
    }
    const r = rangeMap.get(key)!;
    r.numberSet.add(n.number);
    if (Number(n.a2p_rate) > 0) {
      r.upstreamRateSum += Number(n.a2p_rate);
      r.rateCount += 1;
    }
  }

  for (const m of scopedMessages) {
    const typeLower = (m.type || "a2p").toLowerCase();
    const isP2p = typeLower === "p2p";
    if (isP2p) p2pMessages += 1;
    else a2pMessages += 1;

    if ((m.status || "").toLowerCase() === "delivered") deliveredCount += 1;

    const src = m.source || "Unknown";
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);

    const day = (m.received_at || "").slice(0, 10) || "unknown";
    const dPrev = dailyMap.get(day) || { total: 0, a2p: 0, p2p: 0, earningsUsd: 0 };
    dPrev.total += 1;
    if (isP2p) dPrev.p2p += 1;
    else dPrev.a2p += 1;
    dPrev.earningsUsd = roundMoney(dPrev.earningsUsd + (Number(m.rate) || 0));
    dailyMap.set(day, dPrev);

    const rKey = (m.range_name || "Unassigned").trim();
    if (!rangeMap.has(rKey)) {
      rangeMap.set(rKey, {
        numberSet: new Set<string>(),
        messageCount: 0,
        otpCount: 0,
        upstreamRateSum: 0,
        rateCount: 0,
        upstreamValueUsd: 0,
      });
    }
    const r = rangeMap.get(rKey)!;
    r.numberSet.add(m.number);
    r.messageCount += 1;
    if (m.otpCode) r.otpCount += 1;
    if (Number(m.rate) > 0) {
      r.upstreamRateSum += Number(m.rate);
      r.rateCount += 1;
      r.upstreamValueUsd += Number(m.rate);
    }
  }

  const rangeProfit = Array.from(rangeMap.entries())
    .map(([rangeName, stats]) => {
      const avgUpstreamRate = stats.rateCount > 0 ? roundMoney(stats.upstreamRateSum / stats.rateCount) : 0;
      const rule = findRangePricingRule(rangeName);
      const sellPricePerOtpUsd = rule
        ? roundMoney(rule.sellPricePerOtpUsd)
        : roundMoney(store.billingSettings.defaultOtpCostUsd);
      const upstreamValueUsd = roundMoney(stats.upstreamValueUsd);
      const projectedSellUsd = roundMoney(stats.otpCount * sellPricePerOtpUsd);
      const projectedProfitUsd = roundMoney(projectedSellUsd - upstreamValueUsd);
      const isAdminReport = forUser.role === "admin";
      return {
        rangeName,
        numberCount: stats.numberSet.size,
        messageCount: stats.messageCount,
        otpCount: stats.otpCount,
        avgUpstreamRate: isAdminReport ? avgUpstreamRate : 0,
        sellPricePerOtpUsd: isAdminReport ? sellPricePerOtpUsd : 0,
        upstreamValueUsd: isAdminReport ? upstreamValueUsd : 0,
        projectedSellUsd: isAdminReport ? projectedSellUsd : 0,
        projectedProfitUsd: isAdminReport ? projectedProfitUsd : 0,
      };
    })
    .sort((a, b) => b.messageCount - a.messageCount || b.numberCount - a.numberCount);

  return {
    ivasmsStatistics: forUser.role === "admin" ? store.ivasmsStatistics : null,
    localBreakdown: {
      totalMessages: scopedMessages.length,
      a2pMessages,
      p2pMessages,
      deliveredCount,
      sources: Array.from(sourceCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([source, count]) => ({ source, count })),
      daily: Array.from(dailyMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-14)
        .map(([date, val]) => ({ date, ...val })),
    },
    rangeProfit,
    pricingRules: forUser.role === "admin" ? store.rangePricing : [],
    isAdmin: forUser.role === "admin",
    defaultOtpCostUsd: roundMoney(store.billingSettings.defaultOtpCostUsd),
  };
}

// Background polling loop (respects min 15s interval and 429 cooldown)
let pollTimer: NodeJS.Timeout | null = null;
let pollInFlight = false;

function restartPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  const intervalMs = Math.max(15, Number(store.ivasmsSettings.pollingIntervalSec) || 20) * 1000;
  pollTimer = setInterval(async () => {
    if (!store.ivasmsSettings.pollingEnabled || pollInFlight) return;
    if (getEffectiveIvasmsApiKey().source === "none") return;
    if (store.ivasmsSettings.cooldownUntil > Date.now()) return;
    pollInFlight = true;
    try {
      await syncMessagesFromIvasms();
    } finally {
      pollInFlight = false;
    }
  }, intervalMs);
}

restartPoller();

// Background OTP & API log auto-expiry cleanup + idle number auto-reclaim + range health monitor
setInterval(() => {
  try {
    runAutoExpiryCleanup(false);
    runAutoReclaim(false);
    void runRangeAlertCheck(false);
  } catch {
    // ignore background cleanup error
  }
}, 60 * 1000);

// ---------------------------------------------------------------------------
// Auth & Rate-Limit Middlewares
// ---------------------------------------------------------------------------

function extractBearer(req: Request): string {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  const xApiKey = req.headers["x-api-key"];
  if (typeof xApiKey === "string" && xApiKey.trim()) return xApiKey.trim();
  return "";
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Sign in required." } });
    return;
  }
  const user = store.users.find((u) => u.id === session.userId);
  if (!user) {
    res.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Account not found." } });
    return;
  }
  if (user.banned) {
    res.status(403).json({ success: false, error: { code: "ACCOUNT_BANNED", message: "This account is suspended." } });
    return;
  }
  req.authUser = user;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.authUser?.role !== "admin") {
      res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Admin access required." } });
      return;
    }
    next();
  });
}

function requireUserApiKey(req: Request, res: Response, next: NextFunction): void {
  const apiKey = extractBearer(req);
  if (!apiKey) {
    res.status(401).json({
      success: false,
      error: { code: "MISSING_API_KEY", message: "Provide Authorization: Bearer <your_api_key> or X-API-Key header." },
    });
    return;
  }
  const keyHash = sha256Hex(apiKey);
  const user = store.users.find((u) => u.apiKeyHash && u.apiKeyHash === keyHash);
  if (!user) {
    res.status(401).json({
      success: false,
      error: { code: "INVALID_API_KEY", message: "Invalid or revoked API key." },
    });
    return;
  }
  if (user.banned) {
    recordUserApiUsage(user, req.path, 403, 0);
    recordDetailedApiLog({ user, req, statusCode: 403, otpsReturned: 0, errorCode: "ACCOUNT_BANNED" });
    res.status(403).json({
      success: false,
      error: { code: "ACCOUNT_BANNED", message: "This account has been suspended." },
    });
    return;
  }

  // Per-user sliding 60s window rate limiter
  const now = Date.now();
  const limit = Math.max(1, Number(user.rateLimitPerMin) || 30);
  const windowStart = now - 60 * 1000;
  const recent = (apiRateWindows.get(user.id) || []).filter((t) => t >= windowStart);
  if (recent.length >= limit) {
    const oldest = recent[0] || now;
    const retryAfter = Math.max(1, Math.ceil((oldest + 60 * 1000 - now) / 1000));
    apiRateWindows.set(user.id, recent);
    res.setHeader("Retry-After", String(retryAfter));
    recordUserApiUsage(user, req.path, 429, 0);
    recordDetailedApiLog({ user, req, statusCode: 429, otpsReturned: 0, errorCode: "RATE_LIMIT_EXCEEDED" });
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: `Rate limit of ${limit} requests per minute exceeded. Retry after ${retryAfter} seconds.`,
        retry_after: retryAfter,
      },
    });
    return;
  }
  recent.push(now);
  apiRateWindows.set(user.id, recent);
  req.authUser = user;
  next();
}

function checkLoginThrottle(ip: string): boolean {
  const now = Date.now();
  const windowStart = now - 5 * 60 * 1000;
  const list = (loginAttempts.get(ip) || []).filter((t) => t >= windowStart);
  if (list.length >= 15) return false;
  list.push(now);
  loginAttempts.set(ip, list);
  return true;
}

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------

const app = express();
app.set("trust proxy", true);

// Capture raw body strictly for webhook HMAC verification; skip 1mb limit only for admin backup import
const defaultJsonParser = express.json({
  limit: "1mb",
  verify: (req, _res, buf) => {
    (req as Request).rawBody = buf;
  },
});
app.use((req, res, next) => {
  if (req.path === "/api/admin/backup/import") {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

// Basic security headers (no X-Frame-Options so AI Studio preview iframe works)
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// ---------------------------------------------------------------------------
// Webhook Route (IVASMS HMAC-SHA256 Verified)
// ---------------------------------------------------------------------------

app.post("/api/webhooks/ivasms", (req: Request, res: Response) => {
  const { secret } = getEffectiveWebhookSecret();
  const rawBuf = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), "utf8");
  const tsHeader = String(req.headers["x-ivas-timestamp"] || "");
  const sigHeader = String(req.headers["x-ivas-signature"] || "");
  const eventName = String(req.headers["x-ivas-event"] || req.body?.event || "unknown");
  const deliveryId = String(req.headers["x-ivas-delivery"] || req.body?.id || crypto.randomUUID());

  if (!secret) {
    res.status(503).json({
      success: false,
      error: { code: "WEBHOOK_NOT_CONFIGURED", message: "Webhook secret is not configured on the server." },
    });
    return;
  }

  const tsNum = Number(tsHeader);
  const nowSec = Math.floor(Date.now() / 1000);
  const tsValid = Number.isFinite(tsNum) && Math.abs(nowSec - tsNum) <= 300;
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${tsHeader}.`)
      .update(rawBuf)
      .digest("hex");

  const sigBuf = Buffer.from(sigHeader);
  const expBuf = Buffer.from(expected);
  const signatureValid = tsValid && sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

  const logEntry: WebhookLogEntry = {
    id: `wh_${crypto.randomUUID().slice(0, 10)}`,
    event: eventName,
    deliveryId,
    signatureValid,
    statusCode: signatureValid ? 200 : 401,
    summary: "",
    receivedAt: new Date().toISOString(),
  };

  if (!signatureValid) {
    logEntry.summary = tsValid ? "Rejected: invalid HMAC signature" : "Rejected: stale timestamp";
    store.webhookLogs.unshift(logEntry);
    store.webhookLogs = store.webhookLogs.slice(0, MAX_WEBHOOK_LOGS);
    schedulePersist();
    res.status(401).json({ success: false, error: { code: "INVALID_SIGNATURE", message: "Signature check failed." } });
    return;
  }

  const data = (req.body?.data || {}) as Record<string, unknown>;
  if (eventName === "message.received") {
    const inserted = upsertMessage(data, "webhook");
    logEntry.summary = inserted
      ? `Stored OTP message from ${inserted.source} on ${inserted.number}`
      : `Duplicate message skipped (${String(data.number || "")})`;
    if (inserted) {
      broadcastMessageEvent(inserted);
      dispatchOtpAlerts(inserted);
      pushActivity({
        type: "otp",
        title: `Live OTP from ${inserted.source}`,
        detail: inserted.otpCode
          ? `Code ${inserted.otpCode} on ${inserted.number}`
          : `New SMS on ${inserted.number}`,
        source: inserted.source,
        number: inserted.number,
      });
    }
  } else if (eventName === "number.assigned") {
    const num = upsertNumber(data);
    logEntry.summary = num ? `Assigned number ${num.number} (${num.range_name})` : "Ignored invalid number event";
    if (num) {
      broadcastEvent("number", num);
      pushActivity({
        type: "webhook",
        title: "New number assigned",
        detail: `${num.number} · ${num.range_name}`,
        number: num.number,
      });
    }
  } else if (eventName === "statistics.daily") {
    const earnings = (data.earnings || {}) as Record<string, unknown>;
    const usd = Number(earnings.USD);
    if (Number.isFinite(usd) && usd >= 0) {
      store.dailyEarningsUsd = usd;
    }
    logEntry.summary = `Daily summary for ${String(data.date || "")}: ${String(data.messages || 0)} messages`;
    pushActivity({
      type: "webhook",
      title: "Daily statistics updated",
      detail: logEntry.summary,
    });
  } else {
    logEntry.summary = `Event acknowledged: ${eventName}`;
  }

  store.webhookLogs.unshift(logEntry);
  store.webhookLogs = store.webhookLogs.slice(0, MAX_WEBHOOK_LOGS);
  schedulePersist();
  broadcastEvent("webhook", logEntry, true);
  broadcastOverviewToClients();
  res.status(200).json({ success: true });
});

// ---------------------------------------------------------------------------
// Auth Routes
// ---------------------------------------------------------------------------

app.get("/api/auth/setup-status", (_req: Request, res: Response) => {
  const hasAdmin = store.users.some((u) => u.role === "admin");
  res.json({
    adminClaimRequired: !hasAdmin && !isEnvAdminConfigured(),
    envAdminConfigured: isEnvAdminConfigured(),
  });
});

app.post("/api/auth/claim-admin", (req: Request, res: Response) => {
  const hasAdmin = store.users.some((u) => u.role === "admin");
  if (hasAdmin || isEnvAdminConfigured()) {
    res.status(409).json({
      success: false,
      error: { code: "ALREADY_INITIALIZED", message: "Administrator account is already configured." },
    });
    return;
  }

  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_USERNAME", message: "Username must be 3–32 characters (letters, numbers, . _ -)." },
    });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_PASSWORD", message: "Password must be at least 6 characters." },
    });
    return;
  }

  const { salt, hash } = hashPassword(password);
  const key = generateUserApiKey();
  const adminUser: StoredUser = {
    id: `usr_${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName: "Administrator",
    email: String(req.body?.email || "").trim().slice(0, 120),
    role: "admin",
    passwordSalt: salt,
    passwordHash: hash,
    banned: false,
    rateLimitPerMin: 120,
    notes: "Primary administrator",
    apiKeyHash: key.hash,
    apiKeyPrefix: key.prefix,
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    lifetimeRequests: 0,
    lifetimeOtps: 0,
    balanceUsd: 0,
    totalDepositedUsd: 0,
    totalSpentUsd: 0,
    customOtpCostUsd: null,
    billedMessageIds: [],
    allocationMode: "all",
    allowedRanges: [],
    allowedNumbers: [],
    isReseller: false,
    parentResellerId: null,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorPendingSecret: null,
    alertSettings: defaultAlertSettings(),
  };
  store.users.unshift(adminUser);
  persistStoreImmediate();

  const token = signSessionToken({ userId: adminUser.id, role: "admin", exp: Date.now() + SESSION_TTL_MS });
  pushActivity({
    type: "system",
    title: "Administrator account created",
    detail: `Initial admin "${username}" completed setup`,
  });

  res.status(201).json({
    success: true,
    token,
    apiKey: key.plainKey,
    user: toPublicUser(adminUser),
  });
});

app.post("/api/auth/register", (req: Request, res: Response) => {
  const ip = req.ip || "unknown";
  if (!checkLoginThrottle(ip)) {
    res.status(429).json({
      success: false,
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many attempts. Please wait a few minutes." },
    });
    return;
  }

  const name = String(req.body?.name || req.body?.displayName || "").trim().slice(0, 60);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body?.password || "");
  const providedUsername = String(req.body?.username || "").trim();

  if (name.length < 2) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_NAME", message: "Please enter your name (at least 2 characters)." },
    });
    return;
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(email)) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_EMAIL", message: "Please enter a valid email address." },
    });
    return;
  }

  if (password.length < 6 || password.length > 128) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_PASSWORD", message: "Password must be at least 6 characters." },
    });
    return;
  }

  if (store.users.some((u) => u.email && u.email.toLowerCase() === email)) {
    res.status(409).json({
      success: false,
      error: { code: "EMAIL_EXISTS", message: "That email address is already registered." },
    });
    return;
  }

  let username = providedUsername;
  if (!username) {
    const baseSlug =
      email
        .split("@")[0]
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, 22) || "user";
    const safeBase = baseSlug.length >= 3 ? baseSlug : `${baseSlug}usr`;
    username = safeBase;
    let suffix = 1;
    while (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      username = `${safeBase.slice(0, 26)}${suffix}`;
      suffix += 1;
    }
  } else {
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_USERNAME", message: "Username must be 3–32 characters (letters, numbers, . _ -)." },
      });
      return;
    }
    if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({
        success: false,
        error: { code: "USERNAME_EXISTS", message: "That username is already registered." },
      });
      return;
    }
  }

  const { salt, hash } = hashPassword(password);
  const key = generateUserApiKey();
  const newUser: StoredUser = {
    id: `usr_${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName: name,
    email,
    role: "user",
    passwordSalt: salt,
    passwordHash: hash,
    banned: false,
    rateLimitPerMin: 30,
    notes: "",
    apiKeyHash: key.hash,
    apiKeyPrefix: key.prefix,
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    lifetimeRequests: 0,
    lifetimeOtps: 0,
    balanceUsd: 0,
    totalDepositedUsd: 0,
    totalSpentUsd: 0,
    customOtpCostUsd: null,
    billedMessageIds: [],
    allocationMode: "restricted",
    allowedRanges: [],
    allowedNumbers: [],
    isReseller: false,
    parentResellerId: null,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorPendingSecret: null,
    alertSettings: defaultAlertSettings(),
  };
  store.users.push(newUser);
  persistStoreImmediate();

  const token = signSessionToken({ userId: newUser.id, role: "user", exp: Date.now() + SESSION_TTL_MS });
  pushActivity({
    type: "system",
    title: "New user registered",
    detail: `User "${name}" (${email}) joined the panel`,
  });

  res.status(201).json({
    success: true,
    token,
    apiKey: key.plainKey,
    user: toPublicUser(newUser),
  });
});

app.post("/api/auth/login", (req: Request, res: Response) => {
  const ip = req.ip || "unknown";
  if (!checkLoginThrottle(ip)) {
    res.status(429).json({
      success: false,
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many login attempts. Try again shortly." },
    });
    return;
  }

  const identifier = String(req.body?.email || req.body?.identifier || req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!identifier || !password) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_INPUT", message: "Email and password are required." },
    });
    return;
  }

  const user = store.users.find(
    (u) =>
      (u.email && u.email.toLowerCase() === identifier) ||
      u.username.toLowerCase() === identifier
  );
  if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({
      success: false,
      error: { code: "INVALID_CREDENTIALS", message: "Incorrect email or password." },
    });
    return;
  }
  if (user.banned) {
    res.status(403).json({
      success: false,
      error: { code: "ACCOUNT_BANNED", message: "This account has been suspended." },
    });
    return;
  }

  if (user.twoFactorEnabled && user.twoFactorSecret) {
    const tempToken = signTemp2faToken(user.id);
    res.json({
      success: true,
      requiresTwoFactor: true,
      tempToken,
    });
    return;
  }

  user.lastActiveAt = new Date().toISOString();
  schedulePersist();
  const token = signSessionToken({ userId: user.id, role: user.role, exp: Date.now() + SESSION_TTL_MS });
  res.json({ success: true, token, user: toPublicUser(user) });
});

app.post("/api/auth/2fa/verify-login", (req: Request, res: Response) => {
  const ip = req.ip || "unknown";
  if (!checkLoginThrottle(ip)) {
    res.status(429).json({
      success: false,
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many attempts. Try again shortly." },
    });
    return;
  }
  const tempToken = String(req.body?.tempToken || "");
  const code = String(req.body?.code || "");
  const userId = verifyTemp2faToken(tempToken);
  if (!userId) {
    res.status(401).json({
      success: false,
      error: { code: "EXPIRED_2FA", message: "Verification session expired. Please sign in again." },
    });
    return;
  }
  const user = store.users.find((u) => u.id === userId);
  if (!user || user.banned || !user.twoFactorEnabled || !user.twoFactorSecret) {
    res.status(401).json({
      success: false,
      error: { code: "INVALID_2FA", message: "Invalid verification request." },
    });
    return;
  }
  if (!verifyTotpCode(user.twoFactorSecret, code)) {
    res.status(401).json({
      success: false,
      error: { code: "INVALID_CODE", message: "Incorrect 6-digit verification code." },
    });
    return;
  }
  user.lastActiveAt = new Date().toISOString();
  schedulePersist();
  const token = signSessionToken({ userId: user.id, role: user.role, exp: Date.now() + SESSION_TTL_MS });
  res.json({ success: true, token, user: toPublicUser(user) });
});

app.post("/api/auth/2fa/setup", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const secret = generateTotpSecret();
  user.twoFactorPendingSecret = secret;
  persistStoreImmediate();
  res.json({
    success: true,
    secret,
    otpauthUri: buildOtpAuthUri(user.email || user.username, secret),
  });
});

app.post("/api/auth/2fa/enable", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const code = String(req.body?.code || "");
  if (!user.twoFactorPendingSecret) {
    res.status(400).json({
      success: false,
      error: { code: "NO_PENDING_2FA", message: "Start 2FA setup first." },
    });
    return;
  }
  if (!verifyTotpCode(user.twoFactorPendingSecret, code)) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_CODE", message: "Incorrect 6-digit code. Check your authenticator app time." },
    });
    return;
  }
  user.twoFactorSecret = user.twoFactorPendingSecret;
  user.twoFactorPendingSecret = null;
  user.twoFactorEnabled = true;
  persistStoreImmediate();
  res.json({ success: true, user: toPublicUser(user) });
});

app.post("/api/auth/2fa/disable", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const password = String(req.body?.password || "");
  const code = String(req.body?.code || "");
  if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({
      success: false,
      error: { code: "INVALID_PASSWORD", message: "Incorrect account password." },
    });
    return;
  }
  if (user.twoFactorEnabled && user.twoFactorSecret && code && !verifyTotpCode(user.twoFactorSecret, code)) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_CODE", message: "Incorrect 6-digit code." },
    });
    return;
  }
  user.twoFactorEnabled = false;
  user.twoFactorSecret = null;
  user.twoFactorPendingSecret = null;
  persistStoreImmediate();
  res.json({ success: true, user: toPublicUser(user) });
});

app.get("/api/auth/me", requireAuth, (req: Request, res: Response) => {
  res.json({ success: true, user: toPublicUser(req.authUser!) });
});

app.post("/api/auth/regenerate-key", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const key = generateUserApiKey();
  user.apiKeyHash = key.hash;
  user.apiKeyPrefix = key.prefix;
  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: "API key regenerated",
    detail: `User "${user.username}" rotated their API key`,
  });
  res.json({ success: true, apiKey: key.plainKey, user: toPublicUser(user) });
});

app.post("/api/auth/sse-ticket", requireAuth, (req: Request, res: Response) => {
  const ticket = crypto.randomBytes(18).toString("base64url");
  sseTickets.set(ticket, {
    userId: req.authUser!.id,
    role: req.authUser!.role,
    exp: Date.now() + 30 * 1000,
  });
  res.json({ success: true, ticket });
});

// ---------------------------------------------------------------------------
// Real-Time Server-Sent Events Stream
// ---------------------------------------------------------------------------

app.get("/api/stream", (req: Request, res: Response) => {
  const ticket = String(req.query.ticket || "");
  const entry = sseTickets.get(ticket);
  sseTickets.delete(ticket);

  if (!entry || Date.now() > entry.exp) {
    res.status(401).json({ success: false, error: { code: "INVALID_TICKET", message: "SSE ticket invalid or expired." } });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const clientId = crypto.randomUUID();
  sseClients.set(clientId, { id: clientId, res, userId: entry.userId, role: entry.role });
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(clientId);
    }
  }, 20000);

  req.on("close", () => {
    clearInterval(keepAlive);
    sseClients.delete(clientId);
  });
});

// ---------------------------------------------------------------------------
// Dashboard Routes (Authenticated Users & Admin)
// ---------------------------------------------------------------------------

app.get("/api/dashboard/overview", requireAuth, (req: Request, res: Response) => {
  res.json({ success: true, ...buildOverviewData(req.authUser!) });
});

function enrichNumbersWithUserMeta(user: StoredUser, list: NumberRecord[]) {
  const metaMap = user.numberMeta || {};
  const otpCounts = new Map<string, number>();
  const latestOtp = new Map<string, number>();
  for (const m of store.messages) {
    if (!m.otpCode) continue;
    const d = normalizeDigits(m.number) || m.number;
    otpCounts.set(d, (otpCounts.get(d) || 0) + 1);
    const ts = Date.parse(m.received_at);
    if (!Number.isNaN(ts) && ts > (latestOtp.get(d) || 0)) {
      latestOtp.set(d, ts);
    }
  }
  const reclaimEnabled = Boolean(store.retentionSettings.autoReclaimEnabled && user.role !== "admin");
  const reclaimHours = Math.max(1, Number(store.retentionSettings.autoReclaimHours) || 24);
  const reclaimWindowMs = reclaimHours * 60 * 60 * 1000;
  const fallbackIso = user.lastActiveAt || user.createdAt;
  const now = Date.now();

  return list.map((n) => {
    const digits = normalizeDigits(n.number) || n.number;
    const meta = metaMap[digits];
    const assignedIso = user.assignedNumberAt?.[digits] || fallbackIso;
    const assignedMs = Date.parse(assignedIso);
    const lastOtpMs = latestOtp.get(digits) || 0;

    let reclaimAt: string | null = null;
    let reclaimRemainingMs: number | null = null;
    let reclaimProtected = false;
    if (reclaimEnabled && !Number.isNaN(assignedMs)) {
      if (lastOtpMs >= assignedMs) {
        reclaimProtected = true;
      } else {
        const atMs = assignedMs + reclaimWindowMs;
        reclaimAt = new Date(atMs).toISOString();
        reclaimRemainingMs = Math.max(0, atMs - now);
      }
    }

    return {
      ...n,
      otp_count: otpCounts.get(digits) || 0,
      last_otp_at: lastOtpMs > 0 ? new Date(lastOtpMs).toISOString() : null,
      tag: meta?.tag || "",
      note: meta?.note || "",
      flagged: Boolean(meta?.flagged),
      flagReason: meta?.flagReason || "",
      flaggedAt: meta?.flaggedAt || null,
      reclaimAt,
      reclaimRemainingMs,
      reclaimProtected,
    };
  });
}

function getUserAvailableTags(user: StoredUser): string[] {
  const tags = new Set<string>();
  const metaMap = user.numberMeta || {};
  for (const m of Object.values(metaMap)) {
    if (m?.tag && m.tag.trim()) tags.add(m.tag.trim());
  }
  return Array.from(tags).sort((a, b) => a.localeCompare(b));
}

function filterEnrichedNumbers(
  user: StoredUser,
  opts: { search?: string; tag?: string; flaggedOnly?: boolean }
) {
  const search = (opts.search || "").trim().toLowerCase();
  const tag = (opts.tag || "").trim().toLowerCase();
  const flaggedOnly = Boolean(opts.flaggedOnly);
  const enriched = enrichNumbersWithUserMeta(user, filterNumbersForUser(user, store.numbers));
  return enriched.filter((n) => {
    if (search) {
      const hay = `${n.number} ${n.range_name} ${n.tag || ""} ${n.note || ""} ${n.flagReason || ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    if (tag && (n.tag || "").toLowerCase() !== tag) return false;
    if (flaggedOnly && !n.flagged) return false;
    return true;
  });
}

function applyUserNumberMetaUpdate(
  user: StoredUser,
  input: {
    number: string;
    rangeName?: string;
    tag?: string;
    note?: string;
    flagged?: boolean;
    flagReason?: string;
  }
):
  | { ok: true; number: string; meta: UserNumberMeta; availableTags: string[] }
  | { ok: false; status: number; code: string; message: string } {
  const rawNumber = String(input.number || "").trim();
  const digits = normalizeDigits(rawNumber);
  if (!digits) {
    return { ok: false, status: 400, code: "INVALID_NUMBER", message: "Valid phone number is required." };
  }

  const matched = store.numbers.find((n) => (normalizeDigits(n.number) || n.number) === digits);
  const rangeName = matched?.range_name || String(input.rangeName || "").trim() || "General";
  if (!canUserAccessNumber(user, matched?.number || rawNumber, rangeName)) {
    return { ok: false, status: 403, code: "FORBIDDEN", message: "You do not have access to this number." };
  }

  if (!user.numberMeta) user.numberMeta = {};
  const existing = user.numberMeta[digits] || { updatedAt: new Date().toISOString() };
  const nowIso = new Date().toISOString();

  const nextTag = input.tag !== undefined ? String(input.tag || "").trim().slice(0, 40) : existing.tag || "";
  const nextNote = input.note !== undefined ? String(input.note || "").trim().slice(0, 240) : existing.note || "";
  const nextFlagged = typeof input.flagged === "boolean" ? input.flagged : Boolean(existing.flagged);
  const nextReason =
    input.flagReason !== undefined
      ? String(input.flagReason || "").trim().slice(0, 120)
      : existing.flagReason || "";

  const updatedMeta: UserNumberMeta = {
    tag: nextTag,
    note: nextNote,
    flagged: nextFlagged,
    flagReason: nextFlagged ? nextReason || "Not receiving OTP" : "",
    flaggedAt: nextFlagged ? existing.flaggedAt || nowIso : null,
    updatedAt: nowIso,
  };

  if (!updatedMeta.tag && !updatedMeta.note && !updatedMeta.flagged) {
    delete user.numberMeta[digits];
  } else {
    user.numberMeta[digits] = updatedMeta;
  }

  const pendingIdx = store.numberReports.findIndex(
    (r) => r.userId === user.id && normalizeDigits(r.number) === digits && r.status === "pending"
  );
  const cleanNum = matched?.number || rawNumber;
  if (nextFlagged) {
    if (pendingIdx >= 0) {
      store.numberReports[pendingIdx].reason = updatedMeta.flagReason || "Not receiving OTP";
      store.numberReports[pendingIdx].note = updatedMeta.note || "";
    } else {
      store.numberReports.unshift({
        id: `nrep_${crypto.randomUUID().slice(0, 10)}`,
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        number: cleanNum,
        rangeName,
        reason: updatedMeta.flagReason || "Not receiving OTP",
        note: updatedMeta.note || "",
        status: "pending",
        adminNote: "",
        reviewedBy: null,
        reviewedAt: null,
        createdAt: nowIso,
      });
      if (store.numberReports.length > 1000) {
        store.numberReports = store.numberReports.slice(0, 1000);
      }
      pushActivity({
        type: "system",
        title: "Bad number reported",
        detail: `${user.username} flagged ${cleanNum} (${rangeName}): ${updatedMeta.flagReason || "Not receiving OTP"}`,
      });
    }
  } else if (pendingIdx >= 0) {
    store.numberReports.splice(pendingIdx, 1);
  }

  persistStoreImmediate();
  return {
    ok: true,
    number: cleanNum,
    meta: updatedMeta,
    availableTags: getUserAvailableTags(user),
  };
}

function getUserRangeCounts(user: StoredUser): Array<{ rangeName: string; count: number }> {
  const counts = new Map<string, { name: string; count: number }>();
  const nums = filterNumbersForUser(user, store.numbers);
  for (const n of nums) {
    const clean = String(n.range_name || "General").trim() || "General";
    const key = clean.toLowerCase();
    const prev = counts.get(key);
    if (prev) prev.count += 1;
    else counts.set(key, { name: clean, count: 1 });
  }
  return Array.from(counts.values())
    .map((v) => ({ rangeName: v.name, count: v.count }))
    .sort((a, b) => b.count - a.count || a.rangeName.localeCompare(b.rangeName));
}

function getNumberRangeMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const n of store.numbers) {
    const d = normalizeDigits(n.number) || n.number.trim();
    if (d) map.set(d, String(n.range_name || "General").trim() || "General");
  }
  return map;
}

app.get("/api/dashboard/numbers", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const search = String(req.query.search || "").trim();
  const tag = String(req.query.tag || "").trim();
  const rangeFilter = String(req.query.range || "").trim().toLowerCase();
  const flaggedOnly = req.query.flagged === "1" || req.query.flagged === "true";
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 25));

  let filtered = filterEnrichedNumbers(user, { search, tag, flaggedOnly });
  if (rangeFilter) {
    filtered = filtered.filter(
      (n) => (String(n.range_name || "General").trim().toLowerCase() || "general") === rangeFilter
    );
  }
  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const slice = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  res.json({
    success: true,
    data: slice,
    availableTags: getUserAvailableTags(user),
    availableRanges: getUserRangeCounts(user),
    flaggedCount: enrichNumbersWithUserMeta(user, filterNumbersForUser(user, store.numbers)).filter((n) => n.flagged).length,
    autoReclaimEnabled: Boolean(store.retentionSettings.autoReclaimEnabled),
    autoReclaimHours: Number(store.retentionSettings.autoReclaimHours) || 24,
    allocation: {
      mode: user.allocationMode,
      allowedRanges: user.allowedRanges,
      allowedNumbers: user.allowedNumbers,
    },
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

// User: Return selected numbers and/or ranges back to the free pool (own account only)
app.post("/api/dashboard/numbers/return", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  if (user.allocationMode !== "restricted" && user.allowedNumbers.length === 0 && user.allowedRanges.length === 0) {
    res.status(400).json({
      success: false,
      error: {
        code: "NOT_ASSIGNED_INDIVIDUALLY",
        message: "Accounts with unrestricted pool access do not have individually assigned numbers to return.",
      },
    });
    return;
  }

  const rawNumbers = Array.isArray(req.body?.numbers) ? req.body.numbers : [];
  const rawRanges: string[] = [];
  if (typeof req.body?.rangeName === "string" && req.body.rangeName.trim()) {
    rawRanges.push(req.body.rangeName.trim());
  }
  if (Array.isArray(req.body?.ranges)) {
    for (const r of req.body.ranges) {
      const clean = String(r || "").trim();
      if (clean) rawRanges.push(clean);
    }
  }

  const targetDigits = new Set<string>(
    rawNumbers.slice(0, 500).map((n: unknown) => normalizeDigits(String(n || ""))).filter(Boolean)
  );
  const targetRanges = new Set<string>(
    rawRanges.slice(0, 50).map((r) => r.trim().toLowerCase()).filter(Boolean)
  );

  if (targetDigits.size === 0 && targetRanges.size === 0) {
    res.status(400).json({
      success: false,
      error: { code: "EMPTY_SELECTION", message: "Select at least one number or range to return." },
    });
    return;
  }

  const rangeMap = getNumberRangeMap();
  const returnedNumbers: string[] = [];
  const returnedRanges: string[] = [];

  // Remove matching allowedRanges from user
  if (targetRanges.size > 0 && user.allowedRanges.length > 0) {
    const nextRanges: string[] = [];
    for (const r of user.allowedRanges) {
      if (targetRanges.has(r.trim().toLowerCase())) {
        returnedRanges.push(r);
      } else {
        nextRanges.push(r);
      }
    }
    user.allowedRanges = nextRanges;
  }

  // Remove matching allowedNumbers from user
  const nextAllowedNumbers: string[] = [];
  const removedDigitsSet = new Set<string>();
  for (const num of user.allowedNumbers) {
    const d = normalizeDigits(num) || num.trim();
    const numRangeLower = (rangeMap.get(d) || "General").toLowerCase();
    const matchesNumber = targetDigits.has(d);
    const matchesRange = targetRanges.size > 0 && targetRanges.has(numRangeLower);
    if (matchesNumber || matchesRange) {
      returnedNumbers.push(num);
      removedDigitsSet.add(d);
      if (user.assignedNumberAt && d) delete user.assignedNumberAt[d];
      if (user.numberMeta && d) delete user.numberMeta[d];
    } else {
      nextAllowedNumbers.push(num);
    }
  }
  user.allowedNumbers = nextAllowedNumbers;

  if (removedDigitsSet.size === 0 && returnedRanges.length === 0) {
    res.status(404).json({
      success: false,
      error: {
        code: "NOTHING_RETURNED",
        message: "None of the selected numbers or ranges are assigned to your account.",
      },
    });
    return;
  }

  // Clean up any pending self-reports for returned numbers
  if (removedDigitsSet.size > 0) {
    store.numberReports = store.numberReports.filter(
      (r) => !(r.userId === user.id && r.status === "pending" && removedDigitsSet.has(normalizeDigits(r.number) || r.number.trim()))
    );
  }

  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title: "Numbers returned to pool",
    detail: `${user.username} returned ${returnedNumbers.length} number(s)${returnedRanges.length ? ` and ${returnedRanges.length} range(s)` : ""} to the free pool`,
  });

  res.json({
    success: true,
    returnedCount: returnedNumbers.length,
    returnedNumbers,
    returnedRanges,
  });
});

// Admin: View assigned numbers across all users & range summary
app.get("/api/admin/numbers/assigned", requireAdmin, (req: Request, res: Response) => {
  const search = String(req.query.search || "").trim().toLowerCase();
  const rangeFilter = String(req.query.range || "").trim().toLowerCase();
  const userIdFilter = String(req.query.userId || "").trim();
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 50));

  const holdersByDigits = new Map<string, Array<{ userId: string; username: string; displayName: string; assignedAt: string | null }>>();
  const rangeHoldersCount = new Map<string, number>();

  for (const u of store.users) {
    if (u.role === "admin") continue;
    for (const num of u.allowedNumbers) {
      const d = normalizeDigits(num) || num.trim();
      if (!d) continue;
      const list = holdersByDigits.get(d) || [];
      list.push({
        userId: u.id,
        username: u.username,
        displayName: u.displayName,
        assignedAt: u.assignedNumberAt?.[d] || null,
      });
      holdersByDigits.set(d, list);
    }
    for (const r of u.allowedRanges) {
      const key = r.trim().toLowerCase();
      if (key) rangeHoldersCount.set(key, (rangeHoldersCount.get(key) || 0) + 1);
    }
  }

  const otpCountByDigits = new Map<string, number>();
  for (const m of store.messages) {
    if (!m.otpCode) continue;
    const d = normalizeDigits(m.number) || m.number.trim();
    if (d) otpCountByDigits.set(d, (otpCountByDigits.get(d) || 0) + 1);
  }

  const rangeMap = getNumberRangeMap();
  const rangeStatsMap = new Map<string, { rangeName: string; totalCount: number; assignedCount: number; freeCount: number; rangeHolders: number }>();
  const ensureRangeStat = (name: string) => {
    const clean = String(name || "General").trim() || "General";
    const key = clean.toLowerCase();
    let entry = rangeStatsMap.get(key);
    if (!entry) {
      entry = { rangeName: clean, totalCount: 0, assignedCount: 0, freeCount: 0, rangeHolders: rangeHoldersCount.get(key) || 0 };
      rangeStatsMap.set(key, entry);
    }
    return entry;
  };

  const rowsMap = new Map<string, {
    number: string;
    digits: string;
    rangeName: string;
    otpCount: number;
    holders: Array<{ userId: string; username: string; displayName: string; assignedAt: string | null }>;
  }>();

  for (const n of store.numbers) {
    const d = normalizeDigits(n.number) || n.number.trim();
    const rName = String(n.range_name || "General").trim() || "General";
    const stat = ensureRangeStat(rName);
    stat.totalCount += 1;
    const holders = holdersByDigits.get(d) || [];
    if (holders.length > 0) {
      stat.assignedCount += 1;
      rowsMap.set(d, {
        number: n.number,
        digits: d,
        rangeName: rName,
        otpCount: otpCountByDigits.get(d) || 0,
        holders,
      });
    } else {
      stat.freeCount += 1;
    }
  }

  // Include any assigned number not currently present in store.numbers
  for (const [d, holders] of holdersByDigits.entries()) {
    if (!rowsMap.has(d)) {
      const rName = rangeMap.get(d) || "General";
      const stat = ensureRangeStat(rName);
      stat.assignedCount += 1;
      rowsMap.set(d, {
        number: d,
        digits: d,
        rangeName: rName,
        otpCount: otpCountByDigits.get(d) || 0,
        holders,
      });
    }
  }

  const allAssigned = Array.from(rowsMap.values());
  const totalAssignments = allAssigned.reduce((sum, item) => sum + item.holders.length, 0);

  let filtered = allAssigned;
  if (rangeFilter) {
    filtered = filtered.filter((item) => item.rangeName.toLowerCase() === rangeFilter);
  }
  if (userIdFilter) {
    filtered = filtered.filter((item) => item.holders.some((h) => h.userId === userIdFilter));
  }
  if (search) {
    filtered = filtered.filter(
      (item) =>
        item.number.toLowerCase().includes(search) ||
        item.rangeName.toLowerCase().includes(search) ||
        item.holders.some(
          (h) => h.username.toLowerCase().includes(search) || h.displayName.toLowerCase().includes(search)
        )
    );
  }

  filtered.sort((a, b) => a.rangeName.localeCompare(b.rangeName) || a.number.localeCompare(b.number));
  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const slice = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  const ranges = Array.from(rangeStatsMap.values()).sort(
    (a, b) => b.assignedCount - a.assignedCount || a.rangeName.localeCompare(b.rangeName)
  );
  const usersList = store.users
    .filter((u) => u.role !== "admin")
    .map((u) => ({ id: u.id, username: u.username, displayName: u.displayName, assignedCount: u.allowedNumbers.length }));

  res.json({
    success: true,
    data: slice,
    ranges,
    users: usersList,
    summary: {
      totalPool: store.numbers.length,
      assignedUnique: allAssigned.length,
      totalAssignments,
      freePool: Math.max(0, store.numbers.length - allAssigned.length),
    },
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

// Admin: Return selected numbers, ranges, or ALL assigned numbers from ALL users back to the free pool
app.post("/api/admin/numbers/return", requireAdmin, (req: Request, res: Response) => {
  const allAssigned = Boolean(req.body?.allAssigned);
  const rawNumbers = Array.isArray(req.body?.numbers) ? req.body.numbers : [];
  const rawRanges: string[] = [];
  if (typeof req.body?.rangeName === "string" && req.body.rangeName.trim()) {
    rawRanges.push(req.body.rangeName.trim());
  }
  if (Array.isArray(req.body?.ranges)) {
    for (const r of req.body.ranges) {
      const clean = String(r || "").trim();
      if (clean) rawRanges.push(clean);
    }
  }

  const targetDigits = new Set<string>(
    rawNumbers.slice(0, 2000).map((n: unknown) => normalizeDigits(String(n || ""))).filter(Boolean)
  );
  const targetRanges = new Set<string>(
    rawRanges.slice(0, 100).map((r) => r.trim().toLowerCase()).filter(Boolean)
  );

  if (!allAssigned && targetDigits.size === 0 && targetRanges.size === 0) {
    res.status(400).json({
      success: false,
      error: { code: "EMPTY_SELECTION", message: "Select numbers, a range, or choose Return All Assigned." },
    });
    return;
  }

  const rangeMap = getNumberRangeMap();
  const returnedDigitsUnique = new Set<string>();
  const returnedRangesSet = new Set<string>();
  let returnedAssignments = 0;
  let affectedUsers = 0;
  const nowIso = new Date().toISOString();

  for (const u of store.users) {
    if (u.role === "admin") continue;
    let userChanged = false;

    // Remove matching allowedRanges
    if (u.allowedRanges.length > 0 && (allAssigned || targetRanges.size > 0)) {
      const nextRanges: string[] = [];
      for (const r of u.allowedRanges) {
        if (allAssigned || targetRanges.has(r.trim().toLowerCase())) {
          returnedRangesSet.add(r);
          userChanged = true;
        } else {
          nextRanges.push(r);
        }
      }
      u.allowedRanges = nextRanges;
    }

    // Remove matching allowedNumbers
    if (u.allowedNumbers.length > 0) {
      const nextNums: string[] = [];
      for (const num of u.allowedNumbers) {
        const d = normalizeDigits(num) || num.trim();
        const numRangeLower = (rangeMap.get(d) || "General").toLowerCase();
        const matches =
          allAssigned || targetDigits.has(d) || (targetRanges.size > 0 && targetRanges.has(numRangeLower));
        if (matches) {
          returnedAssignments += 1;
          returnedDigitsUnique.add(d);
          if (u.assignedNumberAt && d) delete u.assignedNumberAt[d];
          if (u.numberMeta && d) delete u.numberMeta[d];
          userChanged = true;
        } else {
          nextNums.push(num);
        }
      }
      u.allowedNumbers = nextNums;
    }

    if (userChanged) affectedUsers += 1;
  }

  // Mark pending reports for returned numbers as removed
  if (returnedDigitsUnique.size > 0) {
    for (const r of store.numberReports) {
      const rd = normalizeDigits(r.number) || r.number.trim();
      if (r.status === "pending" && returnedDigitsUnique.has(rd)) {
        r.status = "removed";
        r.adminNote = r.adminNote || "Returned to pool by admin";
        r.reviewedBy = req.authUser!.username;
        r.reviewedAt = nowIso;
      }
    }
  }

  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title: allAssigned ? "All numbers returned to pool" : "Admin returned numbers from all users",
    detail: `Returned ${returnedAssignments} assignment(s) (${returnedDigitsUnique.size} unique number(s)) across ${affectedUsers} user(s) back to the free pool`,
  });

  res.json({
    success: true,
    returnedAssignments,
    returnedNumbersCount: returnedDigitsUnique.size,
    affectedUsers,
    returnedRanges: Array.from(returnedRangesSet),
  });
});

// Helper: extract clean phone digit strings (6-18 digits) from array or pasted TXT/CSV text
function parseBulkPhoneCandidates(input: unknown, maxItems = 5000): {
  valid: string[];
  invalidCount: number;
  truncated: boolean;
} {
  const rawTokens: string[] = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item === null || item === undefined) continue;
      const line = String(item).trim();
      if (line) rawTokens.push(line);
    }
  } else if (typeof input === "string") {
    for (const line of input.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      rawTokens.push(trimmed);
    }
  }

  const seen = new Set<string>();
  const valid: string[] = [];
  let invalidCount = 0;
  let truncated = false;

  for (const line of rawTokens) {
    if (valid.length >= maxItems) {
      truncated = true;
      break;
    }
    // Support CSV lines ("+258841234567,Range,Note") as well as whitespace/semicolon separated entries
    const columns = line.split(/[,\t;]+/).map((c) => c.trim().replace(/^["']|["']$/g, ""));
    // If line looks like a single header without any 6-18 digit phone candidate, skip quietly or count invalid
    let foundDigits = "";
    for (const col of columns) {
      // Allow digits, +, spaces, dashes, parens, dots
      const stripped = col.replace(/[+\s\-().]/g, "");
      if (/^\d{6,18}$/.test(stripped)) {
        foundDigits = stripped;
        break;
      }
    }
    if (!foundDigits) {
      // Fallback: handle plain space-separated numbers on a single line (if not a CSV header)
      const fallbackParts = line.split(/\s+/).filter(Boolean);
      let addedAny = false;
      for (const part of fallbackParts) {
        const clean = part.replace(/^["'+(\[]|[)"'\],;]+$/g, "").replace(/[+\s\-().]/g, "");
        if (/^\d{6,18}$/.test(clean)) {
          if (valid.length >= maxItems) {
            truncated = true;
            break;
          }
          if (!seen.has(clean)) {
            seen.add(clean);
            valid.push(clean);
          }
          addedAny = true;
        }
      }
      if (!addedAny) {
        // Ignore obvious header rows like "number,range"
        if (!/^(number|phone|msisdn|range|status)\b/i.test(line)) {
          invalidCount += 1;
        }
      }
      continue;
    }
    if (!seen.has(foundDigits)) {
      seen.add(foundDigits);
      valid.push(foundDigits);
    }
  }

  return { valid, invalidCount, truncated };
}

// Admin: Bulk import numbers into pool (existing or brand-new range) with optional overwrite or immediate user assignment
app.post("/api/admin/numbers/import", requireAdmin, (req: Request, res: Response) => {
  const rangeName = String(req.body?.rangeName || "").trim().slice(0, 80);
  if (!rangeName) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_RANGE", message: "Range name is required." },
    });
    return;
  }

  const overwriteRange = Boolean(req.body?.overwriteRange);
  const assignUserId = String(req.body?.assignUserId || "").trim();
  let targetUser: StoredUser | null = null;
  if (assignUserId) {
    const found = store.users.find((u) => u.id === assignUserId && u.role !== "admin");
    if (!found) {
      res.status(404).json({
        success: false,
        error: { code: "USER_NOT_FOUND", message: "Selected user account was not found." },
      });
      return;
    }
    targetUser = found;
  }

  const parsed = parseBulkPhoneCandidates(req.body?.numbers, 5000);
  if (parsed.valid.length === 0) {
    res.status(400).json({
      success: false,
      error: {
        code: "NO_VALID_NUMBERS",
        message: "No valid phone numbers found. Provide numbers with 6 to 18 digits (one per line or CSV).",
      },
    });
    return;
  }

  const existingByDigits = new Map<string, NumberRecord>();
  for (const n of store.numbers) {
    const d = normalizeDigits(n.number) || n.number.trim();
    if (d && !existingByDigits.has(d)) existingByDigits.set(d, n);
  }

  const nowIso = new Date().toISOString();
  let addedCount = 0;
  let updatedCount = 0;
  let skippedDuplicates = 0;

  for (const digits of parsed.valid) {
    const existing = existingByDigits.get(digits);
    if (existing) {
      if (overwriteRange && existing.range_name !== rangeName) {
        existing.range_name = rangeName;
        updatedCount += 1;
      } else {
        skippedDuplicates += 1;
      }
      continue;
    }
    const rec: NumberRecord = {
      number: digits,
      range_name: rangeName,
      a2p_rate: 0,
      currency: "USD",
      assigned_at: nowIso,
    };
    store.numbers.push(rec);
    existingByDigits.set(digits, rec);
    addedCount += 1;
  }

  let assignedCount = 0;
  if (targetUser) {
    const ownedSet = new Set<string>(
      targetUser.allowedNumbers.map((x) => normalizeDigits(x) || x.trim()).filter(Boolean)
    );
    if (!targetUser.assignedNumberAt) targetUser.assignedNumberAt = {};
    for (const digits of parsed.valid) {
      if (!ownedSet.has(digits)) {
        targetUser.allowedNumbers.push(digits);
        ownedSet.add(digits);
        assignedCount += 1;
      }
      if (!targetUser.assignedNumberAt[digits]) {
        targetUser.assignedNumberAt[digits] = nowIso;
      }
    }
    if (targetUser.allocationMode === "all") {
      targetUser.allocationMode = "restricted";
    }
  }

  const rangeLower = rangeName.toLowerCase();
  const totalInRange = store.numbers.reduce(
    (acc, n) => acc + ((n.range_name || "").trim().toLowerCase() === rangeLower ? 1 : 0),
    0
  );

  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title: "Admin imported numbers to pool",
    detail: `Range "${rangeName}": added ${addedCount}, updated ${updatedCount}, skipped ${skippedDuplicates}${
      targetUser ? `, assigned ${assignedCount} to @${targetUser.username}` : ""
    }`,
  });

  res.json({
    success: true,
    rangeName,
    addedCount,
    updatedCount,
    skippedDuplicates,
    invalidCount: parsed.invalidCount,
    truncated: parsed.truncated,
    assignedToUsername: targetUser ? targetUser.username : null,
    assignedCount,
    totalInRange,
  });
});

// Admin: Live traffic & social-media range finder with free/total counts
app.get("/api/admin/range-finder", requireAdmin, (req: Request, res: Response) => {
  const service = String(req.query.service || "").trim();
  const search = String(req.query.search || "").trim().toLowerCase();
  const sortParam = String(req.query.sort || "rate").trim().toLowerCase();
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 500));

  const baseSort: "active" | "rate" = sortParam === "active" ? "active" : "rate";
  const allRanges = buildHotRangesData(500, baseSort, service);

  const filtered = search
    ? allRanges.filter(
        (r) =>
          r.rangeName.toLowerCase().includes(search) ||
          r.topSources.some((src) => src.toLowerCase().includes(search))
      )
    : allRanges;

  if (sortParam === "free") {
    filtered.sort(
      (a, b) =>
        b.unassignedCount - a.unassignedCount ||
        b.messages24h - a.messages24h ||
        b.successRatePct - a.successRatePct
    );
  }

  const allUnfiltered = service || search ? buildHotRangesData(500, "active", "") : allRanges;
  const assignedDigits = getAssignedNumbersSet();
  let totalFree = 0;
  for (const n of store.numbers) {
    const d = normalizeDigits(n.number) || n.number.trim();
    if (!assignedDigits.has(d)) totalFree += 1;
  }
  const activeTraffic24h = allUnfiltered.reduce((acc, r) => acc + r.messages24h, 0);

  const assignableUsers = store.users
    .filter((u) => u.role !== "admin" && !u.banned)
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      assignedCount: u.allowedNumbers.length,
    }))
    .sort((a, b) => a.username.localeCompare(b.username));

  res.json({
    success: true,
    ranges: filtered.slice(0, limit),
    availableServices: getAvailableServices(),
    users: assignableUsers,
    summary: {
      totalRanges: allUnfiltered.length,
      totalPool: store.numbers.length,
      totalFree,
      activeTraffic24h,
    },
  });
});

// Admin: Export pool numbers as .txt or formula-safe .csv
app.get("/api/admin/numbers/export", requireAdmin, (req: Request, res: Response) => {
  const format = String(req.query.format || "csv").toLowerCase() === "txt" ? "txt" : "csv";
  const rangeFilter = String(req.query.range || "").trim().toLowerCase();
  const statusFilter = String(req.query.status || "all").trim().toLowerCase();
  const searchFilter = String(req.query.search || "").trim().toLowerCase();

  // Map digits -> list of non-admin usernames holding the number
  const holdersByDigits = new Map<string, string[]>();
  const rangeHolders = new Map<string, string[]>();
  for (const u of store.users) {
    if (u.role === "admin") continue;
    for (const num of u.allowedNumbers) {
      const d = normalizeDigits(num) || num.trim();
      if (!d) continue;
      const list = holdersByDigits.get(d);
      if (list) list.push(u.username);
      else holdersByDigits.set(d, [u.username]);
    }
    for (const rng of u.allowedRanges) {
      const rKey = rng.trim().toLowerCase();
      if (!rKey) continue;
      const list = rangeHolders.get(rKey);
      if (list) list.push(u.username);
      else rangeHolders.set(rKey, [u.username]);
    }
  }

  // Count OTPs per number from store.messages
  const otpCountByDigits = new Map<string, number>();
  for (const m of store.messages) {
    if (!m.otpCode) continue;
    const d = normalizeDigits(m.number) || m.number.trim();
    if (!d) continue;
    otpCountByDigits.set(d, (otpCountByDigits.get(d) || 0) + 1);
  }

  const rows = store.numbers
    .map((n) => {
      const d = normalizeDigits(n.number) || n.number.trim();
      const rangeName = (n.range_name || "General").trim() || "General";
      const rKey = rangeName.toLowerCase();
      const directHolders = holdersByDigits.get(d) || [];
      const inheritedHolders = rangeHolders.get(rKey) || [];
      const holders = Array.from(new Set([...directHolders, ...inheritedHolders]));
      const isAssigned = holders.length > 0;
      return {
        number: n.number,
        digits: d,
        rangeName,
        rKey,
        status: isAssigned ? "assigned" : "free",
        holders,
        otps: otpCountByDigits.get(d) || 0,
        assignedAt: n.assigned_at || "",
      };
    })
    .filter((row) => {
      if (rangeFilter && row.rKey !== rangeFilter) return false;
      if (statusFilter === "free" && row.status !== "free") return false;
      if (statusFilter === "assigned" && row.status !== "assigned") return false;
      if (searchFilter) {
        const hay = `${row.number} ${row.rangeName} ${row.holders.join(" ")}`.toLowerCase();
        if (!hay.includes(searchFilter)) return false;
      }
      return true;
    });

  const safeRangeSlug = rangeFilter
    ? rangeFilter.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 32)
    : "pool";

  if (format === "txt") {
    const body = rows.map((r) => r.number).join("\n");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="numbers-${safeRangeSlug}-${statusFilter}.txt"`
    );
    res.send(body);
    return;
  }

  const header = "Number,Range,Status,Holders,OTPs,Added At";
  const csvLines = rows.map((r) =>
    [
      sanitizeCsvCell(r.number),
      sanitizeCsvCell(r.rangeName),
      sanitizeCsvCell(r.status),
      sanitizeCsvCell(r.holders.join("; ")),
      sanitizeCsvCell(r.otps),
      sanitizeCsvCell(r.assignedAt),
    ].join(",")
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="numbers-${safeRangeSlug}-${statusFilter}.csv"`
  );
  res.send([header, ...csvLines].join("\n"));
});

app.put("/api/dashboard/numbers/meta", requireAuth, (req: Request, res: Response) => {
  const result = applyUserNumberMetaUpdate(req.authUser!, {
    number: String(req.body?.number || ""),
    rangeName: req.body?.rangeName !== undefined ? String(req.body.rangeName || "") : undefined,
    tag: req.body?.tag !== undefined ? String(req.body.tag || "") : undefined,
    note: req.body?.note !== undefined ? String(req.body.note || "") : undefined,
    flagged: typeof req.body?.flagged === "boolean" ? req.body.flagged : undefined,
    flagReason: req.body?.flagReason !== undefined ? String(req.body.flagReason || "") : undefined,
  });
  if (!result.ok) {
    res.status(result.status).json({ success: false, error: { code: result.code, message: result.message } });
    return;
  }
  res.json({
    success: true,
    number: result.number,
    meta: result.meta,
    availableTags: result.availableTags,
  });
});

app.get("/api/dashboard/numbers/export", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const format = String(req.query.format || "csv").toLowerCase() === "txt" ? "txt" : "csv";
  const search = String(req.query.search || "").trim();
  const tag = String(req.query.tag || "").trim();
  const flaggedOnly = req.query.flagged === "1" || req.query.flagged === "true";

  const rows = filterEnrichedNumbers(user, { search, tag, flaggedOnly });
  if (format === "txt") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="my-numbers.txt"');
    res.send(rows.map((n) => n.number).join("\n"));
    return;
  }

  const header = ["Number", "Range", "OTPs", "Service Tag", "Note", "Flagged", "Flag Reason", "Assigned At"];
  const csvLines = rows.map((n) =>
    [
      n.number,
      n.range_name,
      n.otp_count ?? 0,
      n.tag || "",
      n.note || "",
      n.flagged ? "yes" : "no",
      n.flagReason || "",
      n.assigned_at || "",
    ]
      .map(sanitizeCsvCell)
      .join(",")
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="my-numbers.csv"');
  res.send([header.join(","), ...csvLines].join("\n"));
});

// Admin: Flagged / Bad Number Reports Review
app.get("/api/admin/number-reports", requireAdmin, (_req: Request, res: Response) => {
  const sorted = [...store.numberReports].sort((a, b) => {
    if (a.status === "pending" && b.status !== "pending") return -1;
    if (b.status === "pending" && a.status !== "pending") return 1;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
  res.json({
    success: true,
    reports: sorted,
    pendingCount: sorted.filter((r) => r.status === "pending").length,
  });
});

app.post("/api/admin/number-reports/:id/review", requireAdmin, (req: Request, res: Response) => {
  const report = store.numberReports.find((r) => r.id === req.params.id);
  if (!report) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Report not found." } });
    return;
  }
  const action = String(req.body?.action || "").trim();
  const adminNote = String(req.body?.adminNote || "").trim().slice(0, 240);
  if (!["dismiss", "remove_user", "remove_global", "replace_user"].includes(action)) {
    res.status(400).json({ success: false, error: { code: "INVALID_ACTION", message: "Invalid review action." } });
    return;
  }

  const digits = normalizeDigits(report.number);
  const nowIso = new Date().toISOString();
  let replacedWith: string | null = null;

  if (action === "dismiss") {
    report.status = "dismissed";
  } else if (action === "remove_user") {
    const targetUser = store.users.find((u) => u.id === report.userId);
    if (targetUser) {
      targetUser.allowedNumbers = targetUser.allowedNumbers.filter((n) => normalizeDigits(n) !== digits);
      if (targetUser.assignedNumberAt && digits) delete targetUser.assignedNumberAt[digits];
      if (targetUser.numberMeta && digits) delete targetUser.numberMeta[digits];
    }
    report.status = "removed";
  } else if (action === "replace_user") {
    const targetUser = store.users.find((u) => u.id === report.userId);
    if (!targetUser) {
      res.status(404).json({ success: false, error: { code: "USER_NOT_FOUND", message: "Reported user not found." } });
      return;
    }
    const targetRangeLower = String(report.rangeName || "").trim().toLowerCase();
    const assignedSet = getAssignedNumbersSet();
    const excludedBadDigits = new Set(
      store.numberReports
        .filter((r) => r.userId === targetUser.id && r.status !== "dismissed")
        .map((r) => normalizeDigits(r.number) || r.number.trim())
        .filter(Boolean)
    );
    excludedBadDigits.add(digits);
    const candidate = store.numbers.find((n) => {
      const nDigits = normalizeDigits(n.number) || n.number.trim();
      if (!nDigits || excludedBadDigits.has(nDigits)) return false;
      if (assignedSet.has(nDigits)) return false;
      if (targetRangeLower && String(n.range_name || "").trim().toLowerCase() !== targetRangeLower) return false;
      return true;
    });
    if (!candidate) {
      res.status(409).json({
        success: false,
        error: {
          code: "NO_FREE_NUMBER",
          message: `No unassigned free number is currently available in ${report.rangeName || "this range"}.`,
        },
      });
      return;
    }
    const candDigits = normalizeDigits(candidate.number) || candidate.number.trim();
    targetUser.allowedNumbers = targetUser.allowedNumbers.filter((n) => normalizeDigits(n) !== digits);
    if (targetUser.assignedNumberAt && digits) delete targetUser.assignedNumberAt[digits];
    if (targetUser.numberMeta && digits) delete targetUser.numberMeta[digits];

    targetUser.allowedNumbers.push(candidate.number);
    if (!targetUser.assignedNumberAt) targetUser.assignedNumberAt = {};
    targetUser.assignedNumberAt[candDigits] = nowIso;

    replacedWith = candidate.number;
    report.replacedWith = candidate.number;
    report.status = "removed";
  } else if (action === "remove_global") {
    store.numbers = store.numbers.filter((n) => (normalizeDigits(n.number) || n.number) !== digits);
    for (const u of store.users) {
      u.allowedNumbers = u.allowedNumbers.filter((n) => normalizeDigits(n) !== digits);
      if (u.assignedNumberAt && digits) delete u.assignedNumberAt[digits];
      if (u.numberMeta && digits) delete u.numberMeta[digits];
    }
    // Resolve any other pending reports for this same number
    for (const r of store.numberReports) {
      if (normalizeDigits(r.number) === digits && r.status === "pending") {
        r.status = "removed";
        r.reviewedBy = req.authUser!.username;
        r.reviewedAt = nowIso;
      }
    }
    report.status = "removed";
  }

  report.adminNote = adminNote;
  report.reviewedBy = req.authUser!.username;
  report.reviewedAt = nowIso;

  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title:
      action === "dismiss"
        ? "Number report dismissed"
        : action === "replace_user"
        ? "Bad number replaced"
        : "Reported bad number removed",
    detail:
      action === "dismiss"
        ? `Dismissed report for ${report.number}`
        : action === "replace_user"
        ? `Replaced ${report.number} with ${replacedWith} for ${report.username}`
        : action === "remove_user"
        ? `Removed ${report.number} from ${report.username}'s allocation`
        : `Deleted ${report.number} globally from pool and all users`,
  });

  res.json({ success: true, report, replacedWith });
});

app.get("/api/dashboard/messages", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  if (!canUserViewDashboardOtps(user)) {
    res.status(403).json({
      success: false,
      error: {
        code: "API_ONLY_OTP_ACCESS",
        message: "Dashboard OTP viewing is disabled for user accounts. Use GET /api/v1/messages with your API key.",
      },
    });
    return;
  }
  const search = String(req.query.search || "").trim().toLowerCase();
  const sourceFilter = String(req.query.source || "").trim().toLowerCase();
  const typeFilter = String(req.query.type || "").trim().toLowerCase();
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  const numberFilter = String(req.query.number || "").trim();
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 30));

  const scoped = filterMessagesForUser(user, store.messages);
  let filtered = scoped;
  if (numberFilter) {
    filtered = filtered.filter((m) => matchesNumberFilter(m.number, numberFilter));
  }
  if (sourceFilter && sourceFilter !== "all") {
    filtered = filtered.filter((m) => m.source.toLowerCase() === sourceFilter);
  }
  if (typeFilter && typeFilter !== "all") {
    filtered = filtered.filter((m) => (m.type || "a2p").toLowerCase() === typeFilter);
  }
  if (statusFilter && statusFilter !== "all") {
    filtered = filtered.filter((m) => (m.status || "delivered").toLowerCase() === statusFilter);
  }
  if (search) {
    filtered = filtered.filter(
      (m) =>
        m.number.toLowerCase().includes(search) ||
        m.source.toLowerCase().includes(search) ||
        m.message.toLowerCase().includes(search) ||
        (m.otpCode || "").includes(search)
    );
  }

  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const slice = filtered
    .slice((safePage - 1) * perPage, safePage * perPage)
    .map(serializeMessageForDashboard);
  const sources = Array.from(new Set(scoped.map((m) => m.source).filter(Boolean))).sort();
  const statuses = Array.from(new Set(scoped.map((m) => (m.status || "").toLowerCase()).filter(Boolean))).sort();

  res.json({
    success: true,
    data: slice,
    sources,
    statuses,
    retention: {
      autoCleanupEnabled: store.retentionSettings.autoCleanupEnabled,
      otpExpiryMinutes: store.retentionSettings.otpExpiryMinutes,
    },
    allocation: {
      mode: user.allocationMode,
      allowedRanges: user.allowedRanges,
      allowedNumbers: user.allowedNumbers,
    },
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

app.get("/api/dashboard/messages/export.csv", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  if (!canUserViewDashboardOtps(user)) {
    res.status(403).json({
      success: false,
      error: {
        code: "API_ONLY_OTP_ACCESS",
        message: "Dashboard OTP CSV export is disabled for user accounts. Use GET /api/v1/messages with your API key.",
      },
    });
    return;
  }
  const scoped = filterMessagesForUser(user, store.messages);
  const header = ["Received At", "Source", "Number", "OTP Code", "Message", "Range", "Rate", "Currency", "Via", "Expires At"];
  const rows = scoped.slice(0, 2000).map((m) =>
    [
      m.received_at,
      m.source,
      m.number,
      m.otpCode || "",
      m.message,
      m.range_name,
      m.rate,
      m.currency,
      m.via,
      computeMessageExpiresAt(m.received_at) || "",
    ]
      .map(sanitizeCsvCell)
      .join(",")
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="19-20-sms-panel-messages.csv"');
  res.send([header.join(","), ...rows].join("\n"));
});

// User Billing & Deposit Routes
app.get("/api/billing/overview", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const transactions = store.billingTransactions
    .filter((t) => t.userId === user.id)
    .slice(0, 200);
  const deposits = store.depositRequests
    .filter((d) => d.userId === user.id)
    .slice(0, 100);
  res.json({
    success: true,
    user: toPublicUser(user),
    settings: store.billingSettings,
    transactions,
    deposits,
  });
});

app.post("/api/billing/deposits", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const amountUsd = roundMoney(Number(req.body?.amountUsd));
  const method = String(req.body?.method || "").trim().slice(0, 40);
  const reference = String(req.body?.reference || "").trim().slice(0, 120);
  const userNote = String(req.body?.userNote || "").trim().slice(0, 240);

  if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 100000) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_AMOUNT", message: "Enter a valid deposit amount between 0.01 and 100,000 USD." },
    });
    return;
  }
  if (method.length < 2) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_METHOD", message: "Please select or enter a payment method." },
    });
    return;
  }
  if (reference.length < 3) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_REFERENCE", message: "Transaction ID / reference is required." },
    });
    return;
  }
  const refLower = reference.toLowerCase();
  const duplicateRef = store.depositRequests.some(
    (d) =>
      d.reference.trim().toLowerCase() === refLower &&
      (d.status === "pending" || d.status === "approved")
  );
  if (duplicateRef) {
    res.status(409).json({
      success: false,
      error: {
        code: "DUPLICATE_REFERENCE",
        message: "This transaction reference has already been submitted.",
      },
    });
    return;
  }
  const pendingCount = store.depositRequests.filter(
    (d) => d.userId === user.id && d.status === "pending"
  ).length;
  if (pendingCount >= 5) {
    res.status(429).json({
      success: false,
      error: { code: "TOO_MANY_PENDING", message: "You already have 5 pending deposit requests awaiting review." },
    });
    return;
  }

  const reqItem: DepositRequest = {
    id: `dep_${crypto.randomUUID().slice(0, 10)}`,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    amountUsd,
    method,
    reference,
    userNote,
    status: "pending",
    adminNote: "",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date().toISOString(),
  };
  store.depositRequests.unshift(reqItem);
  if (store.depositRequests.length > MAX_DEPOSIT_REQUESTS) {
    store.depositRequests = store.depositRequests.slice(0, MAX_DEPOSIT_REQUESTS);
  }
  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: "New deposit request",
    detail: `${user.username} requested $${amountUsd.toFixed(2)} via ${method}`,
  });
  res.status(201).json({ success: true, deposit: reqItem });
});

// User's own detailed API logs
app.get("/api/dashboard/api-logs", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const statusFilter = String(req.query.status || "all").toLowerCase();
  const search = String(req.query.search || "").trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 30));

  let filtered = store.apiLogs.filter((l) => l.userId === user.id);
  if (statusFilter === "2xx") {
    filtered = filtered.filter((l) => l.statusCode >= 200 && l.statusCode < 300);
  } else if (statusFilter === "4xx") {
    filtered = filtered.filter((l) => l.statusCode >= 400 && l.statusCode < 500);
  } else if (statusFilter === "402") {
    filtered = filtered.filter((l) => l.statusCode === 402);
  } else if (statusFilter === "429") {
    filtered = filtered.filter((l) => l.statusCode === 429);
  }
  if (search) {
    filtered = filtered.filter(
      (l) =>
        l.path.toLowerCase().includes(search) ||
        l.query.toLowerCase().includes(search) ||
        (l.errorCode || "").toLowerCase().includes(search) ||
        l.ip.toLowerCase().includes(search)
    );
  }

  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const slice = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  res.json({
    success: true,
    data: slice,
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

// ---------------------------------------------------------------------------
// Public Customer REST API (/api/v1/*) — Authenticated via User API Key
// ---------------------------------------------------------------------------

app.get("/api/v1/me", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  recordUserApiUsage(user, "/api/v1/me", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  res.json({ success: true, user: toPublicUser(user) });
});

app.get("/api/v1/numbers", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 20));
  const search = String(req.query.search || "").trim().toLowerCase();

  const scoped = filterNumbersForUser(user, store.numbers);
  const filtered = search
    ? scoped.filter(
        (n) =>
          n.number.toLowerCase().includes(search) ||
          n.range_name.toLowerCase().includes(search)
      )
    : scoped;

  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const pageItems = filtered.slice((safePage - 1) * perPage, safePage * perPage);
  const userMsgs = filterMessagesForUser(user, store.messages);
  const data = pageItems.map((n) => {
    const numDigits = normalizeDigits(n.number);
    let otpCount = 0;
    let lastOtpAt: string | null = null;
    for (const m of userMsgs) {
      if (!m.otpCode) continue;
      if (m.number === n.number || (numDigits.length >= 3 && normalizeDigits(m.number) === numDigits)) {
        otpCount += 1;
        if (!lastOtpAt) lastOtpAt = m.received_at;
      }
    }
    return { ...n, otp_count: otpCount, last_otp_at: lastOtpAt };
  });

  recordUserApiUsage(user, "/api/v1/numbers", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  pushActivity({
    type: "api_request",
    title: "API request: GET /api/v1/numbers",
    detail: `${user.username} fetched ${data.length} numbers`,
    statusCode: 200,
  });

  res.json({
    success: true,
    data,
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

// ---------------------------------------------------------------------------
// Hot Ranges & Number Requests (Dashboard + Admin + Automation API)
// ---------------------------------------------------------------------------

function createNumberRequestRecord(
  user: StoredUser,
  rangeNameRaw: unknown,
  countRaw: unknown,
  serviceNoteRaw: unknown
): { ok: true; request: NumberRequest } | { ok: false; status: number; code: string; message: string } {
  const rangeName = String(rangeNameRaw || "").trim().slice(0, 100);
  const requestedCount = Math.floor(Number(countRaw));
  const serviceNote = String(serviceNoteRaw || "").trim().slice(0, 240);

  if (rangeName.length < 2) {
    return { ok: false, status: 400, code: "INVALID_RANGE", message: "Please enter a valid range name." };
  }
  if (!Number.isFinite(requestedCount) || requestedCount < 1 || requestedCount > 500) {
    return { ok: false, status: 400, code: "INVALID_COUNT", message: "Requested quantity must be between 1 and 500." };
  }
  const pendingCount = store.numberRequests.filter(
    (r) => r.userId === user.id && r.status === "pending"
  ).length;
  if (pendingCount >= 10) {
    return {
      ok: false,
      status: 429,
      code: "TOO_MANY_PENDING",
      message: "You already have 10 pending number requests awaiting admin approval.",
    };
  }

  const item: NumberRequest = {
    id: `nreq_${crypto.randomUUID().slice(0, 10)}`,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    rangeName,
    requestedCount,
    approvedCount: 0,
    assignedNumbers: [],
    serviceNote,
    status: "pending",
    adminNote: "",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date().toISOString(),
  };
  store.numberRequests.unshift(item);
  if (store.numberRequests.length > 1000) {
    store.numberRequests = store.numberRequests.slice(0, 1000);
  }
  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title: "New number request",
    detail: `${user.username} requested ${requestedCount} number(s) from "${rangeName}"`,
  });
  return { ok: true, request: item };
}

function getAvailableNumbersForRange(rangeName: string, targetUserId: string, excludeOthers = true): NumberRecord[] {
  const targetLower = rangeName.trim().toLowerCase();
  const targetUser = store.users.find((u) => u.id === targetUserId);
  const alreadyOwned = new Set(
    (targetUser?.allowedNumbers || []).map((n) => normalizeDigits(n)).filter(Boolean)
  );
  const otherAssigned = excludeOthers ? getAssignedNumbersSet(targetUserId) : new Set<string>();

  return store.numbers.filter((n) => {
    const rLower = (n.range_name || "").trim().toLowerCase();
    if (!rLower || (rLower !== targetLower && !rLower.includes(targetLower))) return false;
    const digits = normalizeDigits(n.number);
    if (!digits) return false;
    if (alreadyOwned.has(digits)) return false;
    if (excludeOthers && otherAssigned.has(digits)) return false;
    return true;
  });
}

app.get("/api/dashboard/hot-ranges", requireAuth, (req: Request, res: Response) => {
  const sortBy = req.query.sort === "rate" ? "rate" : "active";
  const service = String(req.query.service || "").trim();
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  res.json({
    success: true,
    ranges: buildHotRangesData(limit, sortBy, service),
    availableServices: getAvailableServices(),
  });
});

// Privacy-safe, white-labeled Live Test Feed (masked OTP codes & phone numbers, zero account info)
app.get("/api/dashboard/live-feed", requireAuth, (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 60;
  const search = String(req.query.search || req.query.range || "");
  res.json({ success: true, items: getLiveFeedItems(limit, search) });
});

// Optional admin endpoint to ingest external/official live test feed items (auto-masked server-side)
app.post("/api/admin/live-feed/push", requireAdmin, (req: Request, res: Response) => {
  const rawList = Array.isArray(req.body?.items)
    ? req.body.items
    : req.body && typeof req.body === "object"
    ? [req.body]
    : [];
  const added: LiveFeedItem[] = [];
  for (const raw of rawList.slice(0, 50)) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const rangeName = String(obj.rangeName || obj.range_name || "ACTIVE RANGE").trim().toUpperCase().slice(0, 64);
    const rawNumber = String(obj.number || "").trim().slice(0, 32);
    const source = String(obj.source || obj.sender || "SMS").trim().slice(0, 48);
    const rawMessage = String(obj.message || obj.body || "").trim().slice(0, 320);
    if (!rawMessage && !source) continue;
    const item: LiveFeedItem = {
      id: `feed_ext_${crypto.randomUUID().slice(0, 12)}`,
      rangeName,
      numberMasked: maskPhoneForFeed(rawNumber),
      source,
      messageMasked: maskMessageForFeed(rawMessage, null, rawNumber),
      timestamp:
        typeof obj.timestamp === "string" && !Number.isNaN(Date.parse(obj.timestamp))
          ? obj.timestamp
          : new Date().toISOString(),
    };
    recordLiveFeedItem(item);
    added.push(item);
  }
  if (added.length === 0) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_INPUT", message: "Provide at least one feed item with message or source." },
    });
    return;
  }
  res.status(201).json({ success: true, added: added.length, items: added });
});

app.get("/api/dashboard/number-requests", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const mine = store.numberRequests.filter((r) => r.userId === user.id).slice(0, 100);
  res.json({
    success: true,
    requests: mine,
    assignedCount:
      user.role === "admin" || user.allocationMode === "all"
        ? store.numbers.length
        : filterNumbersForUser(user, store.numbers).length,
    allocationMode: user.allocationMode,
  });
});

app.post("/api/dashboard/number-requests", requireAuth, (req: Request, res: Response) => {
  const result = createNumberRequestRecord(
    req.authUser!,
    req.body?.rangeName,
    req.body?.requestedCount,
    req.body?.serviceNote
  );
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      error: { code: result.code, message: result.message },
    });
    return;
  }
  res.status(201).json({ success: true, request: result.request });
});

app.get("/api/admin/number-requests", requireAdmin, (_req: Request, res: Response) => {
  const enriched = store.numberRequests.slice(0, 300).map((r) => {
    const targetLower = r.rangeName.trim().toLowerCase();
    const totalInRange = store.numbers.filter((n) => {
      const rl = (n.range_name || "").trim().toLowerCase();
      return rl && (rl === targetLower || rl.includes(targetLower));
    }).length;
    const availableCount = getAvailableNumbersForRange(r.rangeName, r.userId, true).length;
    return { ...r, totalInRange, availableCount };
  });
  res.json({
    success: true,
    requests: enriched,
    pendingCount: store.numberRequests.filter((r) => r.status === "pending").length,
  });
});

app.post("/api/admin/number-requests/:id/review", requireAdmin, (req: Request, res: Response) => {
  const request = store.numberRequests.find((r) => r.id === req.params.id);
  if (!request) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Number request not found." } });
    return;
  }
  if (request.status !== "pending") {
    res.status(409).json({ success: false, error: { code: "ALREADY_REVIEWED", message: "This request has already been reviewed." } });
    return;
  }

  const action = req.body?.action === "reject" ? "reject" : "approve";
  const adminNote = String(req.body?.adminNote || "").trim().slice(0, 240);
  const targetUser = store.users.find((u) => u.id === request.userId);

  if (action === "reject") {
    request.status = "rejected";
    request.adminNote = adminNote;
    request.reviewedBy = req.authUser!.username;
    request.reviewedAt = new Date().toISOString();
    persistStoreImmediate();
    broadcastOverviewToClients();
    res.json({ success: true, request });
    return;
  }

  if (!targetUser) {
    res.status(404).json({ success: false, error: { code: "USER_NOT_FOUND", message: "Requesting user no longer exists." } });
    return;
  }

  const excludeOthers = req.body?.excludeOthers !== false;
  const manualNumbers: string[] = Array.isArray(req.body?.assignedNumbers)
    ? Array.from(
        new Set<string>(
          req.body.assignedNumbers.map((n: unknown) => String(n || "").trim().slice(0, 32)).filter(Boolean)
        )
      ).slice(0, 500)
    : [];

  let picked: string[] = [];
  if (manualNumbers.length > 0) {
    picked = manualNumbers;
    // Ensure manually entered numbers also exist in store.numbers so they show in /numbers & API
    const existingDigits = new Set(store.numbers.map((n) => normalizeDigits(n.number)));
    for (const num of picked) {
      const digits = normalizeDigits(num);
      if (digits && !existingDigits.has(digits)) {
        store.numbers.unshift({
          number: num,
          range_name: request.rangeName,
          a2p_rate: 0,
          currency: "USD",
          assigned_at: new Date().toISOString(),
        });
        existingDigits.add(digits);
      }
    }
  } else {
    const approvedCount = Math.min(500, Math.max(1, Math.floor(Number(req.body?.approvedCount) || request.requestedCount)));
    const pool = getAvailableNumbersForRange(request.rangeName, targetUser.id, excludeOthers);
    if (pool.length === 0) {
      res.status(400).json({
        success: false,
        error: {
          code: "NO_NUMBERS_AVAILABLE",
          message: `No unassigned numbers available in "${request.rangeName}". Paste specific numbers manually or uncheck "Exclude numbers assigned to other users".`,
        },
      });
      return;
    }
    picked = pool.slice(0, approvedCount).map((n) => n.number);
  }

  // Assign picked numbers strictly to this user and stamp assignment times
  targetUser.allocationMode = "restricted";
  const merged = new Set(targetUser.allowedNumbers);
  const assignNowIso = new Date().toISOString();
  if (!targetUser.assignedNumberAt) targetUser.assignedNumberAt = {};
  for (const num of picked) {
    merged.add(num);
    const digits = normalizeDigits(num);
    if (digits && !targetUser.assignedNumberAt[digits]) {
      targetUser.assignedNumberAt[digits] = assignNowIso;
    }
  }
  targetUser.allowedNumbers = Array.from(merged).slice(0, 2000);

  request.status = "approved";
  request.approvedCount = picked.length;
  request.assignedNumbers = picked;
  request.adminNote = adminNote;
  request.reviewedBy = req.authUser!.username;
  request.reviewedAt = new Date().toISOString();

  persistStoreImmediate();
  broadcastOverviewToClients();
  pushActivity({
    type: "system",
    title: "Number request approved",
    detail: `Assigned ${picked.length} number(s) from "${request.rangeName}" to ${targetUser.username}`,
  });

  res.json({ success: true, request, user: toPublicUser(targetUser) });
});

// Automation API: Report/flag bad number & export numbers
app.post("/api/v1/numbers/flag", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const flagged = typeof req.body?.flagged === "boolean" ? req.body.flagged : true;
  const result = applyUserNumberMetaUpdate(user, {
    number: String(req.body?.number || ""),
    rangeName: req.body?.rangeName !== undefined ? String(req.body.rangeName || "") : undefined,
    tag: req.body?.tag !== undefined ? String(req.body.tag || "") : undefined,
    note: req.body?.note !== undefined ? String(req.body.note || "") : undefined,
    flagged,
    flagReason:
      req.body?.reason !== undefined
        ? String(req.body.reason || "")
        : req.body?.flagReason !== undefined
        ? String(req.body.flagReason || "")
        : undefined,
  });
  if (!result.ok) {
    recordUserApiUsage(user, "/api/v1/numbers/flag", result.status, 0);
    recordDetailedApiLog({ user, req, statusCode: result.status, otpsReturned: 0, errorCode: result.code, startedAtMs });
    res.status(result.status).json({ success: false, error: { code: result.code, message: result.message } });
    return;
  }
  recordUserApiUsage(user, "/api/v1/numbers/flag", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  res.json({
    success: true,
    number: result.number,
    meta: result.meta,
  });
});

app.get("/api/v1/numbers/export", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const format = String(req.query.format || "csv").toLowerCase() === "txt" ? "txt" : "csv";
  const search = String(req.query.search || "").trim();
  const tag = String(req.query.tag || "").trim();
  const flaggedOnly = req.query.flagged === "1" || req.query.flagged === "true";

  const rows = filterEnrichedNumbers(user, { search, tag, flaggedOnly });
  recordUserApiUsage(user, "/api/v1/numbers/export", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });

  if (format === "txt") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="my-numbers.txt"');
    res.send(rows.map((n) => n.number).join("\n"));
    return;
  }

  const header = ["Number", "Range", "OTPs", "Service Tag", "Note", "Flagged", "Flag Reason", "Assigned At", "Reclaim At"];
  const csvLines = rows.map((n) =>
    [
      n.number,
      n.range_name,
      n.otp_count ?? 0,
      n.tag || "",
      n.note || "",
      n.flagged ? "yes" : "no",
      n.flagReason || "",
      n.assigned_at || "",
      n.reclaimAt || "",
    ]
      .map(sanitizeCsvCell)
      .join(",")
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="my-numbers.csv"');
  res.send([header.join(","), ...csvLines].join("\n"));
});

// Automation-ready Hot Ranges API
app.get("/api/v1/hot-ranges", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const sortBy = req.query.sort === "rate" ? "rate" : "active";
  const service = String(req.query.service || "").trim();
  const ranges = buildHotRangesData(limit, sortBy, service);
  recordUserApiUsage(user, "/api/v1/hot-ranges", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  res.json({ success: true, availableServices: getAvailableServices(), data: ranges });
});

// Automation-ready Number Requests API
app.get("/api/v1/number-requests", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const mine = store.numberRequests.filter((r) => r.userId === user.id).slice(0, 100);
  recordUserApiUsage(user, "/api/v1/number-requests", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  res.json({ success: true, data: mine });
});

app.post("/api/v1/number-requests", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const result = createNumberRequestRecord(
    user,
    req.body?.range_name ?? req.body?.rangeName,
    req.body?.count ?? req.body?.requestedCount,
    req.body?.note ?? req.body?.serviceNote
  );
  if (!result.ok) {
    recordUserApiUsage(user, "/api/v1/number-requests", result.status, 0);
    recordDetailedApiLog({
      user,
      req,
      statusCode: result.status,
      otpsReturned: 0,
      startedAtMs,
      errorCode: result.code,
    });
    res.status(result.status).json({
      success: false,
      error: { code: result.code, message: result.message },
    });
    return;
  }
  recordUserApiUsage(user, "/api/v1/number-requests", 201, 0);
  recordDetailedApiLog({ user, req, statusCode: 201, otpsReturned: 0, startedAtMs });
  res.status(201).json({ success: true, data: result.request });
});

// Automation-ready OTP polling & long-poll endpoint (ideal for bots & scripts)
app.get("/api/v1/otp", requireUserApiKey, async (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const numberFilter = String(req.query.number || "").trim();
  const sourceFilter = String(req.query.source || "").trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  const waitSec = Math.min(25, Math.max(0, Number(req.query.wait) || 0));
  const sinceRaw = String(req.query.since || "").trim();
  let sinceMs = 0;
  if (sinceRaw) {
    sinceMs = /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : Date.parse(sinceRaw);
    if (Number.isNaN(sinceMs)) sinceMs = 0;
  }

  const findMatchingOtps = () =>
    filterMessagesForUser(user, store.messages).filter((m) => {
      if (!m.otpCode) return false;
      if (numberFilter && !matchesNumberFilter(m.number, numberFilter)) return false;
      if (sourceFilter && m.source.toLowerCase() !== sourceFilter) return false;
      if (sinceMs > 0) {
        const ts = Date.parse(m.received_at);
        if (Number.isNaN(ts) || ts <= sinceMs) return false;
      }
      return true;
    });

  let matches = findMatchingOtps();

  if (matches.length === 0 && waitSec > 0) {
    const arrived = await new Promise<MessageRecord | null>((resolve) => {
      let done = false;
      const waiter: OtpWaiter = {
        userId: user.id,
        numberFilter,
        sourceFilter,
        sinceMs,
        resolve: (msg) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(msg);
        },
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        otpWaiters.delete(waiter);
        resolve(null);
      }, waitSec * 1000);
      req.on("close", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        otpWaiters.delete(waiter);
        resolve(null);
      });
      otpWaiters.add(waiter);
    });
    if (res.writableEnded || req.destroyed) return;
    if (arrived) matches = [arrived];
  }

  const data = matches.slice(0, limit).map((m) => ({
    id: m.id,
    number: m.number,
    otp_code: m.otpCode,
    source: m.source,
    range_name: m.range_name,
    message: m.message,
    received_at: m.received_at,
  }));
  const latest = data[0] || null;

  recordUserApiUsage(user, "/api/v1/otp", 200, data.length);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: data.length, startedAtMs });

  res.json({
    success: true,
    found: Boolean(latest),
    otp_code: latest?.otp_code ?? null,
    number: latest?.number ?? (numberFilter || null),
    source: latest?.source ?? null,
    message: latest?.message ?? null,
    received_at: latest?.received_at ?? null,
    count: data.length,
    data,
  });
});

app.get("/api/v1/messages", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 20));
  const numberFilter = String(req.query.number || "").trim();
  const sourceFilter = String(req.query.source || "").trim().toLowerCase();
  const typeFilter = String(req.query.type || "").trim().toLowerCase();
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  const otpOnly = String(req.query.otp_only || "").trim().toLowerCase();
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const startDate = String(req.query.start_date || "").trim();
  const endDate = String(req.query.end_date || "").trim();

  if ((startDate && !dateRegex.test(startDate)) || (endDate && !dateRegex.test(endDate))) {
    recordUserApiUsage(user, "/api/v1/messages", 400, 0);
    recordDetailedApiLog({
      user,
      req,
      statusCode: 400,
      otpsReturned: 0,
      startedAtMs,
      errorCode: "INVALID_DATE_FORMAT",
    });
    res.status(400).json({
      success: false,
      error: { code: "INVALID_DATE_FORMAT", message: "Invalid date format. Use YYYY-MM-DD." },
    });
    return;
  }

  let filtered = filterMessagesForUser(user, store.messages);
  if (numberFilter) filtered = filtered.filter((m) => matchesNumberFilter(m.number, numberFilter));
  if (sourceFilter) filtered = filtered.filter((m) => m.source.toLowerCase() === sourceFilter);
  if (typeFilter && typeFilter !== "all") filtered = filtered.filter((m) => (m.type || "a2p").toLowerCase() === typeFilter);
  if (statusFilter && statusFilter !== "all") filtered = filtered.filter((m) => (m.status || "delivered").toLowerCase() === statusFilter);
  if (otpOnly === "1" || otpOnly === "true") filtered = filtered.filter((m) => Boolean(m.otpCode));
  if (startDate) {
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    filtered = filtered.filter((m) => Date.parse(m.received_at) >= startMs);
  }
  if (endDate) {
    const endMs = Date.parse(`${endDate}T23:59:59.999Z`);
    filtered = filtered.filter((m) => Date.parse(m.received_at) <= endMs);
  }

  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const rawSlice = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  // Billing charge calculation (charges each unique OTP message once per user, range-aware)
  let chargedUsd = 0;
  const shouldBill = store.billingSettings.chargeOnApiMessageRead && user.role !== "admin";
  if (shouldBill) {
    const billedSet = new Set(user.billedMessageIds);
    const newlyBillable = rawSlice.filter((m) => Boolean(m.otpCode) && !billedSet.has(m.id));
    if (newlyBillable.length > 0) {
      const totalCharge = roundMoney(
        newlyBillable.reduce((sum, m) => sum + getEffectiveOtpCost(user, m.range_name), 0)
      );
      if (totalCharge > 0) {
        if (store.billingSettings.minimumBalanceEnabled && user.balanceUsd < totalCharge) {
          recordUserApiUsage(user, "/api/v1/messages", 402, 0);
          recordDetailedApiLog({
            user,
            req,
            statusCode: 402,
            otpsReturned: 0,
            startedAtMs,
            errorCode: "INSUFFICIENT_BALANCE",
          });
          res.status(402).json({
            success: false,
            error: {
              code: "INSUFFICIENT_BALANCE",
              message: `Insufficient balance ($${user.balanceUsd.toFixed(4)}). Required $${totalCharge.toFixed(4)} for ${newlyBillable.length} new OTP(s).`,
            },
          });
          return;
        }
        const before = user.balanceUsd;
        const after = roundMoney(Math.max(0, before - totalCharge));
        user.balanceUsd = after;
        user.totalSpentUsd = roundMoney(user.totalSpentUsd + totalCharge);
        chargedUsd = totalCharge;
        for (const m of newlyBillable) {
          user.billedMessageIds.push(m.id);
        }
        if (user.billedMessageIds.length > MAX_BILLED_MSG_IDS) {
          user.billedMessageIds = user.billedMessageIds.slice(-MAX_BILLED_MSG_IDS);
        }
        recordBillingTransaction(
          user,
          "debit",
          totalCharge,
          `API OTP delivery (${newlyBillable.length} OTP${newlyBillable.length > 1 ? "s" : ""})`,
          "system",
          before,
          after
        );
      }
    }
  }

  const slice = rawSlice.map((m) => ({
    source: m.source,
    number: m.number,
    message: m.message,
    otp_code: m.otpCode,
    rate: m.rate,
    currency: m.currency,
    status: m.status,
    type: m.type,
    range_name: m.range_name,
    received_at: m.received_at,
    expires_at: computeMessageExpiresAt(m.received_at),
  }));

  const otpDelivered = slice.filter((m) => Boolean(m.otp_code)).length;
  recordUserApiUsage(user, "/api/v1/messages", 200, otpDelivered);
  recordDetailedApiLog({
    user,
    req,
    statusCode: 200,
    otpsReturned: otpDelivered,
    costUsd: chargedUsd,
    startedAtMs,
  });
  pushActivity({
    type: "api_request",
    title: "API request: GET /api/v1/messages",
    detail: `${user.username} retrieved ${slice.length} messages (${otpDelivered} OTPs${chargedUsd > 0 ? `, -$${chargedUsd.toFixed(4)}` : ""})`,
    number: numberFilter || undefined,
    statusCode: 200,
  });

  res.json({
    success: true,
    data: slice,
    billing: {
      charged_usd: chargedUsd,
      remaining_balance_usd: roundMoney(user.balanceUsd),
    },
    period: {
      start_date: startDate || null,
      end_date: endDate || null,
      order: "newest_first",
    },
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

app.get("/api/v1/statistics", requireUserApiKey, (req: Request, res: Response) => {
  const startedAtMs = Date.now();
  const user = req.authUser!;
  const overview = buildOverviewData(user);
  recordUserApiUsage(user, "/api/v1/statistics", 200, 0);
  recordDetailedApiLog({ user, req, statusCode: 200, otpsReturned: 0, startedAtMs });
  res.json({
    success: true,
    summary: {
      total_messages: overview.summary.totalMessages,
      messages_last_24h: overview.summary.messages24h,
      total_numbers: overview.summary.totalNumbers,
      earnings: { USD: overview.summary.earningsUsd },
    },
    account_usage: {
      last_24h_requests: toPublicUser(user).last24hRequests,
      last_24h_otps: toPublicUser(user).last24hOtps,
      lifetime_requests: user.lifetimeRequests,
      lifetime_otps: user.lifetimeOtps,
      rate_limit_per_min: user.rateLimitPerMin,
      balance_usd: roundMoney(user.balanceUsd),
      otp_cost_usd: getEffectiveOtpCost(user),
    },
    top_numbers: overview.topNumbers,
    top_sources: overview.topSources,
  });
});

// ---------------------------------------------------------------------------
// Admin Panel Routes (Strictly role === "admin")
// ---------------------------------------------------------------------------

app.get("/api/admin/users", requireAdmin, (_req: Request, res: Response) => {
  res.json({
    success: true,
    users: store.users.map(toPublicUser),
  });
});

app.post("/api/admin/users", requireAdmin, (req: Request, res: Response) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const displayName = String(req.body?.displayName || username).trim().slice(0, 60);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const role: UserRole = req.body?.role === "admin" ? "admin" : "user";
  const rateLimitPerMin = Math.min(600, Math.max(1, Number(req.body?.rateLimitPerMin) || 30));
  const notes = String(req.body?.notes || "").trim().slice(0, 300);

  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ success: false, error: { code: "INVALID_USERNAME", message: "Invalid username format." } });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ success: false, error: { code: "INVALID_PASSWORD", message: "Password must be at least 6 characters." } });
    return;
  }
  if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    res.status(409).json({ success: false, error: { code: "USERNAME_EXISTS", message: "Username already exists." } });
    return;
  }
  if (email && store.users.some((u) => u.email && u.email.toLowerCase() === email)) {
    res.status(409).json({ success: false, error: { code: "EMAIL_EXISTS", message: "Email address is already in use." } });
    return;
  }

  const { salt, hash } = hashPassword(password);
  const key = generateUserApiKey();
  const newUser: StoredUser = {
    id: `usr_${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName,
    email,
    role,
    passwordSalt: salt,
    passwordHash: hash,
    banned: false,
    rateLimitPerMin,
    notes,
    apiKeyHash: key.hash,
    apiKeyPrefix: key.prefix,
    createdAt: new Date().toISOString(),
    lastActiveAt: null,
    lifetimeRequests: 0,
    lifetimeOtps: 0,
    balanceUsd: 0,
    totalDepositedUsd: 0,
    totalSpentUsd: 0,
    customOtpCostUsd: null,
    billedMessageIds: [],
    allocationMode: role === "admin" ? "all" : req.body?.allocationMode === "all" ? "all" : "restricted",
    allowedRanges: [],
    allowedNumbers: [],
    isReseller: Boolean(req.body?.isReseller),
    parentResellerId: null,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorPendingSecret: null,
    alertSettings: defaultAlertSettings(),
  };
  store.users.push(newUser);
  persistStoreImmediate();

  res.status(201).json({
    success: true,
    apiKey: key.plainKey,
    user: toPublicUser(newUser),
  });
});

app.patch("/api/admin/users/:id", requireAdmin, (req: Request, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "User not found." } });
    return;
  }

  if (typeof req.body?.displayName === "string") {
    user.displayName = req.body.displayName.trim().slice(0, 60) || user.username;
  }
  if (typeof req.body?.email === "string") {
    const cleanEmail = req.body.email.trim().toLowerCase().slice(0, 120);
    if (
      cleanEmail &&
      store.users.some((u) => u.id !== user.id && u.email && u.email.toLowerCase() === cleanEmail)
    ) {
      res.status(409).json({ success: false, error: { code: "EMAIL_EXISTS", message: "Email address is already in use." } });
      return;
    }
    user.email = cleanEmail;
  }
  if (typeof req.body?.notes === "string") {
    user.notes = req.body.notes.trim().slice(0, 300);
  }
  if (typeof req.body?.rateLimitPerMin === "number" || typeof req.body?.rateLimitPerMin === "string") {
    const val = Number(req.body.rateLimitPerMin);
    if (Number.isFinite(val)) {
      user.rateLimitPerMin = Math.min(600, Math.max(1, Math.round(val)));
    }
  }
  if (typeof req.body?.banned === "boolean") {
    if (user.id === req.authUser!.id && req.body.banned) {
      res.status(400).json({ success: false, error: { code: "SELF_BAN", message: "You cannot ban your own account." } });
      return;
    }
    user.banned = req.body.banned;
  }
  if (req.body?.role === "admin" || req.body?.role === "user") {
    if (user.id === req.authUser!.id && req.body.role !== "admin") {
      res.status(400).json({ success: false, error: { code: "SELF_DEMOTE", message: "You cannot remove your own admin role." } });
      return;
    }
    user.role = req.body.role;
  }
  if (typeof req.body?.isReseller === "boolean") {
    user.isReseller = req.body.isReseller;
  }
  if (typeof req.body?.customOtpCostUsd === "number" || req.body?.customOtpCostUsd === null || typeof req.body?.customOtpCostUsd === "string") {
    if (req.body.customOtpCostUsd === null || req.body.customOtpCostUsd === "") {
      user.customOtpCostUsd = null;
    } else {
      const c = Number(req.body.customOtpCostUsd);
      if (Number.isFinite(c) && c >= 0 && c <= 100) {
        user.customOtpCostUsd = roundMoney(c);
      }
    }
  }
  if (req.body?.allocationMode === "all" || req.body?.allocationMode === "restricted") {
    user.allocationMode = req.body.allocationMode;
  }
  if (Array.isArray(req.body?.allowedRanges)) {
    user.allowedRanges = Array.from(
      new Set<string>(
        req.body.allowedRanges
          .map((s: unknown) => String(s || "").trim().slice(0, 80))
          .filter(Boolean)
      )
    ).slice(0, 200);
  }
  if (Array.isArray(req.body?.allowedNumbers)) {
    const nextNums = Array.from(
      new Set<string>(
        req.body.allowedNumbers
          .map((s: unknown) => String(s || "").trim().slice(0, 32))
          .filter(Boolean)
      )
    ).slice(0, 500);
    const nextMap: Record<string, string> = {};
    const prevMap = user.assignedNumberAt || {};
    const stampIso = new Date().toISOString();
    for (const num of nextNums) {
      const digits = normalizeDigits(num);
      if (digits) {
        nextMap[digits] = prevMap[digits] || stampIso;
      }
    }
    user.allowedNumbers = nextNums;
    user.assignedNumberAt = nextMap;
  }
  if (typeof req.body?.newPassword === "string" && req.body.newPassword.length > 0) {
    if (req.body.newPassword.length < 6) {
      res.status(400).json({ success: false, error: { code: "INVALID_PASSWORD", message: "Password must be at least 6 characters." } });
      return;
    }
    const { salt, hash } = hashPassword(req.body.newPassword);
    user.passwordSalt = salt;
    user.passwordHash = hash;
  }

  persistStoreImmediate();
  if (user.banned) {
    disconnectUserSseAndCleanup(user.id);
  }
  pushActivity({
    type: "system",
    title: "User account updated",
    detail: `Admin modified "${user.username}" (${user.banned ? "Suspended" : "Active"})`,
  });
  res.json({ success: true, user: toPublicUser(user) });
});

app.post("/api/admin/users/:id/regenerate-key", requireAdmin, (req: Request, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "User not found." } });
    return;
  }
  const key = generateUserApiKey();
  user.apiKeyHash = key.hash;
  user.apiKeyPrefix = key.prefix;
  persistStoreImmediate();
  res.json({ success: true, apiKey: key.plainKey, user: toPublicUser(user) });
});

app.delete("/api/admin/users/:id", requireAdmin, (req: Request, res: Response) => {
  const idx = store.users.findIndex((u) => u.id === req.params.id);
  if (idx < 0) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "User not found." } });
    return;
  }
  if (store.users[idx].id === req.authUser!.id) {
    res.status(400).json({ success: false, error: { code: "SELF_DELETE", message: "You cannot delete your own account." } });
    return;
  }
  const [removed] = store.users.splice(idx, 1);
  disconnectUserSseAndCleanup(removed.id);
  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: "User removed",
    detail: `Admin deleted account "${removed.username}"`,
  });
  res.json({ success: true });
});

function buildAdminConfigResponse(req: Request) {
  const keyInfo = getEffectiveIvasmsApiKey();
  const whInfo = getEffectiveWebhookSecret();
  const origin = process.env.APP_URL
    ? process.env.APP_URL.replace(/\/+$/, "")
    : `${req.protocol}://${req.get("host")}`;
  return {
    baseUrl: store.ivasmsSettings.baseUrl,
    apiKeyConfigured: keyInfo.source !== "none",
    apiKeySource: keyInfo.source,
    apiKeyMasked: maskSecret(keyInfo.key),
    webhookSecretConfigured: whInfo.source !== "none",
    webhookSecretSource: whInfo.source,
    webhookSecretMasked: maskSecret(whInfo.secret),
    webhookUrl: `${origin}/api/webhooks/ivasms`,
    pollingEnabled: store.ivasmsSettings.pollingEnabled,
    pollingIntervalSec: store.ivasmsSettings.pollingIntervalSec,
    lastSyncAt: store.ivasmsSettings.lastSyncAt,
    lastSyncStatus: store.ivasmsSettings.lastSyncStatus,
    lastError: store.ivasmsSettings.lastError,
    cooldownUntil:
      store.ivasmsSettings.cooldownUntil > Date.now()
        ? new Date(store.ivasmsSettings.cooldownUntil).toISOString()
        : null,
  };
}

app.get("/api/admin/ivasms/config", requireAdmin, (req: Request, res: Response) => {
  res.json({ success: true, config: buildAdminConfigResponse(req) });
});

app.put("/api/admin/ivasms/config", requireAdmin, (req: Request, res: Response) => {
  if (typeof req.body?.baseUrl === "string" && req.body.baseUrl.trim()) {
    const validated = validateIvasmsBaseUrl(req.body.baseUrl);
    if (!validated) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_URL", message: "Base URL must use https://www.ivasms.com." },
      });
      return;
    }
    store.ivasmsSettings.baseUrl = validated;
  }
  if (typeof req.body?.apiKey === "string") {
    const trimmed = req.body.apiKey.trim();
    if (trimmed === "__CLEAR__") {
      runtimeIvasmsApiKey = null;
      delete store.ivasmsSettings.savedApiKey;
    } else if (trimmed.length > 0) {
      runtimeIvasmsApiKey = trimmed;
      store.ivasmsSettings.savedApiKey = trimmed;
      store.ivasmsSettings.cooldownUntil = 0;
      store.ivasmsSettings.lastError = null;
    }
  }
  if (typeof req.body?.webhookSecret === "string") {
    const trimmed = req.body.webhookSecret.trim();
    if (trimmed === "__CLEAR__") {
      runtimeWebhookSecret = null;
      delete store.ivasmsSettings.savedWebhookSecret;
    } else if (trimmed.length > 0) {
      runtimeWebhookSecret = trimmed;
      store.ivasmsSettings.savedWebhookSecret = trimmed;
    }
  }
  if (typeof req.body?.pollingEnabled === "boolean") {
    store.ivasmsSettings.pollingEnabled = req.body.pollingEnabled;
  }
  if (typeof req.body?.pollingIntervalSec === "number" || typeof req.body?.pollingIntervalSec === "string") {
    const val = Number(req.body.pollingIntervalSec);
    if (Number.isFinite(val)) {
      store.ivasmsSettings.pollingIntervalSec = Math.min(300, Math.max(15, Math.round(val)));
    }
  }
  persistStoreImmediate();
  restartPoller();
  pushActivity({
    type: "system",
    title: "IVASMS settings updated",
    detail: `Polling ${store.ivasmsSettings.pollingEnabled ? "enabled" : "paused"} (${store.ivasmsSettings.pollingIntervalSec}s interval)`,
  });
  res.json({ success: true, config: buildAdminConfigResponse(req) });
});

app.post("/api/admin/ivasms/test", requireAdmin, async (_req: Request, res: Response) => {
  const result = await callIvasmsGet("/numbers", { per_page: 1 });
  if (!result.ok) {
    res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
      success: false,
      error: { code: "CONNECTION_FAILED", message: result.error || "Unable to reach IVASMS." },
    });
    return;
  }
  const pagination = (result.data?.pagination || {}) as Record<string, unknown>;
  res.json({
    success: true,
    totalNumbers: Number(pagination.total) || 0,
    message: "Connected to IVASMS successfully.",
  });
});

app.post("/api/admin/ivasms/sync", requireAdmin, async (req: Request, res: Response) => {
  const scope = String(req.body?.scope || "all");
  const summary: { numbersSynced: number; messagesAdded: number; statisticsSynced: boolean; errors: string[] } = {
    numbersSynced: 0,
    messagesAdded: 0,
    statisticsSynced: false,
    errors: [],
  };

  if (scope === "all" || scope === "numbers") {
    const nRes = await syncNumbersFromIvasms();
    summary.numbersSynced = nRes.synced;
    if (nRes.error) summary.errors.push(`Numbers: ${nRes.error}`);
  }
  if (scope === "all" || scope === "messages") {
    const mRes = await syncMessagesFromIvasms();
    summary.messagesAdded = mRes.added;
    if (mRes.error) summary.errors.push(`Messages: ${mRes.error}`);
  }
  if (scope === "all" || scope === "statistics") {
    const sRes = await syncStatisticsFromIvasms();
    summary.statisticsSynced = sRes.ok;
    if (sRes.error) summary.errors.push(`Statistics: ${sRes.error}`);
  }

  broadcastOverviewToClients();
  res.json({
    success: summary.errors.length === 0,
    summary,
    config: buildAdminConfigResponse(req),
  });
});

app.get("/api/admin/webhooks", requireAdmin, (_req: Request, res: Response) => {
  res.json({ success: true, logs: store.webhookLogs });
});

// Admin: Available Ranges (for easy per-user allocation)
app.get("/api/admin/ranges", requireAdmin, (_req: Request, res: Response) => {
  const counts = new Map<string, number>();
  for (const n of store.numbers) {
    const key = (n.range_name || "Unassigned").trim();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const m of store.messages) {
    const key = (m.range_name || "").trim();
    if (key && !counts.has(key)) counts.set(key, 0);
  }
  const ranges = Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, numberCount]) => ({ name, numberCount }));
  res.json({ success: true, ranges });
});

// Admin: Billing & Deposits Management
app.get("/api/admin/billing", requireAdmin, (_req: Request, res: Response) => {
  res.json({
    success: true,
    settings: store.billingSettings,
    deposits: store.depositRequests.slice(0, 200),
    transactions: store.billingTransactions.slice(0, 250),
    summary: {
      totalUserBalanceUsd: roundMoney(store.users.reduce((a, u) => a + u.balanceUsd, 0)),
      totalDepositedUsd: roundMoney(store.users.reduce((a, u) => a + u.totalDepositedUsd, 0)),
      totalSpentUsd: roundMoney(store.users.reduce((a, u) => a + u.totalSpentUsd, 0)),
      pendingDepositsCount: store.depositRequests.filter((d) => d.status === "pending").length,
    },
  });
});

app.put("/api/admin/billing/settings", requireAdmin, (req: Request, res: Response) => {
  if (req.body?.defaultOtpCostUsd !== undefined) {
    const cost = Number(req.body.defaultOtpCostUsd);
    if (!Number.isFinite(cost) || cost < 0 || cost > 100) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_COST", message: "OTP cost must be between 0 and 100 USD." },
      });
      return;
    }
    store.billingSettings.defaultOtpCostUsd = roundMoney(cost);
  }
  if (typeof req.body?.chargeOnApiMessageRead === "boolean") {
    store.billingSettings.chargeOnApiMessageRead = req.body.chargeOnApiMessageRead;
  }
  if (typeof req.body?.minimumBalanceEnabled === "boolean") {
    store.billingSettings.minimumBalanceEnabled = req.body.minimumBalanceEnabled;
  }
  if (typeof req.body?.allowUserDashboardOtpView === "boolean") {
    store.billingSettings.allowUserDashboardOtpView = req.body.allowUserDashboardOtpView;
  }
  if (typeof req.body?.paymentInstructions === "string") {
    store.billingSettings.paymentInstructions = req.body.paymentInstructions.trim().slice(0, 600);
  }
  persistStoreImmediate();
  broadcastOverviewToClients();
  res.json({ success: true, settings: store.billingSettings });
});

app.post("/api/admin/users/:id/adjust-balance", requireAdmin, (req: Request, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "User not found." } });
    return;
  }
  const amountUsd = roundMoney(Number(req.body?.amountUsd));
  const reason = String(req.body?.reason || "Manual balance adjustment").trim().slice(0, 180);
  if (!Number.isFinite(amountUsd) || amountUsd === 0 || Math.abs(amountUsd) > 100000) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_AMOUNT", message: "Enter a non-zero amount between -100,000 and 100,000 USD." },
    });
    return;
  }

  const before = user.balanceUsd;
  const after = roundMoney(before + amountUsd);
  if (after < 0) {
    res.status(400).json({
      success: false,
      error: { code: "INSUFFICIENT_BALANCE", message: `Cannot deduct $${Math.abs(amountUsd).toFixed(4)} from current balance $${before.toFixed(4)}.` },
    });
    return;
  }
  user.balanceUsd = after;
  if (amountUsd > 0) {
    user.totalDepositedUsd = roundMoney(user.totalDepositedUsd + amountUsd);
  }
  const tx = recordBillingTransaction(
    user,
    amountUsd > 0 ? "credit" : "adjustment",
    Math.abs(amountUsd),
    reason,
    req.authUser!.username,
    before,
    after
  );
  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: "Balance adjusted",
    detail: `${amountUsd > 0 ? "+" : "-"}$${Math.abs(amountUsd).toFixed(2)} for "${user.username}" (${reason})`,
  });
  res.json({ success: true, user: toPublicUser(user), transaction: tx });
});

app.post("/api/admin/deposits/:id/review", requireAdmin, (req: Request, res: Response) => {
  const dep = store.depositRequests.find((d) => d.id === req.params.id);
  if (!dep) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Deposit request not found." } });
    return;
  }
  if (dep.status !== "pending") {
    res.status(409).json({
      success: false,
      error: { code: "ALREADY_REVIEWED", message: "This deposit request has already been processed." },
    });
    return;
  }
  const action = String(req.body?.action || "");
  const adminNote = String(req.body?.adminNote || "").trim().slice(0, 240);
  if (action !== "approve" && action !== "reject") {
    res.status(400).json({ success: false, error: { code: "INVALID_ACTION", message: "Action must be approve or reject." } });
    return;
  }

  dep.status = action === "approve" ? "approved" : "rejected";
  dep.adminNote = adminNote;
  dep.reviewedBy = req.authUser!.username;
  dep.reviewedAt = new Date().toISOString();

  if (action === "approve") {
    const user = store.users.find((u) => u.id === dep.userId);
    if (user) {
      const before = user.balanceUsd;
      const after = roundMoney(before + dep.amountUsd);
      user.balanceUsd = after;
      user.totalDepositedUsd = roundMoney(user.totalDepositedUsd + dep.amountUsd);
      recordBillingTransaction(
        user,
        "credit",
        dep.amountUsd,
        `Deposit approved (${dep.method} · ${dep.reference})`,
        req.authUser!.username,
        before,
        after
      );
    }
  }

  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: `Deposit ${dep.status}`,
    detail: `$${dep.amountUsd.toFixed(2)} for "${dep.username}" (${dep.method})`,
  });
  broadcastOverviewToClients();
  res.json({ success: true, deposit: dep });
});

// Admin: Detailed API Logs
app.get("/api/admin/api-logs", requireAdmin, (req: Request, res: Response) => {
  const userIdFilter = String(req.query.userId || "").trim();
  const statusFilter = String(req.query.status || "all").toLowerCase();
  const search = String(req.query.search || "").trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 40));

  let filtered = store.apiLogs;
  if (userIdFilter && userIdFilter !== "all") {
    filtered = filtered.filter((l) => l.userId === userIdFilter);
  }
  if (statusFilter === "2xx") {
    filtered = filtered.filter((l) => l.statusCode >= 200 && l.statusCode < 300);
  } else if (statusFilter === "4xx") {
    filtered = filtered.filter((l) => l.statusCode >= 400 && l.statusCode < 500);
  } else if (statusFilter === "402") {
    filtered = filtered.filter((l) => l.statusCode === 402);
  } else if (statusFilter === "429") {
    filtered = filtered.filter((l) => l.statusCode === 429);
  }
  if (search) {
    filtered = filtered.filter(
      (l) =>
        l.username.toLowerCase().includes(search) ||
        l.path.toLowerCase().includes(search) ||
        l.query.toLowerCase().includes(search) ||
        (l.errorCode || "").toLowerCase().includes(search) ||
        l.ip.toLowerCase().includes(search)
    );
  }

  const total = filtered.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, lastPage);
  const slice = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  res.json({
    success: true,
    data: slice,
    users: store.users.map((u) => ({ id: u.id, username: u.username, displayName: u.displayName })),
    pagination: { current_page: safePage, per_page: perPage, total, last_page: lastPage },
  });
});

app.delete("/api/admin/api-logs", requireAdmin, (_req: Request, res: Response) => {
  const removed = store.apiLogs.length;
  store.apiLogs = [];
  persistStoreImmediate();
  pushActivity({
    type: "system",
    title: "API logs cleared",
    detail: `Removed ${removed} detailed API log entries`,
  });
  res.json({ success: true, removed });
});

// Admin: OTP Auto-Expiry & Retention
app.get("/api/admin/retention", requireAdmin, (_req: Request, res: Response) => {
  res.json({
    success: true,
    settings: store.retentionSettings,
    stats: getRetentionStats(),
  });
});

app.put("/api/admin/retention", requireAdmin, (req: Request, res: Response) => {
  if (typeof req.body?.autoCleanupEnabled === "boolean") {
    store.retentionSettings.autoCleanupEnabled = req.body.autoCleanupEnabled;
  }
  if (req.body?.otpExpiryMinutes !== undefined) {
    const mins = Number(req.body.otpExpiryMinutes);
    if (!Number.isFinite(mins) || mins < 0 || mins > 43200) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_EXPIRY", message: "OTP expiry must be 0 (never) or between 5 and 43200 minutes." },
      });
      return;
    }
    store.retentionSettings.otpExpiryMinutes = mins === 0 ? 0 : Math.max(5, Math.round(mins));
  }
  if (req.body?.apiLogExpiryHours !== undefined) {
    const hrs = Number(req.body.apiLogExpiryHours);
    if (!Number.isFinite(hrs) || hrs < 0 || hrs > 8760) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_LOG_EXPIRY", message: "API log expiry must be 0 (never) or between 1 and 8760 hours." },
      });
      return;
    }
    store.retentionSettings.apiLogExpiryHours = hrs === 0 ? 0 : Math.max(1, Math.round(hrs));
  }
  if (typeof req.body?.autoReclaimEnabled === "boolean") {
    store.retentionSettings.autoReclaimEnabled = req.body.autoReclaimEnabled;
  }
  if (req.body?.autoReclaimHours !== undefined) {
    const hrs = Number(req.body.autoReclaimHours);
    if (!Number.isFinite(hrs) || hrs < 1 || hrs > 720) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_RECLAIM_HOURS", message: "Auto-reclaim window must be between 1 and 720 hours." },
      });
      return;
    }
    store.retentionSettings.autoReclaimHours = Math.max(1, Math.min(720, Math.round(hrs)));
  }
  persistStoreImmediate();
  broadcastOverviewToClients();
  res.json({
    success: true,
    settings: store.retentionSettings,
    stats: getRetentionStats(),
  });
});

app.post("/api/admin/retention/cleanup", requireAdmin, (_req: Request, res: Response) => {
  const result = runAutoExpiryCleanup(true);
  res.json({
    success: true,
    ...result,
    settings: store.retentionSettings,
    stats: getRetentionStats(),
  });
});

app.post("/api/admin/retention/reclaim", requireAdmin, (_req: Request, res: Response) => {
  const result = runAutoReclaim(true);
  res.json({
    success: true,
    ...result,
    settings: store.retentionSettings,
    stats: getRetentionStats(),
  });
});

// ---------------------------------------------------------------------------
// Reports, IVASMS Official Statistics & Range Pricing
// ---------------------------------------------------------------------------

app.get("/api/dashboard/reports", requireAuth, (req: Request, res: Response) => {
  res.json({
    success: true,
    ...buildReportsData(req.authUser!),
  });
});

app.post("/api/admin/ivasms/sync-statistics", requireAdmin, async (req: Request, res: Response) => {
  const startDate = typeof req.body?.startDate === "string" ? req.body.startDate : undefined;
  const endDate = typeof req.body?.endDate === "string" ? req.body.endDate : undefined;
  const result = await syncStatisticsFromIvasms(startDate, endDate);
  if (!result.ok) {
    res.status(502).json({
      success: false,
      error: { code: "STATS_SYNC_FAILED", message: result.error || "Could not sync IVASMS statistics." },
    });
    return;
  }
  res.json({
    success: true,
    snapshot: result.snapshot,
    ...buildReportsData(req.authUser!),
  });
});

app.put("/api/admin/pricing/ranges", requireAdmin, (req: Request, res: Response) => {
  const rangeName = String(req.body?.rangeName || "").trim().slice(0, 80);
  const price = Number(req.body?.sellPricePerOtpUsd);
  if (!rangeName) {
    res.status(400).json({ success: false, error: { code: "INVALID_RANGE", message: "Range name is required." } });
    return;
  }
  if (!Number.isFinite(price) || price < 0 || price > 100) {
    res.status(400).json({ success: false, error: { code: "INVALID_PRICE", message: "Price must be between 0 and 100 USD." } });
    return;
  }
  const now = new Date().toISOString();
  const idx = store.rangePricing.findIndex((r) => r.rangeName.toLowerCase() === rangeName.toLowerCase());
  if (idx >= 0) {
    store.rangePricing[idx] = { rangeName, sellPricePerOtpUsd: roundMoney(price), updatedAt: now };
  } else {
    store.rangePricing.push({ rangeName, sellPricePerOtpUsd: roundMoney(price), updatedAt: now });
  }
  persistStoreImmediate();
  res.json({ success: true, ...buildReportsData(req.authUser!) });
});

app.post("/api/admin/pricing/auto-markup", requireAdmin, (req: Request, res: Response) => {
  const markupPercent = Number(req.body?.markupPercent);
  if (!Number.isFinite(markupPercent) || markupPercent < 0 || markupPercent > 500) {
    res.status(400).json({
      success: false,
      error: { code: "INVALID_MARKUP", message: "Markup percent must be between 0 and 500." },
    });
    return;
  }
  const report = buildReportsData(req.authUser!);
  const now = new Date().toISOString();
  let updated = 0;
  for (const row of report.rangeProfit) {
    if (row.avgUpstreamRate <= 0) continue;
    const sellPrice = roundMoney(row.avgUpstreamRate * (1 + markupPercent / 100));
    const idx = store.rangePricing.findIndex((r) => r.rangeName.toLowerCase() === row.rangeName.toLowerCase());
    if (idx >= 0) {
      store.rangePricing[idx] = { rangeName: row.rangeName, sellPricePerOtpUsd: sellPrice, updatedAt: now };
    } else {
      store.rangePricing.push({ rangeName: row.rangeName, sellPricePerOtpUsd: sellPrice, updatedAt: now });
    }
    updated += 1;
  }
  persistStoreImmediate();
  res.json({ success: true, updated, ...buildReportsData(req.authUser!) });
});

app.delete("/api/admin/pricing/ranges/:name", requireAdmin, (req: Request, res: Response) => {
  const target = decodeURIComponent(req.params.name || "").trim().toLowerCase();
  store.rangePricing = store.rangePricing.filter((r) => r.rangeName.toLowerCase() !== target);
  persistStoreImmediate();
  res.json({ success: true, ...buildReportsData(req.authUser!) });
});

// ---------------------------------------------------------------------------
// Per-User Alerts (Telegram & SSRF-Safe Webhook) & Admin Telegram Token
// ---------------------------------------------------------------------------

app.get("/api/alerts/settings", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  res.json({
    success: true,
    telegramBotConfigured: getEffectiveTelegramToken().source !== "none",
    settings: toPublicAlertSettings(user.alertSettings),
  });
});

app.put("/api/alerts/settings", requireAuth, async (req: Request, res: Response) => {
  const user = req.authUser!;
  const a = user.alertSettings;

  if (typeof req.body?.telegramEnabled === "boolean") a.telegramEnabled = req.body.telegramEnabled;
  if (typeof req.body?.telegramChatId === "string") {
    const cleanChatId = req.body.telegramChatId.trim().slice(0, 64);
    if (cleanChatId && !/^-?\d{5,20}$|^@[a-zA-Z0-9_]{5,32}$/.test(cleanChatId)) {
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_TELEGRAM_CHAT_ID",
          message: "Telegram chat ID must be a numeric ID (e.g. 123456789) or @username.",
        },
      });
      return;
    }
    a.telegramChatId = cleanChatId;
  }
  if (typeof req.body?.webhookEnabled === "boolean") a.webhookEnabled = req.body.webhookEnabled;
  if (typeof req.body?.webhookUrl === "string") {
    const cleanUrl = req.body.webhookUrl.trim().slice(0, 300);
    if (cleanUrl) {
      const check = await validateOutboundWebhookUrl(cleanUrl);
      if (!check.ok) {
        res.status(400).json({ success: false, error: { code: "INVALID_WEBHOOK_URL", message: check.error } });
        return;
      }
      a.webhookUrl = check.url!;
    } else {
      a.webhookUrl = "";
    }
  }
  if (typeof req.body?.webhookSecret === "string") {
    const cleanSec = req.body.webhookSecret.trim().slice(0, 128);
    if (cleanSec) a.webhookSecret = cleanSec;
  }
  if (req.body?.clearWebhookSecret === true) {
    a.webhookSecret = "";
  }
  if (Array.isArray(req.body?.sourcesFilter)) {
    a.sourcesFilter = Array.from(
      new Set<string>(
        req.body.sourcesFilter.map((s: unknown) => String(s || "").trim().slice(0, 40)).filter(Boolean)
      )
    ).slice(0, 30);
  }

  persistStoreImmediate();
  res.json({
    success: true,
    telegramBotConfigured: getEffectiveTelegramToken().source !== "none",
    settings: toPublicAlertSettings(a),
  });
});

app.post("/api/alerts/webhook/rotate-secret", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const newSecret = `whsec_${crypto.randomBytes(20).toString("hex")}`;
  user.alertSettings.webhookSecret = newSecret;
  persistStoreImmediate();
  res.json({
    success: true,
    secret: newSecret,
    settings: toPublicAlertSettings(user.alertSettings),
  });
});

app.post("/api/alerts/test-telegram", requireAuth, async (req: Request, res: Response) => {
  const user = req.authUser!;
  const chatId = String(req.body?.chatId || user.alertSettings.telegramChatId || "").trim();
  const result = await sendTelegramMessage(
    chatId,
    `19-20 SMS Panel Test Alert\nAccount: ${user.displayName} (${user.email || user.username})\nTelegram alerts are working.`
  );
  user.alertSettings.lastTriggeredAt = new Date().toISOString();
  user.alertSettings.lastStatus = result.ok ? "telegram_test_ok" : `telegram_test_err: ${(result.error || "").slice(0, 60)}`;
  schedulePersist();
  if (!result.ok) {
    res.status(400).json({ success: false, error: { code: "TELEGRAM_FAILED", message: result.error } });
    return;
  }
  res.json({ success: true, message: "Test message sent to Telegram." });
});

app.post("/api/alerts/test-webhook", requireAuth, async (req: Request, res: Response) => {
  const user = req.authUser!;
  const url = String(req.body?.webhookUrl || user.alertSettings.webhookUrl || "").trim();
  const result = await sendUserWebhookPayload(url, user.alertSettings.webhookSecret, "otp.test", {
    source: "PanelTest",
    number: "000000000000",
    otp_code: "123456",
    message: "Test webhook payload from 19-20 SMS Panel",
  });
  user.alertSettings.lastTriggeredAt = new Date().toISOString();
  user.alertSettings.lastStatus = result.ok ? "webhook_test_ok" : `webhook_test_err: ${(result.error || "").slice(0, 60)}`;
  recordUserWebhookLog(user.alertSettings, "otp.test", result);
  schedulePersist();
  if (!result.ok) {
    res.status(400).json({ success: false, error: { code: "WEBHOOK_FAILED", message: result.error } });
    return;
  }
  res.json({ success: true, message: `Webhook delivered (HTTP ${result.status}, ${result.latencyMs}ms).` });
});

// Admin: Range Downtime & Quality Health Alerts
app.get("/api/admin/range-alerts", requireAdmin, (_req: Request, res: Response) => {
  const alerts = evaluateRangeHealthAlerts();
  const s = store.rangeAlertSettings;
  res.json({
    success: true,
    telegramBotConfigured: getEffectiveTelegramToken().source !== "none",
    settings: {
      enabled: s.enabled,
      downtimeMinutes: s.downtimeMinutes,
      badReportThreshold: s.badReportThreshold,
      telegramAlertEnabled: s.telegramAlertEnabled,
      telegramChatId: s.telegramChatId,
      lastCheckedAt: s.lastCheckedAt,
    },
    alerts,
    summary: {
      total: alerts.length,
      critical: alerts.filter((a) => a.severity === "critical").length,
      downtime: alerts.filter((a) => a.kind === "downtime").length,
      quality: alerts.filter((a) => a.kind === "quality").length,
    },
  });
});

app.put("/api/admin/range-alerts", requireAdmin, (req: Request, res: Response) => {
  const s = store.rangeAlertSettings;
  if (typeof req.body?.enabled === "boolean") s.enabled = req.body.enabled;
  if (req.body?.downtimeMinutes !== undefined) {
    const num = Math.round(Number(req.body.downtimeMinutes));
    if (!Number.isFinite(num) || num < 10 || num > 1440) {
      res.status(400).json({ success: false, error: { code: "INVALID_THRESHOLD", message: "Downtime threshold must be between 10 and 1440 minutes." } });
      return;
    }
    s.downtimeMinutes = num;
  }
  if (req.body?.badReportThreshold !== undefined) {
    const num = Math.round(Number(req.body.badReportThreshold));
    if (!Number.isFinite(num) || num < 1 || num > 50) {
      res.status(400).json({ success: false, error: { code: "INVALID_THRESHOLD", message: "Bad-number report threshold must be between 1 and 50." } });
      return;
    }
    s.badReportThreshold = num;
  }
  if (typeof req.body?.telegramAlertEnabled === "boolean") {
    s.telegramAlertEnabled = req.body.telegramAlertEnabled;
  }
  if (typeof req.body?.telegramChatId === "string") {
    const cleanChatId = req.body.telegramChatId.trim().slice(0, 64);
    if (cleanChatId && !/^-?\d{5,20}$|^@[a-zA-Z0-9_]{5,32}$/.test(cleanChatId)) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_TELEGRAM_CHAT_ID", message: "Invalid Telegram chat ID." },
      });
      return;
    }
    s.telegramChatId = cleanChatId;
  }
  persistStoreImmediate();
  const alerts = evaluateRangeHealthAlerts();
  res.json({
    success: true,
    telegramBotConfigured: getEffectiveTelegramToken().source !== "none",
    settings: {
      enabled: s.enabled,
      downtimeMinutes: s.downtimeMinutes,
      badReportThreshold: s.badReportThreshold,
      telegramAlertEnabled: s.telegramAlertEnabled,
      telegramChatId: s.telegramChatId,
      lastCheckedAt: s.lastCheckedAt,
    },
    alerts,
    summary: {
      total: alerts.length,
      critical: alerts.filter((a) => a.severity === "critical").length,
      downtime: alerts.filter((a) => a.kind === "downtime").length,
      quality: alerts.filter((a) => a.kind === "quality").length,
    },
  });
});

app.post("/api/admin/range-alerts/check", requireAdmin, async (_req: Request, res: Response) => {
  const result = await runRangeAlertCheck(true);
  const s = store.rangeAlertSettings;
  res.json({
    success: true,
    notifiedCount: result.notifiedCount,
    alerts: result.alerts,
    lastCheckedAt: s.lastCheckedAt,
    summary: {
      total: result.alerts.length,
      critical: result.alerts.filter((a) => a.severity === "critical").length,
      downtime: result.alerts.filter((a) => a.kind === "downtime").length,
      quality: result.alerts.filter((a) => a.kind === "quality").length,
    },
  });
});

app.get("/api/admin/telegram", requireAdmin, (_req: Request, res: Response) => {
  const { token, source } = getEffectiveTelegramToken();
  res.json({
    success: true,
    configured: source !== "none",
    source,
    tokenMasked: token ? `${token.slice(0, 6)}...${token.slice(-4)}` : "",
  });
});

app.put("/api/admin/telegram", requireAdmin, (req: Request, res: Response) => {
  if (req.body?.clear === true) {
    runtimeTelegramBotToken = null;
    delete store.savedTelegramBotToken;
  } else if (typeof req.body?.token === "string") {
    const clean = req.body.token.trim();
    if (!clean) {
      runtimeTelegramBotToken = null;
      delete store.savedTelegramBotToken;
    } else if (!/^\d{6,15}:[A-Za-z0-9_-]{25,60}$/.test(clean)) {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_TOKEN", message: "Invalid Telegram Bot Token format." },
      });
      return;
    } else {
      runtimeTelegramBotToken = clean;
      store.savedTelegramBotToken = clean;
    }
  }
  persistStoreImmediate();
  const { token, source } = getEffectiveTelegramToken();
  res.json({
    success: true,
    configured: source !== "none",
    source,
    tokenMasked: token ? `${token.slice(0, 6)}...${token.slice(-4)}` : "",
  });
});

// ---------------------------------------------------------------------------
// Reseller / Sub-User Management
// ---------------------------------------------------------------------------

function requireResellerOrAdmin(req: Request, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    const u = req.authUser!;
    if (u.role === "admin" || u.isReseller) {
      next();
      return;
    }
    res.status(403).json({
      success: false,
      error: { code: "FORBIDDEN", message: "Reseller access is not enabled for this account." },
    });
  });
}

function getAssignableRangesForReseller(reseller: StoredUser): string[] {
  if (reseller.role === "admin" || reseller.allocationMode !== "restricted") {
    const set = new Set<string>();
    for (const n of store.numbers) if (n.range_name) set.add(n.range_name);
    for (const m of store.messages) if (m.range_name) set.add(m.range_name);
    return Array.from(set).sort();
  }
  return Array.from(new Set<string>(reseller.allowedRanges)).sort();
}

app.get("/api/reseller/sub-users", requireResellerOrAdmin, (req: Request, res: Response) => {
  const actor = req.authUser!;
  const subUsers =
    actor.role === "admin"
      ? store.users.filter((u) => Boolean(u.parentResellerId))
      : store.users.filter((u) => u.parentResellerId === actor.id);
  res.json({
    success: true,
    walletBalanceUsd: roundMoney(actor.balanceUsd),
    isAdmin: actor.role === "admin",
    availableRanges: getAssignableRangesForReseller(actor),
    subUsers: subUsers.map(toPublicUser),
  });
});

app.post("/api/reseller/sub-users", requireResellerOrAdmin, (req: Request, res: Response) => {
  const actor = req.authUser!;
  const name = String(req.body?.name || req.body?.displayName || "").trim().slice(0, 60);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body?.password || "");
  const initialBalance = Math.max(0, roundMoney(Number(req.body?.initialBalanceUsd) || 0));
  const requestedRanges: string[] = Array.isArray(req.body?.allowedRanges)
    ? Array.from(new Set<string>(req.body.allowedRanges.map((s: unknown) => String(s || "").trim()).filter(Boolean)))
    : [];

  if (name.length < 2) {
    res.status(400).json({ success: false, error: { code: "INVALID_NAME", message: "Name must be at least 2 characters." } });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    res.status(400).json({ success: false, error: { code: "INVALID_EMAIL", message: "Valid email address required." } });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ success: false, error: { code: "INVALID_PASSWORD", message: "Password must be at least 6 characters." } });
    return;
  }
  if (store.users.some((u) => u.email && u.email.toLowerCase() === email)) {
    res.status(409).json({ success: false, error: { code: "EMAIL_EXISTS", message: "Email is already registered." } });
    return;
  }

  // Enforce range subset if reseller is restricted
  let finalAllocationMode: AllocationMode = req.body?.allocationMode === "restricted" ? "restricted" : "all";
  let finalRanges: string[] = [];
  if (actor.role !== "admin" && actor.allocationMode === "restricted") {
    finalAllocationMode = "restricted";
    const allowedSet = new Set(actor.allowedRanges.map((r) => r.toLowerCase()));
    finalRanges =
      requestedRanges.length > 0
        ? requestedRanges.filter((r) => allowedSet.has(r.toLowerCase()))
        : [...actor.allowedRanges];
  } else {
    finalRanges = requestedRanges;
  }

  if (initialBalance > 0 && actor.role !== "admin" && actor.balanceUsd < initialBalance) {
    res.status(400).json({
      success: false,
      error: { code: "INSUFFICIENT_BALANCE", message: "Your wallet balance is insufficient for this initial credit." },
    });
    return;
  }

  const baseSlug = email.split("@")[0].replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 22) || "sub";
  const safeBase = baseSlug.length >= 3 ? baseSlug : `${baseSlug}usr`;
  let username = safeBase;
  let suffix = 1;
  while (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    username = `${safeBase.slice(0, 26)}${suffix}`;
    suffix += 1;
  }

  const { salt, hash } = hashPassword(password);
  const key = generateUserApiKey();
  const subUser: StoredUser = {
    id: `usr_${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName: name,
    email,
    role: "user",
    passwordSalt: salt,
    passwordHash: hash,
    banned: false,
    rateLimitPerMin: Math.min(actor.rateLimitPerMin || 30, 60),
    notes: `Sub-user of ${actor.username}`,
    apiKeyHash: key.hash,
    apiKeyPrefix: key.prefix,
    createdAt: new Date().toISOString(),
    lastActiveAt: null,
    lifetimeRequests: 0,
    lifetimeOtps: 0,
    balanceUsd: initialBalance,
    totalDepositedUsd: initialBalance,
    totalSpentUsd: 0,
    customOtpCostUsd: null,
    billedMessageIds: [],
    allocationMode: finalAllocationMode,
    allowedRanges: finalRanges,
    allowedNumbers: [],
    isReseller: false,
    parentResellerId: actor.id,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorPendingSecret: null,
    alertSettings: defaultAlertSettings(),
  };

  if (initialBalance > 0) {
    if (actor.role !== "admin") {
      const actorBefore = actor.balanceUsd;
      actor.balanceUsd = roundMoney(actorBefore - initialBalance);
      actor.totalSpentUsd = roundMoney(actor.totalSpentUsd + initialBalance);
      recordBillingTransaction(
        actor,
        "debit",
        initialBalance,
        `Initial transfer to sub-user ${subUser.username}`,
        actor.username,
        actorBefore,
        actor.balanceUsd
      );
    }
    recordBillingTransaction(
      subUser,
      "credit",
      initialBalance,
      `Initial credit from reseller ${actor.username}`,
      actor.username,
      0,
      initialBalance
    );
  }

  store.users.push(subUser);
  persistStoreImmediate();
  res.status(201).json({
    success: true,
    apiKey: key.plainKey,
    user: toPublicUser(subUser),
    walletBalanceUsd: roundMoney(actor.balanceUsd),
  });
});

app.patch("/api/reseller/sub-users/:id", requireResellerOrAdmin, (req: Request, res: Response) => {
  const actor = req.authUser!;
  const sub = store.users.find((u) => u.id === req.params.id);
  if (!sub || (actor.role !== "admin" && sub.parentResellerId !== actor.id)) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Sub-user not found." } });
    return;
  }
  if (typeof req.body?.banned === "boolean") sub.banned = req.body.banned;
  if (typeof req.body?.displayName === "string") {
    sub.displayName = req.body.displayName.trim().slice(0, 60) || sub.displayName;
  }
  if (Array.isArray(req.body?.allowedRanges)) {
    const requested = Array.from(
      new Set<string>(req.body.allowedRanges.map((s: unknown) => String(s || "").trim()).filter(Boolean))
    );
    if (actor.role !== "admin" && actor.allocationMode === "restricted") {
      const allowedSet = new Set(actor.allowedRanges.map((r) => r.toLowerCase()));
      sub.allocationMode = "restricted";
      sub.allowedRanges = requested.filter((r) => allowedSet.has(r.toLowerCase()));
    } else {
      sub.allowedRanges = requested;
      if (req.body?.allocationMode === "all" || req.body?.allocationMode === "restricted") {
        sub.allocationMode = req.body.allocationMode;
      }
    }
  }
  persistStoreImmediate();
  if (sub.banned) {
    disconnectUserSseAndCleanup(sub.id);
  }
  res.json({ success: true, user: toPublicUser(sub) });
});

app.post("/api/reseller/sub-users/:id/transfer", requireResellerOrAdmin, (req: Request, res: Response) => {
  const actor = req.authUser!;
  const sub = store.users.find((u) => u.id === req.params.id);
  if (!sub || (actor.role !== "admin" && sub.parentResellerId !== actor.id)) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Sub-user not found." } });
    return;
  }
  const direction = req.body?.direction === "reclaim" ? "reclaim" : "send";
  const amount = roundMoney(Number(req.body?.amountUsd) || 0);
  const note = String(req.body?.note || "").trim().slice(0, 120);
  if (amount <= 0 || amount > 100000) {
    res.status(400).json({ success: false, error: { code: "INVALID_AMOUNT", message: "Enter a valid positive amount." } });
    return;
  }

  if (direction === "send") {
    if (actor.role !== "admin" && actor.balanceUsd < amount) {
      res.status(400).json({
        success: false,
        error: { code: "INSUFFICIENT_BALANCE", message: "Insufficient wallet balance." },
      });
      return;
    }
    if (actor.role !== "admin") {
      const ab = actor.balanceUsd;
      actor.balanceUsd = roundMoney(ab - amount);
      actor.totalSpentUsd = roundMoney(actor.totalSpentUsd + amount);
      recordBillingTransaction(
        actor,
        "debit",
        amount,
        `Transfer to ${sub.username}${note ? ` (${note})` : ""}`,
        actor.username,
        ab,
        actor.balanceUsd
      );
    }
    const sb = sub.balanceUsd;
    sub.balanceUsd = roundMoney(sb + amount);
    sub.totalDepositedUsd = roundMoney(sub.totalDepositedUsd + amount);
    recordBillingTransaction(
      sub,
      "credit",
      amount,
      `Transfer from ${actor.username}${note ? ` (${note})` : ""}`,
      actor.username,
      sb,
      sub.balanceUsd
    );
  } else {
    if (sub.balanceUsd < amount) {
      res.status(400).json({
        success: false,
        error: { code: "SUB_INSUFFICIENT", message: "Sub-user balance is lower than reclaim amount." },
      });
      return;
    }
    const sb = sub.balanceUsd;
    sub.balanceUsd = roundMoney(sb - amount);
    recordBillingTransaction(
      sub,
      "adjustment",
      amount,
      `Reclaimed by ${actor.username}${note ? ` (${note})` : ""}`,
      actor.username,
      sb,
      sub.balanceUsd
    );
    if (actor.role !== "admin") {
      const ab = actor.balanceUsd;
      actor.balanceUsd = roundMoney(ab + amount);
      recordBillingTransaction(
        actor,
        "refund",
        amount,
        `Reclaimed from ${sub.username}${note ? ` (${note})` : ""}`,
        actor.username,
        ab,
        actor.balanceUsd
      );
    }
  }

  persistStoreImmediate();
  res.json({
    success: true,
    user: toPublicUser(sub),
    walletBalanceUsd: roundMoney(actor.balanceUsd),
  });
});

// ---------------------------------------------------------------------------
// Announcements / Notice Board & Support Tickets
// ---------------------------------------------------------------------------

app.get("/api/notices", requireAuth, (_req: Request, res: Response) => {
  res.json({ success: true, notices: store.announcements.slice(0, 50) });
});

app.post("/api/admin/notices", requireAdmin, (req: Request, res: Response) => {
  const title = String(req.body?.title || "").trim().slice(0, 120);
  const body = String(req.body?.body || "").trim().slice(0, 1500);
  const severity =
    req.body?.severity === "warning" || req.body?.severity === "update" ? req.body.severity : "info";
  const pinned = Boolean(req.body?.pinned);
  if (title.length < 2 || body.length < 2) {
    res.status(400).json({ success: false, error: { code: "INVALID_NOTICE", message: "Title and message are required." } });
    return;
  }
  const notice: AnnouncementItem = {
    id: `ntc_${crypto.randomUUID().slice(0, 8)}`,
    title,
    body,
    severity,
    pinned,
    createdBy: req.authUser!.displayName || req.authUser!.username,
    createdAt: new Date().toISOString(),
  };
  store.announcements.unshift(notice);
  store.announcements = store.announcements.slice(0, 50);
  persistStoreImmediate();
  broadcastOverviewToClients();
  res.status(201).json({ success: true, notice, notices: store.announcements });
});

app.delete("/api/admin/notices/:id", requireAdmin, (req: Request, res: Response) => {
  store.announcements = store.announcements.filter((n) => n.id !== req.params.id);
  persistStoreImmediate();
  broadcastOverviewToClients();
  res.json({ success: true, notices: store.announcements });
});

app.get("/api/tickets", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const list = store.tickets.filter((t) => t.userId === user.id);
  res.json({ success: true, tickets: list });
});

app.post("/api/tickets", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const subject = String(req.body?.subject || "").trim().slice(0, 120);
  const message = String(req.body?.message || "").trim().slice(0, 2000);
  const priority =
    req.body?.priority === "low" || req.body?.priority === "high" ? req.body.priority : "normal";
  if (subject.length < 3 || message.length < 3) {
    res.status(400).json({ success: false, error: { code: "INVALID_TICKET", message: "Subject and message are required." } });
    return;
  }
  const now = new Date().toISOString();
  const ticket: SupportTicket = {
    id: `tkt_${crypto.randomUUID().slice(0, 8)}`,
    userId: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    subject,
    priority,
    status: "open",
    createdAt: now,
    updatedAt: now,
    replies: [
      {
        id: `rep_${crypto.randomUUID().slice(0, 8)}`,
        authorId: user.id,
        authorName: user.displayName || user.username,
        authorRole: user.role,
        message,
        createdAt: now,
      },
    ],
  };
  store.tickets.unshift(ticket);
  store.tickets = store.tickets.slice(0, 500);
  persistStoreImmediate();
  res.status(201).json({ success: true, ticket });
});

app.post("/api/tickets/:id/reply", requireAuth, (req: Request, res: Response) => {
  const user = req.authUser!;
  const ticket = store.tickets.find((t) => t.id === req.params.id && t.userId === user.id);
  if (!ticket) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }
  const message = String(req.body?.message || "").trim().slice(0, 2000);
  if (message.length < 1) {
    res.status(400).json({ success: false, error: { code: "EMPTY_REPLY", message: "Reply cannot be empty." } });
    return;
  }
  const now = new Date().toISOString();
  ticket.replies.push({
    id: `rep_${crypto.randomUUID().slice(0, 8)}`,
    authorId: user.id,
    authorName: user.displayName || user.username,
    authorRole: user.role,
    message,
    createdAt: now,
  });
  ticket.status = "open";
  ticket.updatedAt = now;
  persistStoreImmediate();
  res.json({ success: true, ticket });
});

app.get("/api/admin/tickets", requireAdmin, (_req: Request, res: Response) => {
  res.json({ success: true, tickets: store.tickets });
});

app.post("/api/admin/tickets/:id/reply", requireAdmin, (req: Request, res: Response) => {
  const admin = req.authUser!;
  const ticket = store.tickets.find((t) => t.id === req.params.id);
  if (!ticket) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }
  const message = String(req.body?.message || "").trim().slice(0, 2000);
  if (message.length < 1) {
    res.status(400).json({ success: false, error: { code: "EMPTY_REPLY", message: "Reply cannot be empty." } });
    return;
  }
  const now = new Date().toISOString();
  ticket.replies.push({
    id: `rep_${crypto.randomUUID().slice(0, 8)}`,
    authorId: admin.id,
    authorName: admin.displayName || "Support",
    authorRole: "admin",
    message,
    createdAt: now,
  });
  ticket.status = "answered";
  ticket.updatedAt = now;
  persistStoreImmediate();
  res.json({ success: true, ticket });
});

app.patch("/api/admin/tickets/:id", requireAdmin, (req: Request, res: Response) => {
  const ticket = store.tickets.find((t) => t.id === req.params.id);
  if (!ticket) {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Ticket not found." } });
    return;
  }
  if (req.body?.status === "open" || req.body?.status === "answered" || req.body?.status === "closed") {
    ticket.status = req.body.status;
    ticket.updatedAt = new Date().toISOString();
  }
  persistStoreImmediate();
  res.json({ success: true, ticket });
});

// ---------------------------------------------------------------------------
// Admin Backup & Restore (Accounts + Full Data)
// ---------------------------------------------------------------------------

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function sanitizeStoredUserFromBackup(raw: unknown): StoredUser | null {
  if (!isPlainObject(raw)) return null;
  const id = String(raw.id || "").trim().slice(0, 64);
  const username = String(raw.username || "").trim().slice(0, 48);
  const passwordSalt = String(raw.passwordSalt || "").trim();
  const passwordHash = String(raw.passwordHash || "").trim();
  const apiKeyHash = String(raw.apiKeyHash || "").trim();
  const apiKeyPrefix = String(raw.apiKeyPrefix || "").trim().slice(0, 32);
  if (!id || !username || !passwordSalt || !passwordHash || !apiKeyHash || !apiKeyPrefix) {
    return null;
  }
  const role: UserRole = raw.role === "admin" ? "admin" : "user";
  const base: StoredUser = {
    id,
    username,
    displayName: String(raw.displayName || username).trim().slice(0, 60) || username,
    email: String(raw.email || "").trim().toLowerCase().slice(0, 120),
    role,
    passwordSalt,
    passwordHash,
    banned: Boolean(raw.banned),
    rateLimitPerMin: Math.min(1000, Math.max(1, Math.round(Number(raw.rateLimitPerMin) || 30))),
    notes: String(raw.notes || "").trim().slice(0, 300),
    apiKeyHash,
    apiKeyPrefix,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    lastActiveAt: typeof raw.lastActiveAt === "string" && raw.lastActiveAt ? raw.lastActiveAt : null,
    lifetimeRequests: Math.max(0, Math.floor(Number(raw.lifetimeRequests) || 0)),
    lifetimeOtps: Math.max(0, Math.floor(Number(raw.lifetimeOtps) || 0)),
    balanceUsd: Number(raw.balanceUsd) || 0,
    totalDepositedUsd: Number(raw.totalDepositedUsd) || 0,
    totalSpentUsd: Number(raw.totalSpentUsd) || 0,
    customOtpCostUsd:
      raw.customOtpCostUsd === null || raw.customOtpCostUsd === undefined
        ? null
        : Number(raw.customOtpCostUsd),
    billedMessageIds: Array.isArray(raw.billedMessageIds)
      ? raw.billedMessageIds.map((x) => String(x || "")).filter(Boolean).slice(-MAX_BILLED_MSG_IDS)
      : [],
    allocationMode: raw.allocationMode === "restricted" ? "restricted" : "all",
    allowedRanges: Array.isArray(raw.allowedRanges)
      ? raw.allowedRanges.map((x) => String(x || "").trim().slice(0, 80)).filter(Boolean)
      : [],
    allowedNumbers: Array.isArray(raw.allowedNumbers)
      ? raw.allowedNumbers.map((x) => String(x || "").trim().slice(0, 32)).filter(Boolean)
      : [],
    isReseller: Boolean(raw.isReseller),
    parentResellerId: typeof raw.parentResellerId === "string" && raw.parentResellerId ? raw.parentResellerId : null,
    twoFactorEnabled: Boolean(raw.twoFactorEnabled && raw.twoFactorSecret),
    twoFactorSecret: typeof raw.twoFactorSecret === "string" && raw.twoFactorSecret ? raw.twoFactorSecret : null,
    twoFactorPendingSecret: null,
    alertSettings: isPlainObject(raw.alertSettings)
      ? (raw.alertSettings as unknown as StoredAlertSettings)
      : defaultAlertSettings(),
  };
  return normalizeUserRecord(base);
}

function sanitizeNumberFromBackup(raw: unknown): NumberRecord | null {
  if (!isPlainObject(raw)) return null;
  const number = String(raw.number || "").trim().slice(0, 32);
  if (!number) return null;
  return {
    number,
    range_name: String(raw.range_name || "").trim().slice(0, 80),
    a2p_rate: Math.max(0, Number(raw.a2p_rate) || 0),
    currency: String(raw.currency || "USD").trim().slice(0, 10),
    assigned_at: typeof raw.assigned_at === "string" && raw.assigned_at ? raw.assigned_at : new Date().toISOString(),
  };
}

function sanitizeMessageFromBackup(raw: unknown): MessageRecord | null {
  if (!isPlainObject(raw)) return null;
  const number = String(raw.number || "").trim().slice(0, 32);
  const message = String(raw.message || "").trim();
  if (!number || !message) return null;
  const source = String(raw.source || "Unknown").trim().slice(0, 60);
  const receivedAt =
    typeof raw.received_at === "string" && raw.received_at ? raw.received_at : new Date().toISOString();
  const fp =
    typeof raw.fingerprint === "string" && raw.fingerprint
      ? raw.fingerprint
      : computeMessageFingerprint({ received_at: receivedAt, number, source, message });
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 64) : `msg_${fp.slice(0, 14)}`,
    fingerprint: fp,
    source,
    number,
    message,
    otpCode: typeof raw.otpCode === "string" ? raw.otpCode : extractOtpCode(message),
    rate: Math.max(0, Number(raw.rate) || 0),
    currency: String(raw.currency || "USD").trim().slice(0, 10),
    status: String(raw.status || "delivered").trim().slice(0, 32),
    type: String(raw.type || "a2p").trim().slice(0, 16),
    range_name: String(raw.range_name || "").trim().slice(0, 80),
    received_at: receivedAt,
    via: raw.via === "webhook" ? "webhook" : "poll",
  };
}

app.get("/api/admin/backup/summary", requireAdmin, (_req: Request, res: Response) => {
  const approxSizeBytes = Buffer.byteLength(JSON.stringify(store), "utf8");
  res.json({
    success: true,
    counts: {
      users: store.users.length,
      numbers: store.numbers.length,
      messages: store.messages.length,
      billingTransactions: store.billingTransactions.length,
      depositRequests: store.depositRequests.length,
      rangePricing: store.rangePricing.length,
      announcements: store.announcements.length,
      tickets: store.tickets.length,
      apiLogs: store.apiLogs.length,
      webhookLogs: store.webhookLogs.length,
      requestLogs: store.requestLogs.length,
      activity: store.activity.length,
    },
    approxSizeBytes,
  });
});

app.get("/api/admin/backup/export", requireAdmin, (req: Request, res: Response) => {
  const scope = req.query.scope === "users" ? "users" : "all";
  const payloadData: Partial<StoreData> =
    scope === "users"
      ? {
          users: store.users,
          billingSettings: store.billingSettings,
          billingTransactions: store.billingTransactions,
          depositRequests: store.depositRequests,
          rangePricing: store.rangePricing,
          announcements: store.announcements,
          tickets: store.tickets,
        }
      : {
          users: store.users,
          numbers: store.numbers,
          messages: store.messages,
          requestLogs: store.requestLogs,
          apiLogs: store.apiLogs,
          billingSettings: store.billingSettings,
          billingTransactions: store.billingTransactions,
          depositRequests: store.depositRequests,
          numberRequests: store.numberRequests,
          retentionSettings: store.retentionSettings,
          activity: store.activity,
          webhookLogs: store.webhookLogs,
          dailyEarningsUsd: store.dailyEarningsUsd,
          ivasmsSettings: {
            ...store.ivasmsSettings,
            savedApiKey: undefined,
            savedWebhookSecret: undefined,
          },
          ivasmsStatistics: store.ivasmsStatistics,
          rangePricing: store.rangePricing,
          announcements: store.announcements,
          tickets: store.tickets,
        };

  const dataJson = JSON.stringify(payloadData);
  const checksum = crypto.createHash("sha256").update(dataJson).digest("hex");

  const envelope = {
    format: "19-20-sms-panel-backup",
    version: 1,
    scope,
    exportedAt: new Date().toISOString(),
    exportedBy: req.authUser!.username,
    checksum,
    data: payloadData,
  };

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `19-20-sms-panel-${scope}-backup-${stamp}.json`;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(JSON.stringify(envelope, null, 2));

  pushActivity({
    type: "system",
    title: "Backup exported",
    detail: `Admin "${req.authUser!.username}" exported ${scope} backup (${store.users.length} users)`,
  });
});

app.post(
  "/api/admin/backup/import",
  requireAdmin,
  express.json({ limit: "25mb" }),
  (req: Request, res: Response) => {
    const mode: "merge" | "replace" = req.body?.mode === "replace" ? "replace" : "merge";
    const backup = req.body?.backup;

    if (!isPlainObject(backup) || backup.format !== "19-20-sms-panel-backup" || !isPlainObject(backup.data)) {
      res.status(400).json({
        success: false,
        error: {
          code: "INVALID_BACKUP",
          message: "Invalid backup file format. Expected a 19-20-sms-panel backup JSON.",
        },
      });
      return;
    }

    const rawData = backup.data;
    if (backup.checksum !== undefined && backup.checksum !== null && backup.checksum !== "") {
      if (typeof backup.checksum !== "string" || !/^[a-f0-9]{64}$/i.test(backup.checksum)) {
        res.status(400).json({
          success: false,
          error: {
            code: "CHECKSUM_MISMATCH",
            message: "Backup integrity check failed. Invalid checksum format.",
          },
        });
        return;
      }
      const actual = crypto.createHash("sha256").update(JSON.stringify(rawData)).digest("hex");
      const provided = backup.checksum.toLowerCase();
      if (actual.length !== provided.length || !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(provided))) {
        res.status(400).json({
          success: false,
          error: {
            code: "CHECKSUM_MISMATCH",
            message: "Backup integrity check failed. The file may be corrupted or modified.",
          },
        });
        return;
      }
    }

    const currentAdmin = req.authUser!;
    const backupScope = backup.scope === "users" ? "users" : "all";

    const importedUsers: StoredUser[] = Array.isArray(rawData.users)
      ? rawData.users.map(sanitizeStoredUserFromBackup).filter((u): u is StoredUser => u !== null)
      : [];
    const importedNumbers: NumberRecord[] = Array.isArray(rawData.numbers)
      ? rawData.numbers.map(sanitizeNumberFromBackup).filter((n): n is NumberRecord => n !== null)
      : [];
    const importedMessages: MessageRecord[] = Array.isArray(rawData.messages)
      ? rawData.messages.map(sanitizeMessageFromBackup).filter((m): m is MessageRecord => m !== null)
      : [];

    if (mode === "replace" && importedUsers.length === 0) {
      res.status(400).json({
        success: false,
        error: {
          code: "NO_VALID_USERS",
          message: "Backup contains no valid user accounts. Replace aborted to prevent lockout.",
        },
      });
      return;
    }

    let usersAdded = 0;
    let usersUpdated = 0;
    let numbersAdded = 0;
    let messagesAdded = 0;
    let transactionsAdded = 0;
    let depositsAdded = 0;
    let ticketsAdded = 0;
    let noticesAdded = 0;
    let pricingAdded = 0;

    if (mode === "replace") {
      // Deduplicate users by username and email to prevent corrupted backups from introducing duplicates
      const dedupUsers: StoredUser[] = [];
      const seenUsernames = new Set<string>();
      const seenEmails = new Set<string>();
      for (const u of importedUsers) {
        const uKey = u.username.toLowerCase();
        const eKey = u.email ? u.email.toLowerCase() : "";
        if (seenUsernames.has(uKey)) continue;
        if (eKey && seenEmails.has(eKey)) continue;
        seenUsernames.add(uKey);
        if (eKey) seenEmails.add(eKey);
        dedupUsers.push(u);
      }
      store.users = dedupUsers;
      // Preserve currently signed-in admin if backup doesn't include them (prevents lockout)
      if (!store.users.some((u) => u.id === currentAdmin.id)) {
        const hasSameUsername = store.users.find(
          (u) => u.username.toLowerCase() === currentAdmin.username.toLowerCase()
        );
        if (hasSameUsername) {
          hasSameUsername.role = "admin";
          hasSameUsername.banned = false;
        } else {
          store.users.unshift(currentAdmin);
        }
      } else {
        const self = store.users.find((u) => u.id === currentAdmin.id)!;
        self.role = "admin";
        self.banned = false;
      }
      usersAdded = store.users.length;

      if (backupScope === "all") {
        if (Array.isArray(rawData.numbers)) {
          store.numbers = importedNumbers;
          numbersAdded = importedNumbers.length;
        }
        if (Array.isArray(rawData.messages)) {
          store.messages = importedMessages.slice(0, MAX_MESSAGES);
          messagesAdded = store.messages.length;
        }
        if (Array.isArray(rawData.requestLogs)) {
          store.requestLogs = (rawData.requestLogs as RequestLogEntry[]).slice(-MAX_REQUEST_LOGS);
        }
        if (Array.isArray(rawData.apiLogs)) {
          store.apiLogs = (rawData.apiLogs as ApiLogEntry[]).slice(0, MAX_API_LOGS);
        }
        if (isPlainObject(rawData.retentionSettings)) {
          store.retentionSettings = {
            ...defaultStore().retentionSettings,
            ...(rawData.retentionSettings as unknown as Partial<RetentionSettings>),
          };
        }
        if (Array.isArray(rawData.activity)) {
          store.activity = (rawData.activity as ActivityEvent[]).slice(0, MAX_ACTIVITY);
        }
        if (Array.isArray(rawData.webhookLogs)) {
          store.webhookLogs = (rawData.webhookLogs as WebhookLogEntry[]).slice(0, MAX_WEBHOOK_LOGS);
        }
        if (typeof rawData.dailyEarningsUsd === "number" && Number.isFinite(rawData.dailyEarningsUsd)) {
          store.dailyEarningsUsd = Math.max(0, rawData.dailyEarningsUsd);
        }
        if (isPlainObject(rawData.ivasmsSettings)) {
          const candBase = validateIvasmsBaseUrl(String(rawData.ivasmsSettings.baseUrl || ""));
          store.ivasmsSettings = {
            ...defaultStore().ivasmsSettings,
            ...(rawData.ivasmsSettings as unknown as Partial<IvasmsSettings>),
            baseUrl: candBase || store.ivasmsSettings.baseUrl,
          };
        }
        if (isPlainObject(rawData.ivasmsStatistics)) {
          store.ivasmsStatistics = rawData.ivasmsStatistics as unknown as IvasmsStatisticsSnapshot;
        }
      }

      if (isPlainObject(rawData.billingSettings)) {
        store.billingSettings = {
          ...defaultStore().billingSettings,
          ...(rawData.billingSettings as unknown as Partial<BillingSettings>),
        };
      }
      if (Array.isArray(rawData.billingTransactions)) {
        store.billingTransactions = (rawData.billingTransactions as BillingTransaction[]).slice(0, MAX_BILLING_TXS);
        transactionsAdded = store.billingTransactions.length;
      }
      if (Array.isArray(rawData.depositRequests)) {
        store.depositRequests = (rawData.depositRequests as DepositRequest[]).slice(0, MAX_DEPOSIT_REQUESTS);
        depositsAdded = store.depositRequests.length;
      }
      if (Array.isArray(rawData.rangePricing)) {
        store.rangePricing = rawData.rangePricing as RangePricingRule[];
        pricingAdded = store.rangePricing.length;
      }
      if (Array.isArray(rawData.announcements)) {
        store.announcements = (rawData.announcements as AnnouncementItem[]).slice(0, 50);
        noticesAdded = store.announcements.length;
      }
      if (Array.isArray(rawData.tickets)) {
        store.tickets = (rawData.tickets as SupportTicket[]).slice(0, 500);
        ticketsAdded = store.tickets.length;
      }
      if (Array.isArray(rawData.numberRequests)) {
        store.numberRequests = (rawData.numberRequests as NumberRequest[]).slice(0, 1000);
      }
    } else {
      // MERGE mode
      for (const incoming of importedUsers) {
        const idx = store.users.findIndex(
          (u) =>
            u.id === incoming.id ||
            u.username.toLowerCase() === incoming.username.toLowerCase() ||
            (incoming.email && u.email && u.email.toLowerCase() === incoming.email.toLowerCase())
        );
        if (idx >= 0) {
          const existing = store.users[idx];
          const isSelf = existing.id === currentAdmin.id;
          const usernameTaken = store.users.some(
            (u, i) => i !== idx && u.username.toLowerCase() === incoming.username.toLowerCase()
          );
          const emailTaken =
            Boolean(incoming.email) &&
            store.users.some(
              (u, i) => i !== idx && u.email && u.email.toLowerCase() === incoming.email.toLowerCase()
            );
          store.users[idx] = {
            ...incoming,
            id: existing.id,
            username: usernameTaken ? existing.username : incoming.username,
            email: emailTaken ? existing.email : incoming.email,
            role: isSelf ? "admin" : incoming.role,
            banned: isSelf ? false : incoming.banned,
          };
          usersUpdated += 1;
        } else {
          store.users.push(incoming);
          usersAdded += 1;
        }
      }

      const existingNums = new Map(store.numbers.map((n, i) => [n.number, i]));
      for (const n of importedNumbers) {
        const idx = existingNums.get(n.number);
        if (idx !== undefined) {
          store.numbers[idx] = n;
        } else {
          store.numbers.push(n);
          existingNums.set(n.number, store.numbers.length - 1);
          numbersAdded += 1;
        }
      }

      const msgFps = new Set(store.messages.map((m) => m.fingerprint));
      const msgIds = new Set(store.messages.map((m) => m.id));
      for (const m of importedMessages) {
        if (msgFps.has(m.fingerprint) || msgIds.has(m.id)) continue;
        store.messages.push(m);
        msgFps.add(m.fingerprint);
        msgIds.add(m.id);
        messagesAdded += 1;
      }
      store.messages.sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
      if (store.messages.length > MAX_MESSAGES) {
        store.messages = store.messages.slice(0, MAX_MESSAGES);
      }

      if (Array.isArray(rawData.billingTransactions)) {
        const txIds = new Set(store.billingTransactions.map((t) => t.id));
        for (const tx of rawData.billingTransactions as BillingTransaction[]) {
          if (!isPlainObject(tx) || !tx.id || txIds.has(tx.id)) continue;
          store.billingTransactions.push(tx);
          txIds.add(tx.id);
          transactionsAdded += 1;
        }
        store.billingTransactions.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        store.billingTransactions = store.billingTransactions.slice(0, MAX_BILLING_TXS);
      }

      if (Array.isArray(rawData.depositRequests)) {
        const depIds = new Set(store.depositRequests.map((d) => d.id));
        for (const dep of rawData.depositRequests as DepositRequest[]) {
          if (!isPlainObject(dep) || !dep.id || depIds.has(dep.id)) continue;
          store.depositRequests.push(dep);
          depIds.add(dep.id);
          depositsAdded += 1;
        }
        store.depositRequests.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        store.depositRequests = store.depositRequests.slice(0, MAX_DEPOSIT_REQUESTS);
      }

      if (Array.isArray(rawData.rangePricing)) {
        for (const rule of rawData.rangePricing as RangePricingRule[]) {
          if (!isPlainObject(rule) || !rule.rangeName) continue;
          const idx = store.rangePricing.findIndex(
            (r) => r.rangeName.toLowerCase() === String(rule.rangeName).toLowerCase()
          );
          if (idx >= 0) {
            store.rangePricing[idx] = rule;
          } else {
            store.rangePricing.push(rule);
            pricingAdded += 1;
          }
        }
      }

      if (Array.isArray(rawData.announcements)) {
        const nIds = new Set(store.announcements.map((a) => a.id));
        for (const a of rawData.announcements as AnnouncementItem[]) {
          if (!isPlainObject(a) || !a.id || nIds.has(a.id)) continue;
          store.announcements.push(a);
          nIds.add(a.id);
          noticesAdded += 1;
        }
        store.announcements.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        store.announcements = store.announcements.slice(0, 50);
      }

      if (Array.isArray(rawData.tickets)) {
        const tIds = new Set(store.tickets.map((t) => t.id));
        for (const t of rawData.tickets as SupportTicket[]) {
          if (!isPlainObject(t) || !t.id || tIds.has(t.id)) continue;
          store.tickets.push(t);
          tIds.add(t.id);
          ticketsAdded += 1;
        }
        store.tickets.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        store.tickets = store.tickets.slice(0, 500);
      }

      if (Array.isArray(rawData.numberRequests)) {
        const nrIds = new Set(store.numberRequests.map((r) => r.id));
        for (const r of rawData.numberRequests as NumberRequest[]) {
          if (!isPlainObject(r) || !r.id || nrIds.has(r.id)) continue;
          store.numberRequests.push(r);
          nrIds.add(r.id);
        }
        store.numberRequests.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        store.numberRequests = store.numberRequests.slice(0, 1000);
      }

      if (Array.isArray(rawData.apiLogs)) {
        const lIds = new Set(store.apiLogs.map((l) => l.id));
        for (const l of rawData.apiLogs as ApiLogEntry[]) {
          if (!isPlainObject(l) || !l.id || lIds.has(l.id)) continue;
          store.apiLogs.push(l);
          lIds.add(l.id);
        }
        store.apiLogs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
        store.apiLogs = store.apiLogs.slice(0, MAX_API_LOGS);
      }

      if (Array.isArray(rawData.webhookLogs)) {
        const wIds = new Set(store.webhookLogs.map((w) => w.id));
        for (const w of rawData.webhookLogs as WebhookLogEntry[]) {
          if (!isPlainObject(w) || !w.id || wIds.has(w.id)) continue;
          store.webhookLogs.push(w);
          wIds.add(w.id);
        }
        store.webhookLogs.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
        store.webhookLogs = store.webhookLogs.slice(0, MAX_WEBHOOK_LOGS);
      }

      if (isPlainObject(rawData.billingSettings)) {
        store.billingSettings = {
          ...store.billingSettings,
          ...(rawData.billingSettings as unknown as Partial<BillingSettings>),
        };
      }
      if (isPlainObject(rawData.retentionSettings)) {
        store.retentionSettings = {
          ...store.retentionSettings,
          ...(rawData.retentionSettings as unknown as Partial<RetentionSettings>),
        };
      }
      if (isPlainObject(rawData.ivasmsSettings)) {
        const candBase = validateIvasmsBaseUrl(String(rawData.ivasmsSettings.baseUrl || ""));
        store.ivasmsSettings = {
          ...store.ivasmsSettings,
          ...(rawData.ivasmsSettings as unknown as Partial<IvasmsSettings>),
          baseUrl: candBase || store.ivasmsSettings.baseUrl,
        };
      }
      if (isPlainObject(rawData.ivasmsStatistics) && !store.ivasmsStatistics) {
        store.ivasmsStatistics = rawData.ivasmsStatistics as unknown as IvasmsStatisticsSnapshot;
      }
    }

    restartPoller();
    persistStoreImmediate();
    broadcastOverviewToClients();
    pushActivity({
      type: "system",
      title: `Backup imported (${mode})`,
      detail: `Added ${usersAdded} users (updated ${usersUpdated}), ${numbersAdded} numbers, ${messagesAdded} messages`,
    });

    res.json({
      success: true,
      mode,
      summary: {
        usersAdded,
        usersUpdated,
        numbersAdded,
        messagesAdded,
        transactionsAdded,
        depositsAdded,
        ticketsAdded,
        noticesAdded,
        pricingAdded,
        totalUsers: store.users.length,
        totalNumbers: store.numbers.length,
        totalMessages: store.messages.length,
      },
    });
  }
);

// Lightweight health check endpoint for cPanel/proxy verification
app.get("/api/health", (_req, res) => {
  const resolved = resolveFrontendDist();
  let frontendAssetsCount = 0;
  if (resolved.exists) {
    try {
      const assetsDir = path.join(resolved.distDir, "assets");
      if (fs.existsSync(assetsDir)) {
        frontendAssetsCount = fs.readdirSync(assetsDir).length;
      }
    } catch {
      frontendAssetsCount = 0;
    }
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.json({
    status: "ok",
    frontendBuilt: resolved.exists,
    frontendAssetsCount,
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// ---------------------------------------------------------------------------
// Frontend Serving (Vite in dev, static dist in prod)
// ---------------------------------------------------------------------------

function bindServer(target: number | string, allowEphemeralFallback: boolean): void {
  const onListening = () => {
    const label =
      typeof target === "string"
        ? `socket/passenger (${target})`
        : `http://0.0.0.0:${target}`;
    console.log(`19-20 sms panel listening on ${label}`);
  };

  const server =
    typeof target === "string"
      ? app.listen(target, onListening)
      : app.listen(target, "0.0.0.0", onListening);

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      if (typeof target === "number" && allowEphemeralFallback) {
        console.warn(`[server] Port ${target} is in use; retrying on an available port...`);
        bindServer(0, false);
        return;
      }
      console.error(
        `[server] Address/port ${target} is already in use. Set a free PORT environment variable or restart the app.`
      );
      return;
    }
    if (err.code === "EACCES") {
      console.error(`[server] Permission denied binding to ${target}. Check PORT / socket permissions.`);
      return;
    }
    console.error("[server] HTTP server error:", err);
  });
}

function resolveFrontendDist(): { distDir: string; indexHtmlPath: string; exists: boolean } {
  const candidates = [
    path.resolve(APP_ROOT, "dist"),
    path.resolve(process.cwd(), "dist"),
    ...(process.argv[1] ? [path.resolve(path.dirname(path.resolve(process.argv[1])), "dist")] : []),
    path.resolve(APP_ROOT, "dist", "dist"),
  ];
  for (const dir of candidates) {
    const idx = path.resolve(dir, "index.html");
    if (fs.existsSync(idx)) {
      return { distDir: dir, indexHtmlPath: idx, exists: true };
    }
  }
  const fallbackDir = path.resolve(APP_ROOT, "dist");
  return {
    distDir: fallbackDir,
    indexHtmlPath: path.resolve(fallbackDir, "index.html"),
    exists: false,
  };
}

async function startServer(): Promise<void> {
  const { exists: hasDist } = resolveFrontendDist();
  let useProdStatic =
    process.env.NODE_ENV === "production" ||
    !fs.existsSync(path.resolve(APP_ROOT, "vite.config.ts"));

  // Return clean JSON 404 for unknown API endpoints instead of SPA HTML (dev and prod)
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });

  if (!useProdStatic) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch {
      useProdStatic = true;
    }
  }

  if (useProdStatic) {
    if (!hasDist) {
      console.warn(
        `[frontend] Production build not found (checked APP_ROOT=${APP_ROOT}, cwd=${process.cwd()}). Extract dist.zip directly into the app root so dist/index.html sits next to server.js.`
      );
    }

    // Dynamically serve static files from the resolved dist directory so assets work
    // even if dist/ is extracted or replaced after server startup.
    const staticHandlers = new Map<string, express.RequestHandler>();
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      if (req.path === "/api" || req.path.startsWith("/api/")) {
        next();
        return;
      }
      const resolved = resolveFrontendDist();
      if (!resolved.exists) {
        next();
        return;
      }
      let handler = staticHandlers.get(resolved.distDir);
      if (!handler) {
        handler = express.static(resolved.distDir, {
          index: "index.html",
          setHeaders: (staticRes, filePath) => {
            if (filePath.endsWith(".html")) {
              staticRes.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
              staticRes.setHeader("Pragma", "no-cache");
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              staticRes.setHeader("Cache-Control", "public, max-age=604800, immutable");
            }
          },
        });
        staticHandlers.set(resolved.distDir, handler);
      }
      handler(req, res, next);
    });

    // Avoid serving index.html with text/html MIME for missing static asset files
    app.get("/assets/*", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).send("Asset not found");
    });

    // SPA client-side routing fallback for all non-API GET requests
    app.get("*", (req, res) => {
      const resolved = resolveFrontendDist();
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      if (resolved.exists) {
        res.sendFile(resolved.indexHtmlPath, (err) => {
          if (err && !res.headersSent) {
            console.error(`[frontend] Failed to serve ${resolved.indexHtmlPath} for ${req.path}:`, err);
            res.status(500).send("Unable to load application frontend.");
          }
        });
      } else {
        res
          .status(503)
          .type("text/plain")
          .send("Frontend build missing (dist/index.html not found). Extract dist.zip next to server.js and restart the app.");
      }
    });
  }

  bindServer(PORT, !HAS_EXPLICIT_PORT);
}

process.on("SIGTERM", () => {
  persistStoreImmediate();
  process.exit(0);
});

process.on("SIGINT", () => {
  persistStoreImmediate();
  process.exit(0);
});

process.on("unhandledRejection", (reason) => {
  console.error("[runtime] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  persistStoreImmediate();
  console.error("[runtime] Uncaught exception:", err);
});

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

export default app;
