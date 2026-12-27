"""Weather + time-of-day context for agent greetings and recommendations.

Uses OpenWeather Free Tier when ``OPENWEATHER_KEY`` is set, otherwise falls
back to the zero-API-key Open-Meteo API (https://open-meteo.com/) using the
city's lat/lng. Results are cached per city (10–15 min TTL) and never fetched
on every chat message. All failures degrade gracefully to IST time-of-day
only — chat and greeting never crash.
"""

import time
from typing import Any
import httpx

from app.config import settings
from app.auth import city_coords

# In-memory cache: city_lower -> (expiry_epoch, context_dict)
_WEATHER_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_TTL_SEC = 900  # 15 minutes
_REQUEST_TIMEOUT_SEC = 3.0


def _map_weather_condition(condition_main: str, temp_c: float) -> str:
    """Map OpenWeather/Open-Meteo main condition + temperature to a short hint."""
    cond = condition_main.strip().lower()
    if cond in ("rain", "drizzle", "thunderstorm", "showers"):
        return "Rainy weather — warm soups, chai, or comforting delivery meals hit the spot!"
    if temp_c >= 32:
        return "It's hot outside — cool drinks, salads, or ice cream would be refreshing!"
    if temp_c <= 18:
        return "Cool weather — perfect for hot bowls, parathas, or a steaming thali!"
    if cond in ("clear", "clouds"):
        return "Lovely weather — great time to try something fresh from your favourite restaurant!"
    return "Nice day for ordering in — what are you craving?"


def _fetch_openweather(city: str) -> dict[str, Any] | None:
    if not settings.OPENWEATHER_KEY:
        return None
    try:
        with httpx.Client(timeout=_REQUEST_TIMEOUT_SEC) as client:
            resp = client.get(
                "https://api.openweathermap.org/data/2.5/weather",
                params={"q": city, "appid": settings.OPENWEATHER_KEY, "units": "metric"},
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
        return {
            "city": city,
            "condition": condition_main,
            "description": description,
            "temperature_c": round(float(temp_c), 1),
            "humidity": humidity,
            "source": "openweather",
            "hint": _map_weather_condition(condition_main, float(temp_c)),
        }
    except Exception:
        return None


def _fetch_openmeteo(lat: float, lng: float, city: str) -> dict[str, Any] | None:
    """Zero-API-key weather source using city latitude/longitude."""
    try:
        with httpx.Client(timeout=_REQUEST_TIMEOUT_SEC) as client:
            resp = client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": lat,
                    "longitude": lng,
                    "current_weather": "true",
                    "temperature_unit": "celsius",
                },
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
    except Exception:
        return None
    try:
        current = data.get("current_weather", {})
        # Open-Meteo weather codes: https://open-meteo.com/en/docs
        weather_code = int(current.get("weathercode", 0))
        temp_c = current.get("temperature", 0)
        condition_main = _openmeteo_code_to_condition(weather_code)
        description = _openmeteo_code_to_description(weather_code)
        return {
            "city": city,
            "condition": condition_main,
            "description": description,
            "temperature_c": round(float(temp_c), 1),
            "humidity": None,
            "source": "openmeteo",
            "hint": _map_weather_condition(condition_main, float(temp_c)),
        }
    except Exception:
        return None


def _openmeteo_code_to_condition(code: int) -> str:
    if code == 0:
        return "Clear"
    if code in (1, 2, 3):
        return "Clouds"
    if code in (45, 48):
        return "Clouds"
    if code in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82):
        return "Rain"
    if code in (71, 73, 75, 77, 85, 86):
        return "Clouds"
    return "Clear"


def _openmeteo_code_to_description(code: int) -> str:
    desc_map = {
        0: "clear sky",
        1: "mainly clear",
        2: "partly cloudy",
        3: "overcast",
        45: "fog",
        48: "depositing rime fog",
        51: "light drizzle",
        53: "moderate drizzle",
        55: "dense drizzle",
        61: "slight rain",
        63: "moderate rain",
        65: "heavy rain",
        80: "slight rain showers",
        81: "moderate rain showers",
        82: "violent rain showers",
        71: "slight snow fall",
        73: "moderate snow fall",
        75: "heavy snow fall",
    }
    return desc_map.get(code, "clear")


def get_weather_context(city: str, lat: float | None = None, lng: float | None = None) -> dict[str, Any] | None:
    """Return weather-based context for a city, or None if unavailable.

    Tries OpenWeather (if key configured), then Open-Meteo (zero-key) using
    lat/lng. Never raises — all failures return None.
    """
    if not city or not city.strip():
        return None

    city_key = city.strip().lower()
    now = time.time()

    # Serve from cache if still fresh
    cached = _WEATHER_CACHE.get(city_key)
    if cached and cached[0] > now:
        return cached[1]

    # Resolve lat/lng if not provided
    if lat is None or lng is None:
        lat, lng = city_coords(city)

    context = _fetch_openweather(city)
    if context is None:
        context = _fetch_openmeteo(lat, lng, city)
    if context is None:
        return None

    _WEATHER_CACHE[city_key] = (now + _CACHE_TTL_SEC, context)
    return context


def format_weather_pill(context: dict[str, Any] | None) -> str:
    """Format weather context into a short human-readable line for the UI."""
    if not context:
        return ""
    temp = context.get("temperature_c", 0)
    desc = context.get("description", "")
    hint = context.get("hint", "")
    return f"{desc.title()}, {temp}°C — {hint}"


# ---------- Recommendation helpers ----------

def weather_based_categories(condition: str | None, temp_c: float | None) -> list[str]:
    """Return dish/meal categories suited to the current weather. Empty if unknown."""
    cond = (condition or "").strip().lower()
    categories: list[str] = []
    if cond in ("rain", "drizzle", "thunderstorm", "showers"):
        categories = ["soup", "comfort food", "chai", "hot beverages"]
    elif temp_c is not None and temp_c >= 32:
        categories = ["cool drinks", "salads", "ice cream", "cold beverages"]
    elif temp_c is not None and temp_c <= 18:
        categories = ["hot bowls", "parathas", "thali", "warm meals"]
    elif cond in ("clear", "clouds"):
        categories = ["fresh dishes", "salads", "grilled items"]
    else:
        categories = ["comfort food", "fresh dishes"]
    return categories


def time_of_day_categories(window: str) -> list[str]:
    """Return dish/meal categories suited to the IST meal window."""
    return {
        "breakfast": ["dosas", "poha", "idli", "chai", "breakfast items"],
        "lunch": ["thali", "biryani", "bowls", "curry and rice"],
        "chai-time": ["snacks", "chaat", "desserts", "tea-time items"],
        "dinner": ["dinner bowls", "curry", "naan", "hearty meals"],
        "late-night": ["fast delivery", "snacks", "late-night meals"],
    }.get(window, ["popular dishes"])
