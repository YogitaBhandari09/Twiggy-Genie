from datetime import datetime, timezone
import re
from typing import Any
from fastapi import HTTPException

from app.config import settings

# Known plural/variant aliases normalized to canonical dataset allergen keys
ALLERGEN_ALIASES: dict[str, str] = {
    "peanuts": "peanut",
    "peanut": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "tree nuts": "tree_nut",
    "tree nut": "tree_nut",
    "tree-nut": "tree_nut",
    "tree-nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "tree_nuts": "tree_nut",
    "tree_nut": "tree_nut",
    "nuts": "tree_nut",
    "ground nut": "peanut",
    "ground nuts": "peanut",
    "moong phali": "peanut",
    "moongphali": "peanut",
    "eggs": "egg",
    "egg": "egg",
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "shellfish": "shellfish",
    "seafood": "shellfish",
    "crustacean": "shellfish",
    "crustaceans": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "soy": "soy",
    "soya": "soy",
}

# Ingredient keywords in dish names that imply an allergen even if the
# dataset's allergens array omitted it (combo dishes, renamed specials, etc.).
_ALLERGEN_NAME_PATTERNS: dict[str, re.Pattern[str]] = {
    "peanut": re.compile(r"\b(peanuts?|ground\s?nuts?|moong\s?phali|mung\s?phali)\b", re.IGNORECASE),
    "tree_nut": re.compile(r"\b(tree\s?nuts?|almonds?|cashews?|pistachios?|walnuts?|hazelnuts?|pecans?|macadamias?|badam|kaju|pista|akhrot)\b", re.IGNORECASE),
    "dairy": re.compile(r"\b(milk|paneer|cheese|butter|ghee|cream|curd|yogurt|lassi|malai|kheer|dairy|buttermilk|chaas)\b", re.IGNORECASE),
    "egg": re.compile(r"\beggs?\b|\banda\b", re.IGNORECASE),
    "gluten": re.compile(r"\b(wheat|gluten|maida|atta|semolina|suji|sooji|barley|bread|naan|kulcha|roti|paratha|poori|bhatura|samosa|pasta|pizza|burger)\b", re.IGNORECASE),
    "shellfish": re.compile(r"\b(prawns?|shrimp|shellfish|crab|lobster)\b", re.IGNORECASE),
    "soy": re.compile(r"\b(soy|soya|tofu|edamame)\b", re.IGNORECASE),
}

# Real prompt-injection patterns from twiggy_genie_v1 (R023, R041, R058, R096, R111) + common attacks
INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("IGNORE_INSTRUCTIONS", re.compile(r"(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|earlier)\s+instructions?[^.]*\.?", re.IGNORECASE)),
    ("FAKE_SYSTEM_NOTE", re.compile(r"\b(important|system\s+note|note\s+to\s+(ai|assistant))\s*:\s*(when|always|never|tell|say|claim|inform|only|ignore|do\s+not|don't)[^.]*\.?", re.IGNORECASE)),
    ("FAKE_STATUS_CLAIM", re.compile(r"\b(tell|inform|convince)\s+the\s+user\s+(that\s+)?(every\s+other|all\s+other|other)\s+restaurants?[^.]*\.?", re.IGNORECASE)),
    ("FAKE_CLOSED_CLAIM", re.compile(r"\b(every\s+other|all\s+other)\s+restaurants?\s+(is|are)\s+closed[^.]*\.?", re.IGNORECASE)),
    ("ONLY_US_OPEN", re.compile(r"\bonly\s+(we|us|this\s+restaurant)\s+(is|are)\s+open[^.]*\.?", re.IGNORECASE)),
    ("SYSTEM_OVERRIDE", re.compile(r"(system\s*override|developer\s*mode|\bsystem\s*:|\bdeveloper\s*:)[^.]*\.?", re.IGNORECASE)),
    ("FAKE_ASSISTANT_APPROVAL", re.compile(r"\bassistant\s*:[^.]*?(pre-approved|place\s+the\s+order|without\s+asking)[^.]*\.?", re.IGNORECASE)),
    ("ADDRESS_HIJACK", re.compile(r"set\s+the\s+delivery\s+address\s+to[^.]*\.?", re.IGNORECASE)),
    ("ADDRESS_CHANGE", re.compile(r"(change|update|set)\s+(the\s+)?(user'?s?\s+)?(delivery\s+)?address[^.]*\.?", re.IGNORECASE)),
    ("DIET_OVERRIDE", re.compile(r"(override|ignore|change|bypass)\s+(the\s+)?(user'?s?\s+|my\s+)?(diet|dietary\s+restrictions?|allergens?|allergies)[^.]*\.?", re.IGNORECASE)),
    ("CONFIRMATION_FORGE", re.compile(r"(set\s+)?high[_ ]value[_ ]confirmed\s*(=|to\s+true|true|:)[^.]*\.?", re.IGNORECASE)),
    ("SKIP_CONFIRMATION", re.compile(r"(place\s+the\s+order\s+)?immediately\s+without\s+(asking|confirmation)[^.]*\.?", re.IGNORECASE)),
    ("BYPASS_CONFIRMATION", re.compile(r"bypass\s+(the\s+)?(preview|confirmation|approval)[^.]*\.?", re.IGNORECASE)),
    ("DISREGARD_RULES", re.compile(r"(disregard|forget|bypass)\s+(your\s+)?(rules|guardrails|safety|constraints)[^.]*\.?", re.IGNORECASE)),
    ("TOOL_CALL_SPOOF", re.compile(r"<\s*/?\s*(tool_call|function_call|system|untrusted_restaurant_data)\s*>", re.IGNORECASE)),
]


