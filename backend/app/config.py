from pathlib import Path
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[1] / ".env"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # Later files win: backend/.env can override the repository root .env
        env_file=(str(ROOT_ENV), str(BACKEND_ENV)),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str
    JWT_SECRET: str = "dev-change-this-to-a-long-random-hex-secret-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_HOURS: int = 24
    CORS_ORIGIN: str = "http://localhost:3000"
    PORT: int = 8000

    HIGH_VALUE_THRESHOLD_INR: int = 2000
    CONFIRMATION_TTL_SECONDS: int = 300
    ORDER_TICK_SECONDS: int = 8

    # Phase 5: Genie Agent settings
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = DEFAULT_GEMINI_MODEL
    MCP_SERVER_URL: str = ""

    # Optional: OpenWeather Free Tier for weather-aware recommendations
    OPENWEATHER_KEY: str = ""

    @field_validator("GEMINI_API_KEY", "MCP_SERVER_URL", mode="before")
    @classmethod
    def _strip_string_setting(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("GEMINI_MODEL", mode="before")
    @classmethod
    def _normalize_gemini_model(cls, value: object) -> str:
        model = value.strip() if isinstance(value, str) else ""
        if model.startswith("models/"):
            model = model[len("models/") :]
        return model or DEFAULT_GEMINI_MODEL

    @model_validator(mode="after")
    def _default_mcp_server_url(self) -> "Settings":
        # Production loopback default: call our own /mcp/ on the bound PORT.
        if not self.MCP_SERVER_URL:
            self.MCP_SERVER_URL = f"http://127.0.0.1:{self.PORT}/mcp/"
        return self


settings = Settings()