"""Static SPA assets and catch-all route."""

from __future__ import annotations

import re
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.routing import APIRoute
from fastapi.staticfiles import StaticFiles
from starlette.routing import Match, get_route_path
from starlette.types import Scope

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

# Unhashed files Vite copies from frontend/public to the build root, so phones can add the app to
# the home screen (manifest + icons) and browsers show the coin seal as the tab icon. Only these
# exact names are served from the root; any other path with a suffix is still a 404.
PUBLIC_ROOT_FILES: dict[str, str] = {
    "favicon.svg": "image/svg+xml",
    "manifest.webmanifest": "application/manifest+json",
    "apple-touch-icon.png": "image/png",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "icon-maskable-512.png": "image/png",
}


class _ImmutableStaticFiles(StaticFiles):
    """Hashed Vite build assets: safe to cache forever because a new build changes the name."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        if response.status_code < 400:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


class _SPACatchAllRoute(APIRoute):
    """Match SPA paths with embedded newlines and leave API errors to the router."""

    def __init__(self, *args, **kwargs):  # noqa: ANN002, ANN003
        super().__init__(*args, **kwargs)
        self.path_regex = re.compile(self.path_regex.pattern, re.DOTALL)

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        path = get_route_path(scope)
        if path == "/api" or path.startswith("/api/"):
            return Match.NONE, {}
        return super().matches(scope)


def spa_fallback(full_path: str, request: Request) -> Response:
    if full_path == "mcp" or full_path.startswith("mcp/"):
        raise HTTPException(status_code=404, detail="Not found")
    if full_path in PUBLIC_ROOT_FILES:
        public_file = STATIC_DIR / full_path
        if public_file.is_file():
            return FileResponse(
                public_file,
                media_type=PUBLIC_ROOT_FILES[full_path],
                headers={"Cache-Control": "public, max-age=86400"},
            )
        raise HTTPException(status_code=404, detail="Not found")
    # A missing asset or script is a 404, never the HTML shell (an old tab after an update must
    # see that its chunk is gone instead of trying to run index.html as JavaScript).
    if full_path == "assets" or full_path.startswith("assets/") or Path(full_path).suffix:
        raise HTTPException(status_code=404, detail="Not found")
    index = STATIC_DIR / "index.html"
    if request.method == "HEAD":
        if index.is_file():
            return Response(
                status_code=200, media_type="text/html", headers={"Cache-Control": "no-cache"}
            )
        return Response(status_code=200)
    if index.is_file():
        # The shell names the current hashed assets, so it must be revalidated on every load.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return PlainTextResponse(
        "Chavanni frontend not built yet. Run pnpm --dir frontend build.", status_code=200
    )


def mount_spa(app: FastAPI) -> None:
    """Mount the built SPA assets and the catch-all page route."""
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", _ImmutableStaticFiles(directory=assets_dir), name="spa-assets")
    app.router.add_api_route(
        "/{full_path:path}",
        spa_fallback,
        methods=["GET", "HEAD"],
        include_in_schema=False,
        route_class_override=_SPACatchAllRoute,
    )
