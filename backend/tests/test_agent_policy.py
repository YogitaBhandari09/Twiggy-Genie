"""Offline agent-policy tests: no live Gemini, MCP, or weather calls."""

import asyncio
import copy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from google.genai import types

from app import agent as agent_mod


def _fc_response(tool_name: str, args: dict | None = None):
    return SimpleNamespace(
        candidates=[
            SimpleNamespace(
                content=types.Content(
                    role="model",
                    parts=[types.Part(function_call=types.FunctionCall(name=tool_name, args=args or {}))],
                )
            )
        ],
        usage_metadata=None,
    )


def _text_response(text: str):
    return SimpleNamespace(
        candidates=[SimpleNamespace(content=types.Content(role="model", parts=[types.Part(text=text)]))],
        usage_metadata=None,
    )


def _parse_sse(events: list[str]) -> list[dict]:
    return [
        __import__("json").loads(event[len("data: "):].strip())
        for event in events
        if event.startswith("data: ")
    ]


async def _collect(agen) -> list[str]:
    return [item async for item in agen]


@pytest.fixture()
def offline_agent(monkeypatch):
    """Patch every external dependency of run_agent_stream."""
    monkeypatch.setattr(agent_mod.settings, "GEMINI_API_KEY", "offline-test-key")
    monkeypatch.setattr(agent_mod, "get_weather_context", lambda *a, **kw: None)
    monkeypatch.setattr(
        agent_mod.genai,
        "Client",
        lambda api_key: SimpleNamespace(aio=SimpleNamespace(aclose=AsyncMock())),
    )
    agent_mod.clear_history("u_policy", "s_policy")


# ---------- Explicit Yes/No confirmation before place_order ----------

@pytest.mark.parametrize(
    "message",
    [
        "Yes",
        "yes",
        "Haan",
        "Yes, place the order",
        "Yep, confirm",
        "Go ahead, place it",
        "ok confirm",
        "kar do",
    ],
)
def test_explicit_affirmative_allows_place_order(message):
    assert agent_mod._is_explicit_affirmative(message)
    assert agent_mod._policy_block_reason(
        "place_order",
        message=message,
        previewed_in_turn=False,
        high_value_unconfirmed=False,
        fresh_session=False,
        added_in_turn=False,
    ) is None


@pytest.mark.parametrize(
    "message",
    [
        "No, don't place it",
        "No",
        "nahi",
        "maybe",
        "what else is on the menu?",
        "yes, add a dosa first",
        "cancel my order",
        "wait",
        "change the quantity",
    ],
)
def test_non_affirmative_blocks_place_order(message):
    assert not agent_mod._is_explicit_affirmative(message)
    assert agent_mod._policy_block_reason(
        "place_order",
        message=message,
        previewed_in_turn=False,
        high_value_unconfirmed=False,
        fresh_session=False,
        added_in_turn=False,
    )


def test_place_order_blocked_in_same_turn_as_preview_order():
    reason = agent_mod._policy_block_reason(
        "place_order",
        message="Yes, place the order",
        previewed_in_turn=True,
        high_value_unconfirmed=False,
        fresh_session=False,
        added_in_turn=False,
    )
    assert reason and "same turn" in reason


def test_high_value_gate_blocks_place_order_even_on_yes():
    reason = agent_mod._policy_block_reason(
        "place_order",
        message="Yes, place the order",
        previewed_in_turn=False,
        high_value_unconfirmed=True,
        fresh_session=False,
        added_in_turn=False,
    )
    assert reason and "High-value" in reason


