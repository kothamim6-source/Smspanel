import { useState } from "react";
import { Copy, Check, KeyRound, RefreshCw, ScrollText, Code2 } from "lucide-react";
import { apiRequest } from "../api";
import type { PublicUser } from "../types";
import { ApiLogsPanel } from "./ApiLogsPanel";

interface ApiDocsTabProps {
  user: PublicUser;
  freshApiKey: string | null;
  onKeyRotated: (plainKey: string, updatedUser: PublicUser) => void;
}

type Lang = "curl" | "node" | "python";

export function ApiDocsTab({
  user,
  freshApiKey,
  onKeyRotated,
}: ApiDocsTabProps) {
  const [subTab, setSubTab] = useState<"docs" | "logs">("docs");
  const [lang, setLang] = useState<Lang>("curl");
  const [rotating, setRotating] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const origin = window.location.origin;
  const displayKey = freshApiKey || user.apiKeyPrefix || "pk_live_YOUR_API_KEY";

  async function handleRotateKey() {
    setRotating(true);
    setError(null);
    try {
      const res = await apiRequest<{ apiKey: string; user: PublicUser }>(
        "/api/auth/regenerate-key",
        { method: "POST" }
      );
      onKeyRotated(res.apiKey, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate key.");
    } finally {
      setRotating(false);
    }
  }

  async function copyText(text: string, type: "key" | "code") {
    try {
      await navigator.clipboard.writeText(text);
      if (type === "key") {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 1500);
      } else {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1500);
      }
    } catch {
      // ignore clipboard errors
    }
  }

  const snippets: Record<Lang, string> = {
    curl: `# 1. See active working ranges (hot traffic)
curl -H "X-API-Key: ${displayKey}" \\
  "${origin}/api/v1/hot-ranges?limit=10"

# 2. Request numbers from a working range (admin approves)
curl -X POST -H "X-API-Key: ${displayKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"rangeName":"MOZAMBIQUE 258","requestedCount":10,"serviceNote":"WhatsApp"}' \\
  "${origin}/api/v1/number-requests"

# 3. List your assigned numbers (with OTP counts)
curl -H "Authorization: Bearer ${displayKey}" \\
  "${origin}/api/v1/numbers?per_page=50"

# 4. Automation OTP pull with instant long-polling (waits up to 20s)
curl -H "X-API-Key: ${displayKey}" \\
  "${origin}/api/v1/otp?number=258840000001&wait=20"`,
    node: `const API_BASE = "${origin}/api/v1";
const API_KEY = process.env.SMS_PANEL_API_KEY;
const headers = { "X-API-Key": API_KEY, Accept: "application/json" };

// 1. Fetch your assigned numbers
const { data: numbers } = await fetch(\`\${API_BASE}/numbers?per_page=50\`, { headers }).then((r) => r.json());
const targetNumber = numbers[0]?.number;

// 2. Wait up to 20s for a live OTP on that number
const otpRes = await fetch(
  \`\${API_BASE}/otp?number=\${encodeURIComponent(targetNumber)}&wait=20\`,
  { headers }
).then((r) => r.json());

console.log(otpRes.found, otpRes.otp_code, otpRes.data);`,
    python: `import os
import requests

API_BASE = "${origin}/api/v1"
headers = {
    "X-API-Key": os.environ["SMS_PANEL_API_KEY"],
    "Accept": "application/json",
}

# 1. Fetch assigned numbers
numbers = requests.get(f"{API_BASE}/numbers?per_page=50", headers=headers, timeout=15).json()["data"]
target = numbers[0]["number"]

# 2. Long-poll for OTP (returns immediately when an OTP arrives, max 20s wait)
otp_res = requests.get(
    f"{API_BASE}/otp",
    params={"number": target, "wait": 20},
    headers=headers,
    timeout=30,
).json()
print(otp_res["found"], otp_res["otp_code"], otp_res["data"])`,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#0F1629] border border-[#1E2A45] rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab("docs")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === "docs"
                ? "bg-[#19233D] text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>API Key &amp; Docs</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("logs")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === "logs"
                ? "bg-[#19233D] text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span>Request Logs</span>
          </button>
        </div>
        <span className="text-xs text-slate-400 font-mono tabular-nums">
          Auth: Bearer or X-API-Key · {user.rateLimitPerMin} req/min
        </span>
      </div>

      {subTab === "logs" ? (
        <ApiLogsPanel mode="user" />
      ) : (
      <>
      {/* Personal API Key Card */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-blue-400 text-xs font-medium mb-1">
              <KeyRound className="h-4 w-4" />
              <span>Your API Key</span>
            </div>
            <h2 className="text-base font-semibold text-white">
              Automation API Token
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-xl">
              Pass this key using <code className="font-mono text-slate-300">Authorization: Bearer &lt;key&gt;</code> or{" "}
              <code className="font-mono text-slate-300">X-API-Key: &lt;key&gt;</code> on any{" "}
              <code className="font-mono text-slate-300">/api/v1/*</code> endpoint. Full keys are only displayed right after creation or rotation.
            </p>
          </div>
          <button
            type="button"
            disabled={rotating}
            onClick={handleRotateKey}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${rotating ? "animate-spin" : ""}`} />
            <span>{rotating ? "Rotating..." : "Regenerate Key"}</span>
          </button>
        </div>

        <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex-1 rounded-lg bg-[#090D16] border border-[#1E2A45] px-4 py-2.5 font-mono text-xs text-violet-300 break-all">
            {displayKey}
          </div>
          {freshApiKey && (
            <button
              type="button"
              onClick={() => copyText(freshApiKey, "key")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#19233D] border border-[#2B3B63] hover:bg-[#223052] px-4 py-2.5 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
            >
              {copiedKey ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Key</span>
                </>
              )}
            </button>
          )}
        </div>

        {freshApiKey && (
          <p className="mt-2 text-xs text-amber-300">
            Save this key now — it will not be shown again once you leave this session.
          </p>
        )}

        {error && (
          <p className="mt-3 text-xs text-red-300">{error}</p>
        )}

        <div className="mt-6 pt-5 border-t border-[#1E2A45] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <p className="text-slate-500">Rate Limit</p>
            <p className="mt-1 font-mono text-white tabular-nums">
              {user.rateLimitPerMin} req / min
            </p>
          </div>
          <div>
            <p className="text-slate-500">24h Requests</p>
            <p className="mt-1 font-mono text-white tabular-nums">
              {user.last24hRequests.toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-slate-500">24h OTPs Delivered</p>
            <p className="mt-1 font-mono text-white tabular-nums">
              {user.last24hOtps.toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Lifetime OTPs / Req</p>
            <p className="mt-1 font-mono text-white tabular-nums">
              {user.lifetimeOtps.toLocaleString()} / {user.lifetimeRequests.toLocaleString()}
            </p>
          </div>
        </div>
      </section>

      {/* Endpoint Reference */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#1E2A45]">
          <h2 className="text-sm font-semibold text-white">REST Endpoints</h2>
        </div>
        <div className="divide-y divide-[#18233D] text-xs">
          {[
            {
              method: "GET",
              path: "/api/v1/otp",
              desc: "Automation-friendly flat OTP endpoint. Supports instant long-polling (wait=1..25 seconds) so scripts receive OTP + number immediately when it arrives.",
              query: "?number=&source=&since=&wait=20&limit=10",
            },
            {
              method: "GET",
              path: "/api/v1/numbers",
              desc: "Returns paginated numbers assigned to your account, including range_name, otp_count, and last_otp_at.",
              query: "?page=1&per_page=50&search=",
            },
            {
              method: "POST",
              path: "/api/v1/numbers/flag",
              desc: "Report a bad/non-working number directly from automation tools (body: { number, flagged?, reason?, note?, tag? }).",
              query: "",
            },
            {
              method: "GET",
              path: "/api/v1/numbers/export",
              desc: "Download all matching assigned numbers as plain text (.txt, one per line) or CSV (.csv) with tags, notes, and expiry.",
              query: "?format=txt|csv&search=&tag=&flagged=1",
            },
            {
              method: "GET",
              path: "/api/v1/hot-ranges",
              desc: "Lists actively working ranges with success rate, 1h/24h counts, and optional per-service OTP ranking.",
              query: "?limit=20&sort=rate&service=Facebook",
            },
            {
              method: "POST",
              path: "/api/v1/number-requests",
              desc: "Submits a request for numbers from a range (rangeName, requestedCount, optional serviceNote) for admin approval.",
              query: "",
            },
            {
              method: "GET",
              path: "/api/v1/number-requests",
              desc: "Lists your number requests, approval status, and approved assigned numbers.",
              query: "",
            },
            {
              method: "GET",
              path: "/api/v1/messages",
              desc: "Returns newest-first SMS messages with extracted otp_code for your assigned numbers.",
              query: "?number=&otp_only=1&source=&start_date=&end_date=&per_page=20",
            },
            {
              method: "GET",
              path: "/api/v1/statistics",
              desc: "Returns gateway summary, top numbers, top services, and your account usage metrics.",
              query: "",
            },
            {
              method: "GET",
              path: "/api/v1/me",
              desc: "Returns your profile status, rate limit, and lifetime usage counts.",
              query: "",
            },
          ].map((ep) => (
            <div
              key={ep.path}
              className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="space-y-1">
                <div className="font-mono text-slate-100">
                  <span className="text-blue-400 font-semibold mr-2">
                    {ep.method}
                  </span>
                  <span>{ep.path}</span>
                  {ep.query && (
                    <span className="text-slate-500">{ep.query}</span>
                  )}
                </div>
                <p className="text-slate-400">{ep.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Code Examples */}
      <section className="rounded-xl bg-[#0F1629] border border-[#1E2A45] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-3.5 border-b border-[#1E2A45]">
          <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-[#1E2A45] rounded-lg">
            {(["curl", "node", "python"] as Lang[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setLang(item)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer ${
                  lang === item
                    ? "bg-[#19233D] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {item === "curl" ? "cURL" : item === "node" ? "Node.js" : "Python"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => copyText(snippets[lang], "code")}
            className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            {copiedCode ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy snippet</span>
              </>
            )}
          </button>
        </div>
        <pre className="p-6 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed bg-[#090D16]">
          <code>{snippets[lang]}</code>
        </pre>
      </section>
      </>
      )}
    </div>
  );
}
