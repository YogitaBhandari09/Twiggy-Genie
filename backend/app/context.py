"""Weather + time-of-day context for agent greetings and recommendations.

Uses OpenWeather Free Tier (https://openweathermap.org/api) with a 10-minute
in-memory cache per city. Gracefully falls back to IST time-of-day only when
OPENWEATHER_KEY is missing or the API fails — never crashes chat or greeting.
"""

import time
from typing import Any
import httpx

from app.config import settings

# In-memory cache: city_lower -> (expiry_epoch, context_dict)
_WEATHER_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_TTL_SEC = 600  # 10 minutes
_REQUEST_TIMEOUT_SEC = 3.0


def _map_weather_condition(condition_main: str, temp_c: float) -> str:
    """Map OpenWeather main condition + temperature to a short recommendation hint."""
    cond = condition_main.strip().lower()
    if cond in ("rain", "drizzle", "thunderstorm"):
        return "Rainy weather — warm soups, chai, or comforting delivery meals hit the spot!"
    if temp_c >= 32:
        return "It's hot outside — cool drinks, salads, or ice cream would be refreshing!"
    if temp_c <= 18:
        return "Cool weather — perfect for hot bowls, parathas, or a steaming thali!"
    if cond in ("clear", "clouds"):
        return "Lovely weather — great time to try something fresh from your favourite restaurant!"
    return "Nice day for ordering in — what are you craving?"


def get_weather_context(city: str) -> dict[str, Any] | None:
    """Return weather-based context for a city, or None if unavailable.

    Never raises — network failures, missing key, and bad responses all return None.
    """
    if not settings.OPENWEATHER_KEY:
        return None

    city_key = city.strip().lower()
    now = time.time()

    # Serve from cache if still fresh
    cached = _WEATHER_CACHE.get(city_key)
    if cached and cached[0] > now:
        return cached[1]

    try:
        with httpx.Client(timeout=_REQUEST_TIMEOUT_SEC) as client:
            resp = client.get(
                "https://api.openweathermap.org/data/2.5/weather",
                params={
                    "q": city,
                    "appid": settings.OPENWEATHER_KEY,
                    "units": "metric",
                },
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
    except Exception:
        return None

    try:
        weather_list = data.get("weather", [])
        main = data.get("main", {})
        condition_main = weather_list[0].get("main", "Clear") if weather_list else "Clear"
        description = weather_list[0].get("description", "") if weather_list else ""
        temp_c = main.get("temp", 0)
        humidity = main.get("humidity", 0)

        context = {
            "city": city,
            "condition": condition_main,
            "description": description,
            "temperature_c": round(float(temp_c), 1),
            "humidity": humidity,
            "hint": _map_weather_condition(condition_main, float(temp_c)),
        }
        _WEATHER_CACHE[city_key] = (now + _CACHE_TTL_SEC, context)
        return context
    except Exception:
        return None


def format_weather_pill(context: dict[str, Any] | None) -> str:
    """Format weather context into a short human-readable line for the UI."""
    if not context:
        return ""
    temp = context.get("temperature_c", 0)
    desc = context.get("description", "")
    hint = context.get("hint", "")
    return f"{desc.title()}, {temp}°C — {hint}"
