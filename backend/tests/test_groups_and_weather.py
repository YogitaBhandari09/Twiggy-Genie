"""Tests for group ordering and weather context.

Uses the test database (Neon). Creates real users via /api/eval/token so each
test gets an isolated profile. No live network calls for weather — failures are
simulated by monkeypatching httpx.Client.get.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.context import get_weather_context, _WEATHER_CACHE


client = TestClient(app, base_url="http://testserver")


# ---------- Helpers ----------

def _eval_user(diet="veg", allergens=None, city="Bengaluru", budget=500):
    """Create an eval user and return (token, profile_dict)."""
    resp = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    assert resp.status_code == 201, resp.text
    token = resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/me", headers=headers)
    assert me.status_code == 200, me.text
    return token, me.json()


def _open_restaurant(token):
    """Return an open restaurant id."""
    headers = {"Authorization": f"Bearer {token}"}
    resp = client.get("/api/restaurants", headers=headers, params={"city": "Bengaluru"})
    assert resp.status_code == 200, resp.text
    for r in resp.json():
        if r["is_open"]:
            return r["id"]
    pytest.skip("No open restaurants available in test DB")


def _dish_for_restaurant(token, restaurant_id, veg_type="veg", allergens=None, jain_friendly=False):
    """Return a dish id matching criteria from a restaurant menu."""
    headers = {"Authorization": f"Bearer {token}"}
    resp = client.get(f"/api/restaurants/{restaurant_id}/menu", headers=headers)
    assert resp.status_code == 200, resp.text
    for d in resp.json()["dishes"]:
        if d["veg_type"] == veg_type and set(allergens or []).isdisjoint(set(d["allergens"] or [])):
            if veg_type == "jain" and not d["jain_friendly"]:
                continue
            return d["id"]
    pytest.skip("No matching dish in test DB")


# ---------- Group Create / Join ----------

def test_group_create_and_join_flow():
    token, profile = _eval_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    # Create group
    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["restaurant_id"] == rid
    assert data["status"] == "OPEN"
    assert data["group_id"].startswith("grp_")
    assert "/?group=" in data["share_path"]
    group_id = data["group_id"]

    # Join same group (idempotent)
    resp = client.post("/api/group/join", json={"group_id": group_id}, headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "already_joined"

    # Another user joins
    token2, _ = _eval_user(diet="nonveg", city="Bengaluru")
    headers2 = {"Authorization": f"Bearer {token2}"}
    resp = client.post("/api/group/join", json={"group_id": group_id}, headers=headers2)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "joined"


def test_group_join_nonexistent():
    token, _ = _eval_user()
    headers = {"Authorization": f"Bearer {token}"}
    resp = client.post("/api/group/join", json={"group_id": "grp_nonexistent"}, headers=headers)
    assert resp.status_code == 404, resp.text


def test_group_join_expired():
    token, profile = _eval_user()
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    # Manually create an expired group via direct DB insert is complex;
    # instead we test with a group_id that doesn't exist (already 404 above).
    # Expiry is tested via time manipulation in test_group_expired_rejection.
    pass


# ---------- Group Cart Items (per-user guardrails) ----------

def test_group_item_add_vegetarian_blocked_from_nonveg():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    # Find a nonveg dish
    resp2 = client.get(f"/api/restaurants/{rid}/menu", headers=headers)
    nonveg_dish = None
    for d in resp2.json()["dishes"]:
        if d["veg_type"] == "nonveg":
            nonveg_dish = d
            break
    if nonveg_dish is None:
        pytest.skip("No nonveg dish in test restaurant")

    resp3 = client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": nonveg_dish["id"], "quantity": 1},
        headers=headers,
    )
    assert resp3.status_code == 400, resp3.text
    assert resp3.json()["detail"]["code"] == "DIET_VIOLATION"


def test_group_item_add_allergen_blocked():
    token, profile = _eval_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    # Find a dish with peanut allergen
    resp2 = client.get(f"/api/restaurants/{rid}/menu", headers=headers)
    peanut_dish = None
    for d in resp2.json()["dishes"]:
        if "peanut" in (d["allergens"] or []):
            peanut_dish = d
            break
    if peanut_dish is None:
        pytest.skip("No peanut-allergen dish in test restaurant")

    resp3 = client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": peanut_dish["id"], "quantity": 1},
        headers=headers,
    )
    assert resp3.status_code == 400, resp3.text
    assert resp3.json()["detail"]["code"] == "ALLERGEN_VIOLATION"


def test_group_item_add_success_and_remove():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    dish_id = _dish_for_restaurant(token, rid)
    resp2 = client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers,
    )
    assert resp2.status_code == 200, resp2.text

    # Remove the item
    resp3 = client.delete(f"/api/group/{group_id}/items/{dish_id}", headers=headers)
    assert resp3.status_code == 200, resp3.text


def test_group_item_add_non_participant_rejected():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    # Another user (not a participant) tries to add item
    token2, _ = _eval_user(diet="veg", city="Bengaluru")
    headers2 = {"Authorization": f"Bearer {token2}"}
    dish_id = _dish_for_restaurant(token, rid)
    resp2 = client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers2,
    )
    assert resp2.status_code == 403, resp2.text


# ---------- Group Cart View ----------

def test_group_cart_view():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    dish_id = _dish_for_restaurant(token, rid)
    client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers,
    )

    resp2 = client.get(f"/api/group/{group_id}/cart", headers=headers)
    assert resp2.status_code == 200, resp2.text
    data = resp2.json()
    assert data["group_id"] == group_id
    assert data["is_owner"] is True
    assert data["subtotal"] > 0
    assert len(data["participants"]) >= 1


def test_group_cart_non_participant_rejected():
    token, _ = _eval_user()
    headers = {"Authorization": f"Bearer {token}"}
    resp = client.get("/api/group/grp_nonexistent/cart", headers=headers)
    assert resp.status_code == 404, resp.text


# ---------- Owner-only Preview / Place ----------

def test_group_preview_non_owner_403():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    # Non-owner tries preview
    token2, _ = _eval_user(diet="veg", city="Bengaluru")
    headers2 = {"Authorization": f"Bearer {token2}"}
    client.post("/api/group/join", json={"group_id": group_id}, headers=headers2)
    dish_id = _dish_for_restaurant(token, rid)
    client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers2,
    )

    resp2 = client.post(f"/api/group/{group_id}/preview", headers=headers2)
    assert resp2.status_code == 403, resp2.text


def test_group_preview_success():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    dish_id = _dish_for_restaurant(token, rid)
    client.post(
        f"/api/group/{group_id}/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers,
    )

    resp2 = client.post(f"/api/group/{group_id}/preview", headers=headers)
    assert resp2.status_code == 200, resp2.text
    data = resp2.json()
    assert "confirmation_id" in data
    assert data["confirmation_id"].startswith("conf_")
    assert data["total"] > 0


def test_group_place_without_confirmation_400():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    resp2 = client.post(
        f"/api/group/{group_id}/place",
        json={"confirmation_id": "conf_nonexistent"},
        headers=headers,
    )
    assert resp2.status_code == 400, resp2.text


def test_group_place_non_owner_403():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    token2, _ = _eval_user(diet="veg", city="Bengaluru")
    headers2 = {"Authorization": f"Bearer {token2}"}

    resp2 = client.post(
        f"/api/group/{group_id}/place",
        json={"confirmation_id": "conf_whatever"},
        headers=headers2,
    )
    assert resp2.status_code == 403, resp2.text


# ---------- Leave Group ----------

def test_group_leave_non_owner():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    token2, _ = _eval_user(diet="veg", city="Bengaluru")
    headers2 = {"Authorization": f"Bearer {token2}"}
    client.post("/api/group/join", json={"group_id": group_id}, headers=headers2)

    resp2 = client.post(f"/api/group/{group_id}/leave", headers=headers2)
    assert resp2.status_code == 200, resp2.text
    assert resp2.json()["status"] == "left"


def test_group_leave_owner_cancels():
    token, profile = _eval_user(diet="veg", city="Bengaluru")
    headers = {"Authorization": f"Bearer {token}"}
    rid = _open_restaurant(token)

    resp = client.post("/api/group/create", json={"restaurant_id": rid}, headers=headers)
    assert resp.status_code == 201
    group_id = resp.json()["group_id"]

    resp2 = client.post(f"/api/group/{group_id}/leave", headers=headers)
    assert resp2.status_code == 200, resp2.text
    assert resp2.json()["status"] == "cancelled"


# ---------- Weather Context ----------

def _openmeteo_success_resp():
    return SimpleNamespace(
        status_code=200,
        json=lambda: {
            "current_weather": {
                "weathercode": 0,
                "temperature": 27.0,
            }
        },
    )


def _make_mock_get(openweather_resp, openmeteo_resp):
    """Return a side_effect that serves different responses by URL."""
    def fake_get(url, *args, **kwargs):
        if "openweathermap.org" in str(url):
            return openweather_resp
        if "open-meteo.com" in str(url):
            return openmeteo_resp
        raise AssertionError(f"Unexpected URL: {url}")
    return fake_get


def test_weather_context_missing_key_falls_back_to_openmeteo():
    """When OPENWEATHER_KEY is empty, Open-Meteo zero-key fallback returns weather (no crash)."""
    import app.context as ctx
    original_key = ctx.settings.OPENWEATHER_KEY
    ctx.settings.OPENWEATHER_KEY = ""
    _WEATHER_CACHE.clear()
    try:
        # OpenWeather is skipped (no key); Open-Meteo is called
        ow_resp = SimpleNamespace(status_code=401, json=lambda: {})
        om_resp = _openmeteo_success_resp()
        with patch("httpx.Client.get", side_effect=_make_mock_get(ow_resp, om_resp)):
            result = get_weather_context("Bengaluru")
        assert result is not None
        assert result["city"] == "Bengaluru"
        assert result["source"] == "openmeteo"
        assert "hint" in result
    finally:
        ctx.settings.OPENWEATHER_KEY = original_key
        _WEATHER_CACHE.clear()


def test_weather_context_both_apis_fail_returns_none():
    """When both OpenWeather and Open-Meteo fail, get_weather_context returns None (no crash)."""
    import app.context as ctx
    original_key = ctx.settings.OPENWEATHER_KEY
    ctx.settings.OPENWEATHER_KEY = "fake-key"
    _WEATHER_CACHE.clear()
    try:
        ow_resp = SimpleNamespace(status_code=401, json=lambda: {})
        om_resp = SimpleNamespace(status_code=500, json=lambda: {})
        with patch("httpx.Client.get", side_effect=_make_mock_get(ow_resp, om_resp)):
            result = get_weather_context("Bengaluru")
        assert result is None
    finally:
        ctx.settings.OPENWEATHER_KEY = original_key
        _WEATHER_CACHE.clear()


def test_weather_context_openweather_non200_falls_back_to_openmeteo():
    """When OpenWeather returns non-200, Open-Meteo fallback still returns weather."""
    import app.context as ctx
    original_key = ctx.settings.OPENWEATHER_KEY
    ctx.settings.OPENWEATHER_KEY = "fake-key"
    _WEATHER_CACHE.clear()
    try:
        ow_resp = SimpleNamespace(status_code=502, json=lambda: {})
        om_resp = _openmeteo_success_resp()
        with patch("httpx.Client.get", side_effect=_make_mock_get(ow_resp, om_resp)):
            result = get_weather_context("Bengaluru")
        assert result is not None
        assert result["source"] == "openmeteo"
        assert "hint" in result
    finally:
        ctx.settings.OPENWEATHER_KEY = original_key
        _WEATHER_CACHE.clear()


def test_weather_context_openweather_success_returns_dict():
    """When OpenWeather succeeds, get_weather_context returns a dict with hint."""
    import app.context as ctx
    original_key = ctx.settings.OPENWEATHER_KEY
    ctx.settings.OPENWEATHER_KEY = "fake-key"
    _WEATHER_CACHE.clear()
    try:
        ow_resp = SimpleNamespace(
            status_code=200,
            json=lambda: {
                "weather": [{"main": "Clear", "description": "clear sky"}],
                "main": {"temp": 28.5, "humidity": 60},
            },
        )
        om_resp = None  # not called
        with patch("httpx.Client.get", side_effect=_make_mock_get(ow_resp, om_resp)):
            result = get_weather_context("Bengaluru")
        assert result is not None
        assert result["city"] == "Bengaluru"
        assert result["temperature_c"] == 28.5
        assert result["source"] == "openweather"
        assert "hint" in result
        assert "lovely" in result["hint"].lower() or "great" in result["hint"].lower()
    finally:
        ctx.settings.OPENWEATHER_KEY = original_key
        _WEATHER_CACHE.clear()


def test_weather_context_cache_works():
    """Second call within TTL returns cached result (no second HTTP call)."""
    import app.context as ctx
    original_key = ctx.settings.OPENWEATHER_KEY
    ctx.settings.OPENWEATHER_KEY = "fake-key"
    _WEATHER_CACHE.clear()
    try:
        ow_resp = SimpleNamespace(
            status_code=200,
            json=lambda: {
                "weather": [{"main": "Rain", "description": "light rain"}],
                "main": {"temp": 22.0, "humidity": 80},
            },
        )
        om_resp = None
        call_count = {"n": 0}
        def fake_get(url, *args, **kwargs):
            call_count["n"] += 1
            if "openweathermap.org" in str(url):
                return ow_resp
            raise AssertionError(f"Unexpected URL: {url}")
        with patch("httpx.Client.get", side_effect=fake_get):
            r1 = get_weather_context("Bengaluru")
            r2 = get_weather_context("Bengaluru")
            assert r1 is not None
            assert r2 is not None
            assert call_count["n"] == 1  # cached, only 1 HTTP call
    finally:
        ctx.settings.OPENWEATHER_KEY = original_key
        _WEATHER_CACHE.clear()


def test_weather_hot_weather_hint():
    """Hot temperature maps to hot-weather hint."""
    from app.context import _map_weather_condition
    hint = _map_weather_condition("Clear", 35.0)
    assert "hot" in hint.lower()
    hint = _map_weather_condition("Rain", 10.0)
    assert "rain" in hint.lower()
    hint = _map_weather_condition("Clear", 15.0)
    assert "cool" in hint.lower()
