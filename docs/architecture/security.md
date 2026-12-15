# Security

This doc covers authentication, encrypted secrets, and untrusted input. Status: `planned`.

## Responsibilities

Owns: who can reach data, how credentials are stored, and how outside text is contained.
Does not own: disk encryption or OS hardening; those are the owner's machine setup.

Threats handled:
1. Another device on the LAN reaching the hostname.
2. A copied DB backup.
3. Hostile content in statements, feeds, or web pages.
4. A prompt-injected AI client.

## Interfaces and flows

**Network path.** Browser (desktop or phone on home LAN) → Caddy with internal HTTPS (Cloudflare DNS-01 certificate issuance only; traffic stays on LAN and is not proxied through Cloudflare cloud) → uvicorn on `127.0.0.1`. Uvicorn trusts forwarded headers only from `127.0.0.1`. *(Owner confirms permanent Caddy hostname and DNS-01-only mode before M1 auth.)*

**Authentication (all HTTP routes except `/api/health`, login shell, and `/api/auth/*`)**

1. `chavanni auth bootstrap` prints a one-time token that expires in 15 minutes.
2. The owner opens the site, enters the token, and registers a passkey (WebAuthn via `webauthn`; RP ID = the configured permanent hostname).
3. The server displays a recovery key once: 128 random bits, base32-encoded. It stores only the `hashlib.scrypt` hash.
4. A login creates a server-side session with a random 256-bit ID. Cookie: `__Host-chavanni_session; Secure; HttpOnly; SameSite=Strict`.
5. Unsafe methods also verify a matching `Origin` header.
6. A recovery-key login allows only "register a new passkey".

**Secrets**

| Item | Rule |
| --- | --- |
| Master key | 32 random bytes. Loaded from `~/.config/chavanni/master.key` (or `$CREDENTIALS_DIRECTORY/chavanni-master-key` when `systemd-creds --user` is available, verified during M1). Refused if group or others can read it (`mode & 0o077 != 0`). |
| `secrets` table | `name, nonce, ciphertext`, encrypted with AES-256-GCM (`cryptography` `AESGCM`), AAD = `name`. |
| Contents | CAS passwords per PAN, Tiingo key (M3), Exa key (M6), optional local LLM key. |
| Not secrets | Recovery key is stored as a hash only; passkeys store only public keys. |
| Lost master key | Re-enter the secrets. Ledger data is unaffected. |

**Untrusted input**

- Statements, feed responses, web pages, and LLM output are untrusted data. Code never executes instructions found inside them.
- Uploads, zips, and `.zst` files enforce size and decompression-ratio limits.
- Logs never contain secrets or passwords. Logs mask PANs to the last 4 characters.

## Choices

- **No loopback auth exemption (except minimal `/api/health`).** Caddy forwards from loopback, so a loopback exemption would expose everything on the LAN.
- **Encrypt only secrets, not the whole DB.** A copied backup leaks no credentials while keeping read-only SQLite WAL and DuckDB attachment simple on a disk-encrypted Linux machine. We did not use SQLCipher, because it adds a native build and complicates read-only stdio access.
- **Keep the master key in a `0600` file (optional `systemd-creds`), not a keyring.** It works identically in web, CLI, and `systemd --user` timers without KDE KWallet issues.
