-- Schema v2: application settings and bearer tokens for network Streamable HTTP MCP.

CREATE TABLE IF NOT EXISTS mcp_tokens (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES
    ('mcp_http_enabled', 'true', '2026-01-01T00:00:00+00:00'),
    ('staleness_cas_days', '35', '2026-01-01T00:00:00+00:00'),
    ('staleness_broker_days', '35', '2026-01-01T00:00:00+00:00'),
    ('staleness_nav_days', '3', '2026-01-01T00:00:00+00:00'),
    ('staleness_bhavcopy_days', '4', '2026-01-01T00:00:00+00:00');
