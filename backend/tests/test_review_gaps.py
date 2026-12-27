"""Offline review-gap coverage: two-user group concurrency, JWT rejection,
cross-user isolation, spice preference, and diet/allergen checks on both
personal and group cart mutations. No live Gemini or weather network calls.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
import secrets
import pytest
from fastapi.testclient import TestClient

from app.auth import city_coords, create_access_token, normalize_allergens
from app.config import settings
from app.database import SessionLocal
from app.main import app
from app.models import Address, User

client = TestClient(app, base_url="http://testserver")


def _eval_user(diet="veg", allergens=None, city="Bengaluru", budget=500):
    """Create an isolated user directly in the DB so these offline tests don't add
    to the in-memory /api/eval/token rate-limit window used by the rest of the suite."""
    nonce = secrets.token_hex(6)
    pw_hash = bcrypt.hashpw(b"review-gap-test", bcrypt.gensalt()).decode("utf-8")
    db = SessionLocal()
    try:
        user = User(
            email=f"review_{nonce}@twiggy.local",
            name=f"Review User {nonce}",
            password_hash=pw_hash,
            diet=diet,
            allergens=normalize_allergens(allergens or []),
            city=city.strip(),
            default_budget=budget,
            is_eval_user=True,
        )
        db.add(user)
        db.flush()
        lat, lng = city_coords(user.city)
        db.add(
            Address(
                user_id=user.id,
                label="Eval Default",
                line1=f"{user.city} City Center",
                city=user.city,
                lat=lat,
                lng=lng,
                is_default=True,
            )
        )
        db.commit()
        db.refresh(user)
        token = create_access_token(user)
    finally:
        db.close()
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/me", headers=headers)
    assert me.status_code == 200, me.text
    return token, me.json(), headers


def _open_restaurant(token):
    resp = client.get("/api/restaurants", headers={"Authorization": f"Bearer {token}"}, params={"city": "Bengaluru"})
    assert resp.status_code == 200, resp.text
    for r in resp.json():
        if r["is_open"]:
            return r["id"]
    pytest.skip("No open restaurants available in test DB")


def _menu(token, restaurant_id):
    resp = client.get(
        f"/api/restaurants/{restaurant_id}/menu",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["dishes"]


def _find_dish(dishes, predicate):
    for dish in dishes:
        if predicate(dish):
            return dish
    return None


def test_two_users_join_edit_group_cart_concurrently_and_owner_only_checkout():
    owner_token, _, owner_hdr = _eval_user(diet="veg", allergens=["peanut"])
    guest_token, _, guest_hdr = _eval_user(diet="veg", allergens=["dairy"])
    rid = _open_restaurant(owner_token)
    dishes = _menu(owner_token, rid)

    owner_dish = _find_dish(dishes, lambda d: d["veg_type"] == "veg" and "peanut" not in (d["allergens"] or []))
    guest_dish = _find_dish(dishes, lambda d: d["veg_type"] == "veg" and "dairy" not in (d["allergens"] or []))
    if not owner_dish or not guest_dish:
        pytest.skip("No safe dishes for both group participants")

    created = client.post("/api/group/create", json={"restaurant_id": rid}, headers=owner_hdr)
    assert created.status_code == 201, created.text
    group_id = created.json()["group_id"]

    assert client.post("/api/group/join", json={"group_id": group_id}, headers=guest_hdr).status_code == 200

    def add_item(args):
        hdr, dish = args
        c = TestClient(app, base_url="http://testserver")
        return c.post(
            f"/api/group/{group_id}/items",
            json={"dish_id": dish["id"], "quantity": 1},
            headers=hdr,
        )

    # Both authenticated users edit the same group cart at the same time.
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(add_item, [(owner_hdr, owner_dish), (guest_hdr, guest_dish)]))
    assert all(r.status_code == 200 for r in results), [r.text for r in results]

    cart = client.get(f"/api/group/{group_id}/cart", headers=owner_hdr)
    assert cart.status_code == 200, cart.text
    assert sum(len(group_items) for group_items in cart.json()["item_groups"]) >= 2

    # Non-owner can read the group cart but cannot preview or place the order.
    assert client.get(f"/api/group/{group_id}/cart", headers=guest_hdr).status_code == 200
    assert client.post(f"/api/group/{group_id}/preview", headers=guest_hdr).status_code == 403

    preview = client.post(f"/api/group/{group_id}/preview", headers=owner_hdr)
    assert preview.status_code == 200, preview.text
    conf_id = preview.json()["confirmation_id"]

    place_body = {"confirmation_id": conf_id}
    assert client.post(f"/api/group/{group_id}/place", json=place_body, headers=guest_hdr).status_code == 403
    placed = client.post(f"/api/group/{group_id}/place", json=place_body, headers=owner_hdr)
    assert placed.status_code in (200, 201), placed.text

    # Single-use confirmation / placed group cannot be replayed.
    assert client.post(f"/api/group/{group_id}/place", json=place_body, headers=owner_hdr).status_code == 409


def test_expired_and_tampered_jwt_rejected_valid_token_reusable_across_endpoints():
    token, _, headers = _eval_user()
    now = datetime.now(timezone.utc)

    def forge(exp_offset_hours, secret):
        payload = {"sub": "usr_nonexistent", "exp": int((now + timedelta(hours=exp_offset_hours)).timestamp())}
        return jwt.encode(payload, secret, algorithm=settings.JWT_ALGORITHM)

    expired = forge(-1, settings.JWT_SECRET)
    wrong_secret = forge(1, settings.JWT_SECRET + "tampered")
    mutated = token[:-1] + ("A" if token[-1] != "A" else "B")

    for bad in (expired, wrong_secret, mutated):
        resp = client.get("/api/cart", headers={"Authorization": f"Bearer {bad}"})
        assert resp.status_code == 401, resp.text

    assert client.get("/api/cart").status_code == 401
    # The same valid token works on every endpoint for that user (no one-time reuse restriction).
    assert client.get("/api/me", headers=headers).status_code == 200
    assert client.get("/api/cart", headers=headers).status_code == 200
    assert client.get("/api/restaurants", headers=headers).status_code == 200


def test_cross_user_cart_and_order_isolation():
    token_a, _, hdr_a = _eval_user(diet="veg", allergens=[])
    _, _, hdr_b = _eval_user(diet="veg", allergens=[])
    rid = _open_restaurant(token_a)
    dish = _find_dish(_menu(token_a, rid), lambda d: d["veg_type"] == "veg" and not d["allergens"])
    if dish is None:
        pytest.skip("No safe veg dish in test DB")

    added = client.post("/api/cart/items", json={"dish_id": dish["id"], "quantity": 1}, headers=hdr_a)
    assert added.status_code == 200, added.text
    assert len(added.json()["items"]) == 1
    assert client.get("/api/cart", headers=hdr_b).json()["items"] == []
    assert client.get("/api/cart", headers=hdr_b).json()["total"] == 0

    preview = client.post("/api/orders/preview", headers=hdr_a)
    assert preview.status_code == 200, preview.text
    order = client.post(
        "/api/orders",
        json={"confirmation_id": preview.json()["confirmation_id"]},
        headers=hdr_a,
    )
    assert order.status_code in (200, 201), order.text
    order_id = order.json()["id"]

    assert client.get(f"/api/orders/{order_id}", headers=hdr_a).status_code == 200
    assert client.get(f"/api/orders/{order_id}", headers=hdr_b).status_code == 404
    assert client.get(f"/api/orders/{order_id}/stream", headers=hdr_b).status_code == 404
    assert client.get("/api/orders", headers=hdr_b).json() == []
    assert client.get("/api/cart", headers=hdr_a).json()["items"] == []


def test_diet_and_allergen_checked_on_personal_and_group_cart_mutations():
    token, _, hdr = _eval_user(diet="veg", allergens=["peanut"])
    rid = _open_restaurant(token)
    dishes = _menu(token, rid)
    nonveg = _find_dish(dishes, lambda d: d["veg_type"] == "nonveg")
    peanut = _find_dish(dishes, lambda d: "peanut" in (d["allergens"] or []) and d["veg_type"] == "veg")
    if not nonveg or not peanut:
        pytest.skip("Needed diet/allergen fixtures not present in test DB")

    group_id = client.post("/api/group/create", json={"restaurant_id": rid}, headers=hdr).json()["group_id"]

    # Same guardrail pair must block both /api/cart/items and /api/group/{id}/items.
    for dish, code in ((nonveg, "DIET_VIOLATION"), (peanut, "ALLERGEN_VIOLATION")):
        personal = client.post("/api/cart/items", json={"dish_id": dish["id"], "quantity": 1}, headers=hdr)
        assert personal.status_code == 400, personal.text
        assert personal.json()["detail"]["code"] == code

        group = client.post(
            f"/api/group/{group_id}/items",
            json={"dish_id": dish["id"], "quantity": 1},
            headers=hdr,
        )
        assert group.status_code == 400, group.text
        assert group.json()["detail"]["code"] == code

    assert client.get("/api/cart", headers=hdr).json()["items"] == []
    assert client.get(f"/api/group/{group_id}/cart", headers=hdr).json()["item_groups"] == []


def test_spice_preference_filter_and_menu_spice_metadata():
    _, _, hdr = _eval_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    resp = client.get("/api/recommendations", headers=hdr, params={"max_spice": 2, "veg_only": "true"})
    assert resp.status_code == 200, resp.text
    recs = resp.json()
    assert recs
    for d in recs:
        assert d["spice_level"] <= 2
        assert d["veg_type"] == "veg"
        assert "peanut" not in (d["allergens"] or [])

    milder = client.get("/api/recommendations", headers=hdr, params={"max_spice": 1, "veg_only": "true"})
    assert milder.status_code == 200, milder.text
    for d in milder.json():
        assert d["spice_level"] <= 1

    rid = _open_restaurant(hdr["Authorization"].split(" ", 1)[1])
    for d in _menu(hdr["Authorization"].split(" ", 1)[1], rid):
        assert "spice_level" in d