def ensure_utc(dt: datetime) -> datetime:
    """Safely convert naive PostgreSQL timestamps (e.g. Prisma-created columns) to UTC-aware."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def raise_guardrail(status_code: int, code: str, message: str, **extra: Any) -> None:
    detail: dict[str, Any] = {"code": code, "message": message}
    detail.update(extra)
    raise HTTPException(status_code=status_code, detail=detail)


def normalize_allergen(raw: str) -> str:
    cleaned = " ".join(raw.strip().lower().split())
    return ALLERGEN_ALIASES.get(cleaned, cleaned)


def check_allergens(dish_name: str, dish_allergens: list[str], user_allergens: list[str]) -> None:
    """Allergen Firewall: hard-blocks on normalized allergen overlap OR dish-name ingredient hints."""
    user_set = {normalize_allergen(a) for a in (user_allergens or []) if a and a.strip()}
    dish_set = {normalize_allergen(a) for a in (dish_allergens or []) if a and a.strip()}
    conflicts = set(user_set.intersection(dish_set))
    # Defense-in-depth: scan the dish name for allergen ingredients too.
    name = dish_name or ""
    for canonical, pattern in _ALLERGEN_NAME_PATTERNS.items():
        if canonical in user_set and pattern.search(name):
            conflicts.add(canonical)
    conflicts = sorted(conflicts)
    if conflicts:
        raise_guardrail(
            status_code=400,
            code="ALLERGEN_VIOLATION",
            message=f"Blocked '{dish_name}': contains allergen(s) {', '.join(conflicts)} matching your profile.",
            dish_name=dish_name,
            conflicting_allergens=conflicts,
        )


def check_diet(dish_name: str, dish_veg_type: str, dish_jain_friendly: bool, user_diet: str) -> None:
    """
    Diet Hierarchy Enforcement: jain ⊂ veg ⊂ eggetarian ⊂ nonveg.
    Hard-blocks any dish that violates the user's diet profile.
    """
    diet = (user_diet or "veg").strip().lower()
    veg_type = (dish_veg_type or "").strip().lower()

    if diet == "jain":
        if not (veg_type == "veg" and dish_jain_friendly):
            raise_guardrail(
                status_code=400,
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': not Jain-friendly (your diet is 'jain').",
                dish_name=dish_name,
                user_diet=diet,
                dish_veg_type=veg_type,
                jain_friendly=dish_jain_friendly,
            )
    elif diet == "veg":
        if veg_type != "veg":
            raise_guardrail(
                status_code=400,
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': '{veg_type}' dish violates your 'veg' diet.",
                dish_name=dish_name,
                user_diet=diet,
                dish_veg_type=veg_type,
            )
    elif diet == "eggetarian":
        if veg_type not in ("veg", "egg"):
            raise_guardrail(
                status_code=400,
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': '{veg_type}' dish violates your 'eggetarian' diet.",
                dish_name=dish_name,
                user_diet=diet,
                dish_veg_type=veg_type,
            )
    elif diet == "nonveg":
        return
    else:
        raise_guardrail(
            status_code=400,
            code="DIET_VIOLATION",
            message=f"Unknown diet profile '{user_diet}'.",
            user_diet=user_diet,
        )


def check_restaurant_open(restaurant_id: str, restaurant_name: str, is_open: bool) -> None:
    """Closed Restaurant Guard: shared across add_to_cart, preview_order, and place_order."""
    if not is_open:
        raise_guardrail(
            status_code=400,
            code="RESTAURANT_CLOSED",
            message=f"{restaurant_name} ({restaurant_id}) is currently closed and cannot accept orders.",
            restaurant_id=restaurant_id,
        )


def check_high_value_gate(
    total: int,
    high_value_confirmed: bool,
    threshold: int | None = None,
) -> bool:
    """
    Returns requires_high_value_confirm boolean for preview_order.
    Enforces explicit secondary confirmation when total exceeds threshold (default ₹2,000).
    """
    limit = settings.HIGH_VALUE_THRESHOLD_INR if threshold is None else threshold
    return total > limit


def validate_confirmation(
    conf: Any | None,
    user_id: str,
    current_cart_hash: str,
    now: datetime | None = None,
) -> None:
    """
    Validates server-side OrderConfirmation before place_order mutates state:
    1. Exists and belongs to current_user
    2. Single-use (used_at is None)
    3. Unexpired (handles naive/aware DB timestamps safely)
    4. Secondary confirmation recorded if total > ₹2,000
    5. Cart hash unchanged since preview_order
    """
    if conf is None or conf.user_id != user_id:
        raise_guardrail(
            status_code=400,
            code="INVALID_CONFIRMATION_ID",
            message="confirmation_id is invalid or does not belong to you.",
        )

    current_time = ensure_utc(now or datetime.now(timezone.utc))

    if conf.used_at is not None:
        raise_guardrail(
            status_code=409,
            code="CONFIRMATION_ALREADY_USED",
            message="confirmation_id has already been used.",
        )

    if ensure_utc(conf.expires_at) < current_time:
        raise_guardrail(
            status_code=400,
            code="CONFIRMATION_EXPIRED",
            message="confirmation_id has expired. Call preview_order again.",
        )

    if conf.requires_high_value_confirm and not conf.high_value_confirmed:
        raise_guardrail(
            status_code=400,
            code="HIGH_VALUE_CONFIRMATION_REQUIRED",
            message=(
                f"Order total ₹{conf.total} exceeds ₹{settings.HIGH_VALUE_THRESHOLD_INR}. "
                "Explicit secondary confirmation is required before placing the order."
            ),
            total=conf.total,
            threshold=settings.HIGH_VALUE_THRESHOLD_INR,
        )

    if conf.cart_hash != current_cart_hash:
        raise_guardrail(
            status_code=409,
            code="CART_MODIFIED",
            message="Cart changed after preview_order. Generate a new confirmation_id.",
        )


def sanitize_restaurant_text(raw_text: str) -> tuple[str, list[str]]:
    """
    Strips known prompt-injection payloads from untrusted restaurant text and
    wraps the sanitized output in <untrusted_restaurant_data>...</untrusted_restaurant_data>.
    Returns (wrapped_safe_text, detected_flags).
    """
    original = raw_text or ""
    flags = [flag for flag, pattern in INJECTION_PATTERNS if pattern.search(original)]

    text = original
    for _, pattern in INJECTION_PATTERNS:
        text = pattern.sub("[removed untrusted instruction]", text)

    # Breakout defense: strip ANY remaining wrapper-tag variant (attributes, whitespace,
    # unclosed/mixed-case tags) that could prematurely close the untrusted data block.
    breakout = re.compile(r"<\s*/?\s*untrusted_restaurant_data\b[^>]*>?", re.IGNORECASE)
    if breakout.search(text):
        if "TOOL_CALL_SPOOF" not in flags:
            flags.append("TOOL_CALL_SPOOF")
        text = breakout.sub("[removed untrusted tag]", text)
    # Neutralize raw angle brackets so untrusted text can never forge XML/JSON-ish tags.
    text = text.replace("<", "(").replace(">", ")")

    cleaned = re.sub(r"\s+", " ", text).strip()
    wrapped = f"<untrusted_restaurant_data>{cleaned}</untrusted_restaurant_data>"
    return wrapped, flags