def test_stream_blocks_preview_and_place_order_in_same_turn(offline_agent, monkeypatch):
    """Even if Gemini asks for both in one turn, place_order never reaches /mcp."""
    profile = {"id": "u_policy", "name": "Test", "diet": "veg", "allergens": [], "city": "Bengaluru", "default_budget": 500}
    preview_payload = {"confirmation_id": "conf_abc", "total": 285, "requires_high_value_confirm": False}

    async def fake_list(_token):
        return [{"name": "preview_order", "description": "", "inputSchema": {"type": "object", "properties": {}}}]

    async def fake_call(_token, tool_name, _args):
        assert tool_name == "preview_order"
        return preview_payload

    responses = iter([
        _fc_response("preview_order"),
        _fc_response("place_order", {"confirmation_id": "conf_abc"}),
        _text_response("Would you like me to place this order for ₹285? Reply Yes or No."),
    ])

    async def fake_generate(*_args, **_kwargs):
        return next(responses)

    monkeypatch.setattr(agent_mod, "mcp_list_tools", fake_list)
    monkeypatch.setattr(agent_mod, "mcp_call_tool", fake_call)
    monkeypatch.setattr(agent_mod, "_generate_content_with_retry", fake_generate)

    events = _parse_sse(asyncio.run(_collect(agent_mod.run_agent_stream(profile, "tok", "Yes, place the order", "s_policy"))))
    tool_calls = [e["tool"] for e in events if e["type"] == "tool_call"]
    assert tool_calls == ["preview_order"]
    assert events[-1]["type"] == "done"
    assert "Yes or No" in events[-1]["message"]


# ---------- Browsing/discovery never auto-adds to cart ----------

@pytest.mark.parametrize("message", ["spicy khana", "suggest lunch", "kuch veg dikhao", "best dosa nearby"])
def test_discovery_query_blocks_auto_add_to_cart(message):
    assert not agent_mod._has_explicit_selection_intent(message)
    assert agent_mod._policy_block_reason(
        "add_to_cart",
        message=message,
        previewed_in_turn=False,
        high_value_unconfirmed=False,
        fresh_session=True,
        added_in_turn=False,
    )


@pytest.mark.parametrize("message", ["add Mysore Masala Dosa", "pehle wala add kar do", "yes add it", "make it two", "D0001"])
def test_explicit_selection_allows_add_to_cart(message):
    assert agent_mod._has_explicit_selection_intent(message)
    assert agent_mod._policy_block_reason(
        "add_to_cart",
        message=message,
        previewed_in_turn=False,
        high_value_unconfirmed=False,
        fresh_session=True,
        added_in_turn=False,
    ) is None


def test_stream_steers_discovery_to_choices_without_add_to_cart(offline_agent, monkeypatch):
    profile = {"id": "u_policy", "name": "Test", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "default_budget": 500}

    async def fake_list(_token):
        return [
            {"name": "add_to_cart", "description": "", "inputSchema": {"type": "object", "properties": {}}},
            {"name": "search_restaurants", "description": "", "inputSchema": {"type": "object", "properties": {}}},
        ]

    mcp_calls: list[str] = []

    async def fake_call(_token, tool_name, _args):
        mcp_calls.append(tool_name)
        return {"count": 1, "restaurants": []}

    responses = iter([
        _fc_response("add_to_cart", {"dish_id": "D0001"}),
        _fc_response("search_restaurants", {"cuisine": "South Indian"}),
        _text_response("Which one would you like?"),
    ])

    async def fake_generate(*_args, **_kwargs):
        return next(responses)

    monkeypatch.setattr(agent_mod, "mcp_list_tools", fake_list)
    monkeypatch.setattr(agent_mod, "mcp_call_tool", fake_call)
    monkeypatch.setattr(agent_mod, "_generate_content_with_retry", fake_generate)

    events = _parse_sse(asyncio.run(_collect(agent_mod.run_agent_stream(profile, "tok", "spicy khana", "s_policy"))))
    assert "add_to_cart" not in mcp_calls
    assert [e["tool"] for e in events if e["type"] == "tool_call"] == ["search_restaurants"]


# ---------- get_menu compaction (agent-side only) ----------

def _sample_menu():
    return {
        "restaurant": {"id": "R001", "name": "Test Kitchen", "description": "great food"},
        "dishes": [
            {
                "id": f"D{i:04d}",
                "restaurant_id": "R001",
                "name": f"Dish {i}",
                "veg_type": "egg" if i % 7 == 0 else "veg",
                "jain_friendly": i % 3 == 0,
                "spice_level": i % 5,
                "allergens": ["peanut"] if i == 3 else [],
                "price": 100 + i,
                "prep_minutes": 10 + i,
                "rating": round(4.9 - i * 0.05, 2),
                "eta_minutes": 20 + i,
                "extra_noise": "x" * 500,
            }
            for i in range(1, 21)
        ],
    }


