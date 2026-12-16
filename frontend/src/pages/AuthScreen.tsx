import { KeyRound, ShieldCheck } from "lucide-react";
import React, { useEffect, useState } from "react";

export interface AuthScreenProps {
  hasPasskeys: boolean;
  rpId: string;
  scope?: string | null;
  onAuthenticated: () => void;
}

async function readErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.detail === "string" && body.detail) return body.detail;
  } catch {
    // Non-JSON response (e.g. proxy 502 HTML)
  }
  return `${fallback} (${res.status})`;
}

function bufferToBase64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let str = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64urlToBuffer(b64u: string): ArrayBuffer {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  hasPasskeys,
  rpId,
  scope,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<"passkey" | "recovery" | "bootstrap">(
    scope === "passkey_recovery_only" || !hasPasskeys ? "bootstrap" : "passkey"
  );
  useEffect(() => {
    if (scope === "passkey_recovery_only") {
      setMode("bootstrap");
    }
  }, [scope]);
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [issuedRecoveryKey, setIssuedRecoveryKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePasskeyLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const optRes = await fetch("/api/auth/login/options", { method: "POST" });
      if (!optRes.ok) throw new Error(await readErrorDetail(optRes, "Failed to get passkey options"));
      const { challenge_id, options } = await optRes.json();

      const publicKey: PublicKeyCredentialRequestOptions = {
        ...options,
        challenge: base64urlToBuffer(options.challenge),
        allowCredentials: (options.allowCredentials || []).map((c: { id: string; type: PublicKeyCredentialType }) => ({
          ...c,
          id: base64urlToBuffer(c.id),
        })),
      };
      const cred = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
      if (!cred) throw new Error("Passkey prompt cancelled.");
      const resp = cred.response as AuthenticatorAssertionResponse;

      const verRes = await fetch("/api/auth/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id,
          credential: {
            id: cred.id,
            rawId: bufferToBase64url(cred.rawId),
            type: cred.type,
            response: {
              authenticatorData: bufferToBase64url(resp.authenticatorData),
              clientDataJSON: bufferToBase64url(resp.clientDataJSON),
              signature: bufferToBase64url(resp.signature),
              userHandle: resp.userHandle ? bufferToBase64url(resp.userHandle) : null,
            },
          },
        }),
      });
      if (!verRes.ok) throw new Error(await readErrorDetail(verRes, "Passkey verification failed"));
      onAuthenticated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const optRes = await fetch("/api/auth/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bootstrap_token: bootstrapToken || null, label: "Primary Passkey" }),
      });
      if (!optRes.ok) throw new Error(await readErrorDetail(optRes, "Bootstrap token rejected"));
      const { challenge_id, options } = await optRes.json();

      const publicKey: PublicKeyCredentialCreationOptions = {
        ...options,
        challenge: base64urlToBuffer(options.challenge),
        user: {
          ...options.user,
          id: base64urlToBuffer(options.user.id),
        },
        excludeCredentials: (options.excludeCredentials || []).map((c: { id: string; type: PublicKeyCredentialType }) => ({
          ...c,
          id: base64urlToBuffer(c.id),
        })),
      };
      const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
      if (!cred) throw new Error("Passkey registration cancelled.");
      const resp = cred.response as AuthenticatorAttestationResponse;

      const verRes = await fetch("/api/auth/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id,
          bootstrap_token: bootstrapToken || null,
          label: "Primary Passkey",
          credential: {
            id: cred.id,
            rawId: bufferToBase64url(cred.rawId),
            type: cred.type,
            response: {
              attestationObject: bufferToBase64url(resp.attestationObject),
              clientDataJSON: bufferToBase64url(resp.clientDataJSON),
              transports: resp.getTransports ? resp.getTransports() : [],
            },
          },
        }),
      });
      if (!verRes.ok) throw new Error(await readErrorDetail(verRes, "Registration verification failed"));
      const data = await verRes.json();
      if (data.recovery_key) {
        setIssuedRecoveryKey(data.recovery_key);
      } else {
        onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey registration failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/recovery/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_key: recoveryKey }),
      });
      if (!res.ok) throw new Error(await readErrorDetail(res, "Invalid recovery key"));
      setMode("bootstrap");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recovery failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--cv-surface)] p-4">
      <div className="w-full max-w-md border border-[var(--cv-rule-strong)] rounded-[6px] bg-[var(--cv-surface-raised)] p-6 shadow-[var(--cv-shadow-raised)] space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] flex items-center justify-center font-semibold">
            ₹
          </span>
          <div>
            <h1 className="text-[18px] font-semibold leading-tight">Chavanni</h1>
            <p className="text-[12px] text-[var(--cv-ink-muted)]">
              Local family portfolio &amp; tax workbench · RP ID {rpId}
            </p>
          </div>
        </div>

        {issuedRecoveryKey ? (
          <div className="space-y-3 border-t border-[var(--cv-rule)] pt-4">
            <div className="flex items-center gap-2 text-[var(--cv-gain)] font-semibold text-[13px]">
              <ShieldCheck className="w-4 h-4" />
              <span>Passkey registered. Save your one-time recovery key:</span>
            </div>
            <div className="font-mono-code text-[15px] p-3 rounded-[4px] border border-[var(--cv-rule-strong)] bg-[var(--cv-surface-sunken)] text-center tracking-wider select-all">
              {issuedRecoveryKey}
            </div>
            <p className="text-[12px] text-[var(--cv-ink-muted)]">
              This 128-bit key is shown once and stored only as a scrypt hash.
            </p>
            <button
              type="button"
              onClick={onAuthenticated}
              className="w-full py-2 px-3 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold text-[13px]"
            >
              Continue to Ledger Workbench
            </button>
          </div>
        ) : mode === "passkey" ? (
          <div className="space-y-3 border-t border-[var(--cv-rule)] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={handlePasskeyLogin}
              className="w-full py-2.5 px-4 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <KeyRound className="w-4 h-4" />
              <span>{busy ? "Waiting for passkey…" : "Sign in with passkey"}</span>
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode("recovery");
                }}
                className="text-[12px] text-[var(--cv-accent)] hover:underline"
              >
                Use recovery key
              </button>
            </div>
          </div>
        ) : mode === "recovery" ? (
          <form onSubmit={handleRecoveryLogin} className="space-y-3 border-t border-[var(--cv-rule)] pt-4">
            <label className="block text-[12px] font-semibold text-[var(--cv-ink-muted)]">
              Recovery key (blocks of 4)
              <input
                type="text"
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX"
                className="mt-1 w-full px-3 py-2 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code text-[13px]"
                required
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 px-4 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold text-[13px]"
            >
              {busy ? "Verifying…" : "Verify recovery key"}
            </button>
            {hasPasskeys && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setMode("passkey")}
                  className="text-[12px] text-[var(--cv-accent)] hover:underline"
                >
                  Back to passkey sign in
                </button>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleRegisterPasskey} className="space-y-3 border-t border-[var(--cv-rule)] pt-4">
            <p className="text-[13px] text-[var(--cv-ink-muted)]">
              {hasPasskeys
                ? "Register a replacement passkey."
                : "Run `chavanni auth bootstrap` in your terminal and enter the 15-minute token to register your first passkey."}
            </p>
            {!hasPasskeys && (
              <label className="block text-[12px] font-semibold text-[var(--cv-ink-muted)]">
                Bootstrap token
                <input
                  type="text"
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-[4px] border border-[var(--cv-rule)] bg-[var(--cv-surface)] font-mono-code text-[13px]"
                  required
                />
              </label>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 px-4 rounded-[4px] bg-[var(--cv-accent)] text-[var(--cv-accent-ink)] font-semibold text-[13px]"
            >
              {busy ? "Creating passkey…" : "Register passkey"}
            </button>
            {hasPasskeys && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setMode("passkey")}
                  className="text-[12px] text-[var(--cv-accent)] hover:underline"
                >
                  Back to passkey sign in
                </button>
              </div>
            )}
          </form>
        )}

        {error && (
          <div
            role="alert"
            className="p-2.5 rounded-[4px] border border-[var(--cv-error)] bg-[var(--cv-error-soft)] text-[var(--cv-error)] text-[12px]"
          >
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
