import time
from collections import defaultdict
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import router as auth_router
from app.chat import router as chat_router
from app.commerce import router as commerce_router
from app.config import settings
from app.extras import router as extras_router
from app.groups import router as groups_router
from app.mcp_server import mcp, mcp_http_app


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with mcp.session_manager.run():
        yield


class NormalizeMCPPathMiddleware:
    """Serves POST /mcp directly as /mcp/ (no 307 redirect from the mount)."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") == "/mcp":
            scope = {**scope, "path": "/mcp/", "raw_path": b"/mcp/"}
        await self.app(scope, receive, send)


# ---------- Lightweight in-memory sliding-window rate limiter ----------
_RATE_LIMIT_WINDOW_SEC = 60
_RATE_LIMIT_MAX = 60  # generous threshold per IP per minute
_RATE_LIMIT_PATHS = {"/api/chat", "/api/eval/token"}
_rate_windows: dict[str, list[float]] = defaultdict(list)


class RateLimitMiddleware:
    """Simple sliding-window rate limiter per client IP for chat and eval-token endpoints."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if path not in _RATE_LIMIT_PATHS:
            await self.app(scope, receive, send)
            return

        client_host = "unknown"
        for k, v in scope.get("headers", []):
            if k.decode("latin-1").lower() == "x-forwarded-for":
                client_host = v.decode("latin-1").split(",")[0].strip()
                break
            if k.decode("latin-1").lower() == "x-real-ip":
                client_host = v.decode("latin-1").strip()
                break
        if client_host == "unknown":
            client_host = scope.get("client", ("unknown", 0))[0]

        now = time.time()
        window = _rate_windows[client_host]
        # Evict old entries outside the window
        _rate_windows[client_host] = [t for t in window if now - t < _RATE_LIMIT_WINDOW_SEC]
        window = _rate_windows[client_host]

        if len(window) >= _RATE_LIMIT_MAX:
            resp = JSONResponse(
                {"error": "RATE_LIMITED", "message": "Too many requests. Please try again later."},
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            )
            await resp(scope, receive, send)
            return

        window.append(now)
        await self.app(scope, receive, send)


def parse_cors_origins(raw: str) -> list[str]:
    origins = [origin.strip().rstrip("/") for origin in (raw or "").split(",") if origin.strip()]
    defaults = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    for origin in defaults:
        if origin not in origins:
            origins.append(origin)
    return origins


app = FastAPI(
    title="Twiggy Genie Commerce API & MCP Server",
    version="1.0.0",
    description="Auth, Eval Token Contract, Commerce API, Order Simulator, Remote MCP (/mcp) & Genie Agent",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=parse_cors_origins(settings.CORS_ORIGIN),
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Mcp-Session-Id"],
)
app.add_middleware(NormalizeMCPPathMiddleware)
app.add_middleware(RateLimitMiddleware)

app.include_router(auth_router)
# Extras is registered before commerce so `/api/orders/usual` is not captured by `/api/orders/{order_id}`.
app.include_router(extras_router)
app.include_router(commerce_router)
app.include_router(chat_router)
app.include_router(groups_router)

# Remote MCP Server mounted at /mcp (Streamable HTTP, per-user Bearer JWT required)
app.mount("/mcp", mcp_http_app)


@app.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "twiggy-genie-api", "mcp_endpoint": "/mcp"}
