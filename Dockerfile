# syntax=docker/dockerfile:1

FROM node:22-slim AS frontend-builder
WORKDIR /build/frontend
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --allow-build=esbuild
COPY frontend/ ./
RUN pnpm build

FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim AS python-builder
ARG TARGETARCH
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src/ ./src/
COPY --from=frontend-builder /build/src/chavanni/web/static ./src/chavanni/web/static
RUN uv sync --frozen --no-dev --no-editable

RUN python3 - <<'EOF'
import hashlib, os, urllib.request
arch = os.environ.get("TARGETARCH") or "amd64"
checksums = {
    "amd64": ("supercronic-linux-amd64", "71b0d58cc53f6bd72cf2f293e09e294b79c666d8"),
    "arm64": ("supercronic-linux-arm64", "e0f0c06ebc5627e43b25475711e694450489ab00"),
}
if arch not in checksums:
    raise RuntimeError(f"Unsupported architecture: {arch}")
filename, expected_sha1 = checksums[arch]
url = f"https://github.com/aptible/supercronic/releases/download/v0.2.33/{filename}"
data = urllib.request.urlopen(url, timeout=60).read()
actual = hashlib.sha1(data).hexdigest()
if actual != expected_sha1:
    raise RuntimeError(f"SHA1 mismatch for {filename}: {actual} != {expected_sha1}")
out = "/usr/local/bin/supercronic"
with open(out, "wb") as fh:
    fh.write(data)
os.chmod(out, 0o755)
EOF

FROM python:3.12-slim-bookworm AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 chavanni \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin chavanni \
    && mkdir -p /data /config \
    && chown 1000:1000 /data /config

WORKDIR /app
COPY --from=python-builder /app/.venv /app/.venv
COPY --from=python-builder /usr/local/bin/supercronic /usr/local/bin/supercronic
COPY deploy/crontab /app/deploy/crontab

ENV PATH="/app/.venv/bin:$PATH" \
    HOME="/tmp" \
    PYTHONUNBUFFERED=1 \
    TZ="Asia/Kolkata" \
    CHAVANNI_DATA_DIR="/data" \
    CHAVANNI_CONFIG_DIR="/config" \
    CHAVANNI_FORWARDED_ALLOW_IPS="*"

USER 1000:1000
EXPOSE 8765

CMD ["chavanni", "web", "--host", "0.0.0.0", "--port", "8765"]