def test_get_menu_compaction_caps_at_10_safe_dishes_and_preserves_fields():
    raw = _sample_menu()
    original = copy.deepcopy(raw)
    profile = {"diet": "veg", "allergens": ["peanut"]}

    compact = agent_mod._compact_menu_for_model(raw, profile)

    assert raw == original, "Raw /mcp payload must never be mutated"
    assert len(compact["dishes"]) == agent_mod.MAX_COMPACT_MENU_DISHES
    assert compact["dishes_omitted"] > 0
    for dish in compact["dishes"]:
        assert set(dish.keys()) == set(agent_mod.MENU_COMPACT_KEYS)
        assert dish["veg_type"] == "veg"
        assert "peanut" not in (dish["allergens"] or [])
    ratings = [d["rating"] for d in compact["dishes"]]
    assert ratings == sorted(ratings, reverse=True)
    assert compact["restaurant"]["name"] == "Test Kitchen"


def test_stream_compacts_menu_only_for_model(offline_agent, monkeypatch):
    profile = {"id": "u_policy", "name": "Test", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "default_budget": 500}
    raw = _sample_menu()

    async def fake_list(_token):
        return [{"name": "get_menu", "description": "", "inputSchema": {"type": "object", "properties": {}}}]

    async def fake_call(_token, _tool_name, _args):
        return raw

    captured: dict = {}
    responses = iter([_fc_response("get_menu", {"restaurant_id": "R001"}), _text_response("Here are the options.")])

    async def fake_generate(_client, *, contents, config, **_kwargs):
        for content in contents:
            for part in content.parts or []:
                fr = getattr(part, "function_response", None)
                if fr and fr.name == "get_menu":
                    captured["result"] = fr.response["result"]
        return next(responses)

    monkeypatch.setattr(agent_mod, "mcp_list_tools", fake_list)
    monkeypatch.setattr(agent_mod, "mcp_call_tool", fake_call)
    monkeypatch.setattr(agent_mod, "_generate_content_with_retry", fake_generate)

    events = _parse_sse(asyncio.run(_collect(agent_mod.run_agent_stream(profile, "tok", "show me the menu", "s_policy"))))
    tool_results = [e["result"] for e in events if e["type"] == "tool_result"]
    assert len(tool_results[0]["dishes"]) == 20, "UI/SSE receives untouched /mcp output"
    assert len(captured["result"]["dishes"]) == 10, "Gemini receives compacted dishes"
    assert set(captured["result"]["dishes"][0].keys()) == set(agent_mod.MENU_COMPACT_KEYS)


# ---------- Prompt rules: language mirroring, budget-with-fees, preview question ----------

def test_prompt_language_mirroring(monkeypatch):
    monkeypatch.setattr(agent_mod, "get_weather_context", lambda *a, **kw: None)
    profile = {"diet": "veg", "allergens": [], "city": "Bengaluru", "default_budget": 500}
    prompt = agent_mod.build_system_prompt(profile)
    english = f"{prompt}\n{agent_mod._language_instruction('suggest a spicy veg lunch')}"
    hinglish = f"{prompt}\n{agent_mod._language_instruction('spicy khana dikhao')}"
    assert "English in -> clean English out" in english
    assert "wrote in **English**" in english
    assert "Hinglish / Hindi in -> natural Hinglish out" in hinglish
    assert "wrote in **Hinglish / Hindi**" in hinglish


def test_prompt_budget_with_fees_and_yes_no(monkeypatch):
    monkeypatch.setattr(agent_mod, "get_weather_context", lambda *a, **kw: None)
    prompt = agent_mod.build_system_prompt(
        {"diet": "veg", "allergens": [], "city": "Bengaluru", "default_budget": 500}
    )
    assert "max_price = floor((budget - 30) / 1.05)" in prompt
    assert "447" in prompt
    assert "Reply Yes or No." in prompt
    assert "Yes ya No boliye." in prompt
    assert "NEVER auto-add to cart" in prompt
