from typing import Any

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.agent import clear_history, get_time_of_day_context, run_agent_stream
from app.auth import get_current_user, get_default_address
from app.context import get_weather_context
from app.database import get_db
from app.models import User

router = APIRouter(prefix="/api/chat", tags=["Genie Agent"])
bearer_scheme = HTTPBearer(auto_error=False)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str = Field(default="default", min_length=1, max_length=100)

    @field_validator("message")
    @classmethod
    def _validate_message(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("message cannot be blank")
        return cleaned

    @field_validator("session_id")
    @classmethod
    def _validate_session_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("session_id cannot be blank")
        return cleaned


class ResetChatRequest(BaseModel):
    session_id: str = Field(default="default", min_length=1, max_length=100)

    @field_validator("session_id")
    @classmethod
    def _validate_session_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("session_id cannot be blank")
        return cleaned


@router.get("/greeting")
def get_greeting(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    window, hint = get_time_of_day_context()
    addr = get_default_address(db, current_user)
    weather = get_weather_context(current_user.city, addr.lat if addr else None, addr.lng if addr else None)
    weather_part = f" It's {weather['description']} and {weather['temperature_c']}°C in {current_user.city} — {weather['hint']}" if weather else ""
    return {
        "meal_window": window,
        "weather": weather,
        "greeting": f"Hey {current_user.name}! {hint} (Diet: {current_user.diet}, City: {current_user.city}){weather_part}",
    }


@router.post("/reset")
def reset_chat(
    body: ResetChatRequest,
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    clear_history(current_user.id, body.session_id)
    return {"status": "cleared", "session_id": body.session_id}


@router.post("")
async def chat_stream(
    body: ChatRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Missing bearer token")

    addr = get_default_address(db, current_user)
    user_profile = {
        "id": current_user.id,
        "name": current_user.name,
        "city": current_user.city,
        "diet": current_user.diet,
        "allergens": list(current_user.allergens or []),
        "default_budget": current_user.default_budget,
        "lat": addr.lat if addr else None,
        "lng": addr.lng if addr else None,
    }

    return StreamingResponse(
        run_agent_stream(
            user_profile=user_profile,
            bearer_token=credentials.credentials,
            message=body.message,
            session_id=body.session_id,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )