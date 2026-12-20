import React, { useState } from "react";
import { ShieldCheck, KeyRound, UserPlus, LogIn } from "lucide-react";
import { apiRequest, setSessionToken } from "../api";
import type { PublicUser, SetupStatus } from "../types";

interface AuthViewProps {
  setupStatus: SetupStatus;
  isSetupRoute: boolean;
  onAuthenticated: (user: PublicUser, newApiKey?: string) => void;
}

type AuthMode = "login" | "register" | "setup";

export function AuthView({
  setupStatus,
  isSetupRoute,
  onAuthenticated,
}: AuthViewProps) {
  const showSetupForm = isSetupRoute && setupStatus.adminClaimRequired;
  const [mode, setMode] = useState<AuthMode>(showSetupForm ? "setup" : "login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeMode: AuthMode = showSetupForm ? "setup" : mode === "setup" ? "login" : mode;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (activeMode === "setup") {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          apiKey: string;
        }>("/api/auth/claim-admin", {
          method: "POST",
          body: JSON.stringify({ username, password, email }),
        });
        setSessionToken(res.token);
        if (window.location.hash === "#setup") {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }
        onAuthenticated(res.user, res.apiKey);
      } else if (activeMode === "register") {
        const res = await apiRequest<{
          token: string;
          user: PublicUser;
          apiKey: string;
        }>("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({ name, email, password }),
        });
        setSessionToken(res.token);
        onAuthenticated(res.user, res.apiKey);
      } else if (twoFactorToken) {
        const res = await apiRequest<{ token: string; user: PublicUser }>(
          "/api/auth/2fa/verify-login",
          {
            method: "POST",
            body: JSON.stringify({ tempToken: twoFactorToken, code: twoFactorCode }),
          }
        );
        setSessionToken(res.token);
        setTwoFactorToken(null);
        setTwoFactorCode("");
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{
          token?: string;
          user?: PublicUser;
          requiresTwoFactor?: boolean;
          tempToken?: string;
        }>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        if (res.requiresTwoFactor && res.tempToken) {
          setTwoFactorToken(res.tempToken);
          setTwoFactorCode("");
          return;
        }
        if (res.token && res.user) {
          setSessionToken(res.token);
          onAuthenticated(res.user);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col justify-center px-6 py-12 relative overflow-hidden">
      {/* Subtle blue-violet ambient lighting */}
      <div
        className="pointer-events-none absolute -top-40 left-1/4 h-[420px] w-[520px] rounded-full opacity-20 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(59,130,246,0.65) 0%, rgba(139,92,246,0.35) 50%, transparent 75%)",
        }}
      />
      <div
        className="pointer-events-none absolute -bottom-48 right-1/4 h-[420px] w-[520px] rounded-full opacity-15 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(139,92,246,0.65) 0%, rgba(59,130,246,0.25) 55%, transparent 78%)",
        }}
      />

      <div className="relative z-10 w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        {/* Left brand narrative */}
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shadow-lg shadow-blue-950/50">
              <ShieldCheck className="h-5 w-5 text-white" />
            </div>
            <span className="text-xl font-semibold tracking-tight text-white">
              19-20 sms panel
            </span>
          </div>

          <h1
            className="text-4xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.12]"
            style={{ textWrap: "balance" }}
          >
            Real-time OTP delivery and instant SMS inbox
          </h1>

          <p className="text-base text-slate-400 leading-relaxed max-w-xl">
            Receive verification codes in real time, browse assigned numbers,
            export SMS history to CSV, and connect your apps using your personal
            REST API key inside one fast dark workspace.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-[#1E2A45]">
            <div>
              <p className="text-sm font-medium text-white">Instant OTP Delivery</p>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Live streaming inbox pushes verification codes the moment they arrive.
              </p>
            </div>
            <div>
              <p className="text-sm font-medium text-white">Personal REST API</p>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Generate your Bearer API key to fetch numbers and OTPs directly.
              </p>
            </div>
            <div>
              <p className="text-sm font-medium text-white">Live Traffic Overview</p>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Monitor 24-hour message volume, top numbers, and recent activity.
              </p>
            </div>
          </div>
        </div>

        {/* Right auth card */}
        <div className="lg:col-span-5">
          <div className="bg-[#0F1629] border border-[#1E2A45] rounded-2xl p-6 sm:p-8 shadow-2xl shadow-black/40">
            {showSetupForm ? (
              <div className="mb-6">
                <div className="flex items-center gap-2 text-violet-300 text-xs font-medium mb-2">
                  <KeyRound className="h-4 w-4" />
                  <span>Initial owner setup</span>
                </div>
                <h2 className="text-xl font-semibold text-white">
                  Complete Initial Setup
                </h2>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Create your owner username and password. Once saved, this setup
                  route locks permanently.
                </p>
              </div>
            ) : twoFactorToken ? (
              <div className="mb-6">
                <div className="flex items-center gap-2 text-blue-300 text-xs font-medium mb-2">
                  <ShieldCheck className="h-4 w-4" />
                  <span>Two-factor verification</span>
                </div>
                <h2 className="text-xl font-semibold text-white">
                  Enter 6-digit code
                </h2>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Open your authenticator app and enter the verification code for your account.
                </p>
              </div>
            ) : (
              <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-[#1E2A45] rounded-lg mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeMode === "login"
                      ? "bg-[#19233D] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Sign in</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setError(null);
                  }}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeMode === "register"
                      ? "bg-[#19233D] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Create account</span>
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {twoFactorToken ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={6}
                      value={twoFactorCode}
                      onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.35em] text-white placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                    />
                  </div>
                  {error && (
                    <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-3.5 py-2.5 text-xs text-red-200">
                      {error}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={loading || twoFactorCode.length !== 6}
                    className="w-full py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {loading ? "Verifying..." : "Verify & Sign In"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTwoFactorToken(null);
                      setTwoFactorCode("");
                      setError(null);
                    }}
                    className="w-full py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Back to sign in
                  </button>
                </>
              ) : (
                <>
                  {activeMode === "setup" && (
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Username
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Choose username"
                        className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                      />
                    </div>
                  )}

                  {activeMode === "register" && (
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Name
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Enter your full name"
                        className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Email
                    </label>
                    <input
                      type={activeMode === "login" ? "text" : "email"}
                      required={activeMode !== "setup"}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete={activeMode === "login" ? "current-password" : "new-password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full rounded-lg bg-[#090D16] border border-[#1E2A45] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                    />
                  </div>

                  {error && (
                    <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-3.5 py-2.5 text-xs text-red-200">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {loading
                      ? "Please wait..."
                      : activeMode === "setup"
                        ? "Save & Continue"
                        : activeMode === "register"
                          ? "Create Account"
                          : "Sign In"}
                  </button>
                </>
              )}
            </form>

            {activeMode === "login" && !twoFactorToken && (
              <p className="mt-5 text-[11px] text-slate-500 text-center">
                Sign in with your registered email and password.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
