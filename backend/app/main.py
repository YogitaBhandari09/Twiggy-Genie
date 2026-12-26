from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import router as auth_router
from app.chat import router as chat_router
from app.commerce import router as commerce_router
from app.config import settings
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

app.include_router(auth_router)
app.include_router(commerce_router)
app.include_router(chat_router)

# Remote MCP Server mounted at /mcp (Streamable HTTP, per-user Bearer JWT required)
app.mount("/mcp", mcp_http_app)


@app.get("/health", tags=["System"])
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "twiggy-genie-api", "mcp_endpoint": "/mcp"}
