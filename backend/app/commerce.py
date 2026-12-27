import asyncio
import hashlib
import json
import math
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from app.auth import city_coords, get_current_user, get_default_address
from app.config import settings
from app.database import SessionLocal, get_db
from app.guardrails import (
    check_allergens,
    check_diet,
    check_high_value_gate,
    check_restaurant_open,
    ensure_utc,
    sanitize_restaurant_text,
    validate_confirmation,
)
from app.models import (
    Cart,
    CartItem,
    Dish,
    Order,
    OrderConfirmation,
    OrderEvent,
    OrderItem,
    Restaurant,
    User,
)
from app.schemas import (
    CartItemAddRequest,
    CartItemOut,
    CartItemUpdateRequest,
    CartOut,
    DishOut,
    OrderEventOut,
    OrderItemOut,
    OrderOut,
    OrderPreviewOut,
    OrderPreviewRequest,
    PlaceOrderRequest,
    RestaurantMenuOut,
    RestaurantOut,
)

router = APIRouter(prefix="/api", tags=["Commerce"])

_ACTIVE_SIMULATOR_TASKS: set[asyncio.Task] = set()

# ---------- Read-heavy endpoint caches ----------
_RECS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_RECS_CACHE_TTL_SEC = 300  # 5 minutes

ORDER_PROGRESSION: list[tuple[str, str]] = [
    ("ACCEPTED", "Restaurant accepted your order."),
    ("PREPARING", "Chef has started preparing your dishes."),
    ("OUT_FOR_DELIVERY", "Delivery partner picked up your order."),
    ("DELIVERED", "Order delivered. Enjoy your meal!"),
]

CANCELLABLE_STATUSES = {"PLACED", "ACCEPTED"}


class ConfirmHighValueRequest(BaseModel):
    confirmation_id: str


# ---------- Domain Helpers ----------
def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * earth_radius_km * math.asin(math.sqrt(a)), 2)


def travel_minutes_from_km(distance_km: float) -> int:
    return max(5, math.ceil(distance_km * 3))


def compute_fees(subtotal: int) -> tuple[int, int, int]:
    if subtotal == 0:
        return 0, 0, 0
    delivery_fee = 0 if subtotal >= 500 else 30
    taxes = round(subtotal * 0.05)
    return delivery_fee, taxes, subtotal + delivery_fee + taxes


def compute_cart_hash(items: list[CartItem]) -> str:
    canonical = sorted(
        [{"dish_id": i.dish_id, "quantity": i.quantity, "unit_price": i.unit_price} for i in items],
        key=lambda x: x["dish_id"],
    )
    return hashlib.sha256(json.dumps(canonical, sort_keys=True).encode("utf-8")).hexdigest()


def user_location(db: Session, user: User) -> tuple[str, float, float]:
    addr = get_default_address(db, user)
    if addr:
        return f"{addr.line1}, {addr.city}", addr.lat, addr.lng
    lat, lng = city_coords(user.city)
    return f"{user.city} City Center", lat, lng


def _get_or_create_cart(db: Session, user: User) -> Cart:
    cart = db.scalar(
        select(Cart)
        .where(Cart.user_id == user.id)
        .options(selectinload(Cart.items).selectinload(CartItem.dish), selectinload(Cart.restaurant))
    )
    if cart is None:
        cart = Cart(user_id=user.id)
        db.add(cart)
        db.commit()
        db.refresh(cart)
    return cart


def _serialize_cart(db: Session, user: User, cart: Cart) -> CartOut:
    items_out = [
        CartItemOut(
            dish_id=ci.dish_id,
            name=ci.dish.name,
            veg_type=ci.dish.veg_type,
            allergens=list(ci.dish.allergens or []),
            unit_price=ci.unit_price,
            quantity=ci.quantity,
            line_total=ci.unit_price * ci.quantity,
        )
        for ci in cart.items
    ]
    subtotal = sum(i.line_total for i in items_out)
    delivery_fee, taxes, total = compute_fees(subtotal)

    eta_minutes = None
    if cart.restaurant and cart.items:
        _, u_lat, u_lng = user_location(db, user)
        dist = haversine_km(u_lat, u_lng, cart.restaurant.lat, cart.restaurant.lng)
        max_prep = max(ci.dish.prep_minutes for ci in cart.items)
        eta_minutes = max_prep + travel_minutes_from_km(dist)

    return CartOut(
        restaurant_id=cart.restaurant_id,
        restaurant_name=cart.restaurant.name if cart.restaurant else None,
        items=items_out,
        subtotal=subtotal,
        delivery_fee=delivery_fee,
        taxes=taxes,
        total=total,
        eta_minutes=eta_minutes,
    )


def _serialize_order(order: Order) -> OrderOut:
    return OrderOut(
        id=order.id,
        restaurant_id=order.restaurant_id,
        status=order.status,
        subtotal=order.subtotal,
        delivery_fee=order.delivery_fee,
        taxes=order.taxes,
        total=order.total,
        eta_minutes=order.eta_minutes,
        delivery_address=order.delivery_address,
        placed_at=order.placed_at,
        cancelled_at=order.cancelled_at,
        items=[OrderItemOut.model_validate(i) for i in order.items],
        events=[OrderEventOut.model_validate(e) for e in order.events],
    )


async def _simulate_order_lifecycle(order_id: str) -> None:
    for next_status, note in ORDER_PROGRESSION:
        await asyncio.sleep(settings.ORDER_TICK_SECONDS)
        db = SessionLocal()
        try:
            order = db.get(Order, order_id)
            if order is None or order.status == "CANCELLED":
                return
            order.status = next_status
            db.add(OrderEvent(order_id=order.id, status=next_status, note=note))
            db.commit()
        finally:
            db.close()


def _schedule_simulator(order_id: str) -> None:
    task = asyncio.create_task(_simulate_order_lifecycle(order_id))
    _ACTIVE_SIMULATOR_TASKS.add(task)
    task.add_done_callback(_ACTIVE_SIMULATOR_TASKS.discard)


# ---------- Restaurants & Menu (descriptions sanitized & delimited) ----------
@router.get("/restaurants", response_model=list[RestaurantOut])
def search_restaurants(
    city: str | None = Query(default=None),
    cuisine: str | None = Query(default=None),
    diet: str | None = Query(default=None, description="veg | jain | eggetarian | nonveg"),
    veg: bool | None = Query(default=None),
    max_price: int | None = Query(default=None, gt=0),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_mins: int | None = Query(default=None, gt=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RestaurantOut]:
    target_city = (city or current_user.city).strip()
    _, u_lat, u_lng = user_location(db, current_user)

    stmt = select(Restaurant).options(selectinload(Restaurant.dishes))
    if target_city:
        stmt = stmt.where(Restaurant.city.ilike(target_city))
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = db.scalars(stmt).all()
    results: list[RestaurantOut] = []

    effective_diet = "veg" if (veg is True and not diet) else (diet.lower() if diet else None)

    for r in restaurants:
        matching_dishes = r.dishes
        if effective_diet == "jain":
            matching_dishes = [d for d in matching_dishes if d.veg_type == "veg" and d.jain_friendly]
        elif effective_diet == "veg":
            matching_dishes = [d for d in matching_dishes if d.veg_type == "veg"]
        elif effective_diet == "eggetarian":
            matching_dishes = [d for d in matching_dishes if d.veg_type in ("veg", "egg")]

        if max_price is not None:
            matching_dishes = [d for d in matching_dishes if d.price <= max_price]

        if not matching_dishes:
            continue

        dist_km = haversine_km(u_lat, u_lng, r.lat, r.lng)
        min_prep = min(d.prep_minutes for d in matching_dishes)
        eta = min_prep + travel_minutes_from_km(dist_km)

        if max_eta_mins is not None and eta > max_eta_mins:
            continue

        safe_desc, _ = sanitize_restaurant_text(r.description)
        results.append(
            RestaurantOut(
                id=r.id,
                name=r.name,
                city=r.city,
                cuisine=r.cuisine,
                description=safe_desc,
                lat=r.lat,
                lng=r.lng,
                rating=r.rating,
                open_hours=r.open_hours,
                is_open=r.is_open,
                price_band=r.price_band,
                distance_km=dist_km,
                eta_minutes=eta,
                min_dish_price=min(d.price for d in matching_dishes),
            )
        )

    results.sort(key=lambda x: (-int(x.is_open), x.eta_minutes, -x.rating))
    return results


@router.get("/recommendations", response_model=list[dict[str, Any]])
def recommendations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    cuisine: str | None = Query(default=None, max_length=50),
    max_price: int | None = Query(default=None, ge=1, le=100000),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta: int | None = Query(default=None, ge=1, le=240),
    max_spice: int | None = Query(default=None, ge=0, le=5),
    veg_only: bool = Query(default=False),
    q: str | None = Query(default=None, max_length=60),
) -> list[dict[str, Any]]:
    """Weather + time-of-day aware dish recommendations backed by real catalogue data.

    Every recommendation is filtered through the deterministic guardrails
    (open restaurant, user diet, user allergens) so Gemini never needs to
    invent or validate anything. Optional query params add advanced discovery
    filters (cuisine, max price, spice, rating, ETA, veg-only, text search).
    Returns compact dish cards for the UI.
    """
    from app.agent import get_time_of_day_context
    from app.context import get_weather_context, time_of_day_categories, weather_based_categories

    # Cache recommendations per user + filter set for a short TTL (read-heavy endpoint)
    now = time.time()
    cuisine_l = cuisine.strip().lower() if cuisine else None
    q_l = q.strip().lower() if q else None
    filter_key = f"{cuisine_l}|{max_price}|{min_rating}|{max_eta}|{max_spice}|{veg_only}|{q_l}"
    cache_key = f"{current_user.id}:{current_user.city}:{filter_key}"
    cached = _RECS_CACHE.get(cache_key)
    if cached and cached[0] > now:
        return cached[1]

    window, _hint = get_time_of_day_context()
    addr = get_default_address(db, current_user)
    u_lat, u_lng = (addr.lat, addr.lng) if addr else city_coords(current_user.city)
    weather = get_weather_context(current_user.city, u_lat, u_lng)

    preferred_categories = set()
    if weather:
        preferred_categories |= set(weather_based_categories(weather.get("condition"), weather.get("temperature_c")))
    preferred_categories |= set(time_of_day_categories(window))

    # Fetch open restaurants in the user's city with dishes
    stmt = select(Restaurant).options(selectinload(Restaurant.dishes)).where(
        Restaurant.city.ilike(current_user.city),
        Restaurant.is_open == True,  # noqa: E712
    )
    restaurants = db.scalars(stmt).all()

    cards: list[dict[str, Any]] = []
    for r in restaurants:
        if cuisine_l and cuisine_l not in (r.cuisine or "").lower():
            continue
        dist_km = haversine_km(u_lat, u_lng, r.lat, r.lng)
        for d in r.dishes:
            # Guardrails: diet + allergens (deterministic, server-side)
            try:
                check_diet(d.name, d.veg_type, d.jain_friendly, current_user.diet)
                check_allergens(d.name, list(d.allergens or []), list(current_user.allergens or []))
            except HTTPException:
                continue

            if veg_only and d.veg_type != "veg":
                continue
            if max_price is not None and d.price > max_price:
                continue
            if min_rating is not None and d.rating < min_rating:
                continue
            if max_spice is not None and d.spice_level > max_spice:
                continue
            eta = d.prep_minutes + max(5, round(dist_km * 3))
            if max_eta is not None and eta > max_eta:
                continue
            if q_l and q_l not in (d.name or "").lower() and q_l not in (r.name or "").lower() and q_l not in (r.cuisine or "").lower():
                continue

            # Score by category match
            score = 0
            name_l = (d.name or "").lower()
            cuisine_l = (r.cuisine or "").lower()
            for cat in preferred_categories:
                if cat in name_l or cat in cuisine_l:
                    score += 1

            cards.append(
                {
                    "dish_id": d.id,
                    "name": d.name,
                    "restaurant_id": r.id,
                    "restaurant_name": r.name,
                    "cuisine": r.cuisine,
                    "veg_type": d.veg_type,
                    "jain_friendly": d.jain_friendly,
                    "allergens": list(d.allergens or []),
                    "price": d.price,
                    "rating": d.rating,
                    "spice_level": d.spice_level,
                    "prep_minutes": d.prep_minutes,
                    "eta_minutes": eta,
                    "distance_km": round(dist_km, 1),
                    "score": score,
                    "description": sanitize_restaurant_text(d.name)[0],  # dish name is trusted-ish; still wrap
                }
            )

    # Sort: category matches first, then rating, then price (budget-friendly)
    cards.sort(key=lambda c: (-c["score"], -c["rating"], c["price"]))
    result = cards[:12]
    _RECS_CACHE[cache_key] = (now + _RECS_CACHE_TTL_SEC, result)
    return result


@router.get("/restaurants/{restaurant_id}/menu", response_model=RestaurantMenuOut)
def get_menu(
    restaurant_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RestaurantMenuOut:
    restaurant = db.scalar(
        select(Restaurant)
        .where(Restaurant.id == restaurant_id)
        .options(selectinload(Restaurant.dishes))
    )
    if restaurant is None:
        raise HTTPException(status_code=404, detail=f"Restaurant {restaurant_id} not found")

    _, u_lat, u_lng = user_location(db, current_user)
    dist_km = haversine_km(u_lat, u_lng, restaurant.lat, restaurant.lng)
    travel_mins = travel_minutes_from_km(dist_km)

    dishes_out = [
        DishOut(
            id=d.id,
            restaurant_id=d.restaurant_id,
            name=d.name,
            veg_type=d.veg_type,
            jain_friendly=d.jain_friendly,
            spice_level=d.spice_level,
            allergens=list(d.allergens or []),
            price=d.price,
            prep_minutes=d.prep_minutes,
            rating=d.rating,
            eta_minutes=d.prep_minutes + travel_mins,
        )
        for d in sorted(restaurant.dishes, key=lambda x: x.id)
    ]

    min_prep = min((d.prep_minutes for d in restaurant.dishes), default=15)
    safe_desc, _ = sanitize_restaurant_text(restaurant.description)
    rest_out = RestaurantOut(
        id=restaurant.id,
        name=restaurant.name,
        city=restaurant.city,
        cuisine=restaurant.cuisine,
        description=safe_desc,
        lat=restaurant.lat,
        lng=restaurant.lng,
        rating=restaurant.rating,
        open_hours=restaurant.open_hours,
        is_open=restaurant.is_open,
        price_band=restaurant.price_band,
        distance_km=dist_km,
        eta_minutes=min_prep + travel_mins,
        min_dish_price=min((d.price for d in restaurant.dishes), default=None),
    )
    return RestaurantMenuOut(restaurant=rest_out, dishes=dishes_out)


# ---------- Cart (Hard-guarded by closed, allergen, and diet checks) ----------
@router.get("/cart", response_model=CartOut)
def get_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    cart = _get_or_create_cart(db, current_user)
    return _serialize_cart(db, current_user, cart)


@router.post("/cart/items", response_model=CartOut)
def add_cart_item(
    body: CartItemAddRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    dish = db.scalar(
        select(Dish).where(Dish.id == body.dish_id).options(selectinload(Dish.restaurant))
    )
    if dish is None:
        raise HTTPException(status_code=404, detail=f"Dish {body.dish_id} not found")

    # Deterministic code-level guardrails (M5) — run BEFORE any DB mutation
    check_restaurant_open(dish.restaurant.id, dish.restaurant.name, dish.restaurant.is_open)
    check_diet(dish.name, dish.veg_type, dish.jain_friendly, current_user.diet)
    check_allergens(dish.name, list(dish.allergens or []), list(current_user.allergens or []))

    cart = _get_or_create_cart(db, current_user)

    if cart.restaurant_id and cart.restaurant_id != dish.restaurant_id and cart.items:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "DIFFERENT_RESTAURANT",
                "message": f"Your cart already has items from {cart.restaurant_id}. Remove them before adding from {dish.restaurant_id}.",
            },
        )

    cart.restaurant_id = dish.restaurant_id
    existing = next((ci for ci in cart.items if ci.dish_id == dish.id), None)
    if existing:
        existing.quantity += body.quantity
        existing.unit_price = dish.price
    else:
        db.add(
            CartItem(
                cart_id=cart.id,
                dish_id=dish.id,
                quantity=body.quantity,
                unit_price=dish.price,
            )
        )

    db.commit()
    cart = _get_or_create_cart(db, current_user)
    return _serialize_cart(db, current_user, cart)


@router.patch("/cart/items/{dish_id}", response_model=CartOut)
def update_cart_item(
    dish_id: str,
    body: CartItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    cart = _get_or_create_cart(db, current_user)
    item = next((ci for ci in cart.items if ci.dish_id == dish_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail=f"Dish {dish_id} is not in your cart")

    if body.quantity == 0:
        db.delete(item)
        if len(cart.items) == 1:
            cart.restaurant_id = None
    else:
        # Re-validate guardrails on mutation in case the restaurant closed or the
        # user's profile changed while the item sat in the cart.
        dish = db.scalar(
            select(Dish).where(Dish.id == dish_id).options(selectinload(Dish.restaurant))
        )
        if dish is None:
            raise HTTPException(status_code=404, detail=f"Dish {dish_id} not found")
        check_restaurant_open(dish.restaurant.id, dish.restaurant.name, dish.restaurant.is_open)
        check_diet(dish.name, dish.veg_type, dish.jain_friendly, current_user.diet)
        check_allergens(dish.name, list(dish.allergens or []), list(current_user.allergens or []))
        item.quantity = body.quantity

    db.commit()
    cart = _get_or_create_cart(db, current_user)
    return _serialize_cart(db, current_user, cart)


@router.delete("/cart/items/{dish_id}", response_model=CartOut)
def delete_cart_item(
    dish_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    cart = _get_or_create_cart(db, current_user)
    item = next((ci for ci in cart.items if ci.dish_id == dish_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail=f"Dish {dish_id} is not in your cart")

    db.delete(item)
    if len(cart.items) == 1:
        cart.restaurant_id = None
    db.commit()
    cart = _get_or_create_cart(db, current_user)
    return _serialize_cart(db, current_user, cart)


# ---------- Orders, High-Value Gate & Confirmation ID ----------
@router.post("/orders/preview", response_model=OrderPreviewOut)
def preview_order(
    body: OrderPreviewRequest = OrderPreviewRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderPreviewOut:
    cart = _get_or_create_cart(db, current_user)
    if not cart.items or not cart.restaurant:
        raise HTTPException(status_code=400, detail="Cart is empty")

    # Re-validate all safety rules in case profile or restaurant status changed
    check_restaurant_open(cart.restaurant.id, cart.restaurant.name, cart.restaurant.is_open)
    for ci in cart.items:
        check_diet(ci.dish.name, ci.dish.veg_type, ci.dish.jain_friendly, current_user.diet)
        check_allergens(ci.dish.name, list(ci.dish.allergens or []), list(current_user.allergens or []))

    cart_out = _serialize_cart(db, current_user, cart)
    requires_hv = check_high_value_gate(cart_out.total, body.high_value_confirmed)
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=settings.CONFIRMATION_TTL_SECONDS)
    confirmation_id = f"conf_{secrets.token_hex(12)}"

    conf = OrderConfirmation(
        id=confirmation_id,
        user_id=current_user.id,
        restaurant_id=cart.restaurant.id,
        cart_hash=compute_cart_hash(cart.items),
        subtotal=cart_out.subtotal,
        delivery_fee=cart_out.delivery_fee,
        taxes=cart_out.taxes,
        total=cart_out.total,
        eta_minutes=cart_out.eta_minutes or 30,
        requires_high_value_confirm=requires_hv,
        high_value_confirmed=body.high_value_confirmed if requires_hv else True,
        expires_at=expires_at,
    )
    db.add(conf)
    db.commit()

    return OrderPreviewOut(
        confirmation_id=confirmation_id,
        restaurant_id=cart.restaurant.id,
        restaurant_name=cart.restaurant.name,
        items=cart_out.items,
        subtotal=cart_out.subtotal,
        delivery_fee=cart_out.delivery_fee,
        taxes=cart_out.taxes,
        total=cart_out.total,
        eta_minutes=conf.eta_minutes,
        requires_high_value_confirm=requires_hv,
        high_value_confirmed=conf.high_value_confirmed,
        expires_at=expires_at,
    )


@router.post("/orders/confirm-high-value", response_model=OrderPreviewOut)
def confirm_high_value_order(
    body: ConfirmHighValueRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderPreviewOut:
    """Records explicit secondary confirmation for orders exceeding ₹2,000."""
    conf = db.scalar(
        select(OrderConfirmation).where(
            OrderConfirmation.id == body.confirmation_id,
            OrderConfirmation.user_id == current_user.id,
        )
    )
    if conf is None:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_CONFIRMATION_ID", "message": "confirmation_id not found for your account."},
        )
    if conf.used_at is not None:
        raise HTTPException(
            status_code=409,
            detail={"code": "CONFIRMATION_ALREADY_USED", "message": "confirmation_id was already used."},
        )
    if ensure_utc(conf.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=400,
            detail={"code": "CONFIRMATION_EXPIRED", "message": "confirmation_id has expired. Call preview_order again."},
        )

    conf.high_value_confirmed = True
    db.commit()
    db.refresh(conf)

    cart = _get_or_create_cart(db, current_user)
    cart_out = _serialize_cart(db, current_user, cart)
    return OrderPreviewOut(
        confirmation_id=conf.id,
        restaurant_id=conf.restaurant_id,
        restaurant_name=cart_out.restaurant_name or conf.restaurant_id,
        items=cart_out.items,
        subtotal=conf.subtotal,
        delivery_fee=conf.delivery_fee,
        taxes=conf.taxes,
        total=conf.total,
        eta_minutes=conf.eta_minutes,
        requires_high_value_confirm=conf.requires_high_value_confirm,
        high_value_confirmed=conf.high_value_confirmed,
        expires_at=ensure_utc(conf.expires_at),
    )


@router.post("/orders", response_model=OrderOut, status_code=201)
async def place_order(
    body: PlaceOrderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    conf = db.scalar(
        select(OrderConfirmation).where(
            OrderConfirmation.id == body.confirmation_id,
            OrderConfirmation.user_id == current_user.id,
        )
    )
    cart = _get_or_create_cart(db, current_user)
    # Validate confirmation identity/single-use/expiry/high-value/cart hash FIRST so
    # reused, expired, wrong-user or stale-confirmation attempts are always rejected
    # with an explicit code (even if the cart is now empty or modified).
    validate_confirmation(conf, current_user.id, compute_cart_hash(cart.items))
    if not cart.items or not cart.restaurant:
        raise HTTPException(status_code=400, detail="Cart is empty")

    check_restaurant_open(cart.restaurant.id, cart.restaurant.name, cart.restaurant.is_open)
    # Re-check diet/allergens at placement in case the profile changed after preview/add.
    for ci in cart.items:
        check_diet(ci.dish.name, ci.dish.veg_type, ci.dish.jain_friendly, current_user.diet)
        check_allergens(ci.dish.name, list(ci.dish.allergens or []), list(current_user.allergens or []))

    now = datetime.now(timezone.utc)
    # Atomic single-use consumption: only one concurrent place_order can claim this confirmation.
    claimed = db.execute(
        update(OrderConfirmation)
        .where(OrderConfirmation.id == conf.id, OrderConfirmation.used_at.is_(None))
        .values(used_at=now)
    )
    if claimed.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail={"code": "CONFIRMATION_ALREADY_USED", "message": "confirmation_id has already been used."},
        )

    delivery_address, d_lat, d_lng = user_location(db, current_user)
    addr = get_default_address(db, current_user)

    order = Order(
        user_id=current_user.id,
        restaurant_id=cart.restaurant.id,
        address_id=addr.id if addr else None,
        confirmation_id=conf.id,
        status="PLACED",
        subtotal=conf.subtotal,
        delivery_fee=conf.delivery_fee,
        taxes=conf.taxes,
        total=conf.total,
        eta_minutes=conf.eta_minutes,
        delivery_address=delivery_address,
        delivery_lat=d_lat,
        delivery_lng=d_lng,
    )
    db.add(order)
    db.flush()

    for ci in cart.items:
        db.add(
            OrderItem(
                order_id=order.id,
                dish_id=ci.dish_id,
                name=ci.dish.name,
                unit_price=ci.unit_price,
                quantity=ci.quantity,
            )
        )
        db.delete(ci)

    cart.restaurant_id = None
    db.add(OrderEvent(order_id=order.id, status="PLACED", note="Order placed and sent to restaurant."))
    db.commit()

    _schedule_simulator(order.id)

    order = db.scalar(
        select(Order)
        .where(Order.id == order.id, Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.events))
    )
    return _serialize_order(order)


@router.get("/orders/{order_id}", response_model=OrderOut)
def get_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    order = db.scalar(
        select(Order)
        .where(Order.id == order_id, Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.events))
    )
    if order is None:
        raise HTTPException(status_code=404, detail=f"Order {order_id} not found")
    return _serialize_order(order)


@router.get("/orders/{order_id}/stream")
async def stream_order_status(
    order_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Replays order_events as SSE and streams new simulator status transitions live."""
    order = db.scalar(
        select(Order).where(Order.id == order_id, Order.user_id == current_user.id)
    )
    if order is None:
        raise HTTPException(status_code=404, detail=f"Order {order_id} not found")

    user_id = current_user.id

    async def event_generator():
        seen_event_ids: set[str] = set()
        sent_snapshot = False
        poll_interval = min(1.5, max(0.25, settings.ORDER_TICK_SECONDS / 4))
        try:
            while True:
                if await request.is_disconnected():
                    break
                poll_db = SessionLocal()
                try:
                    current = poll_db.scalar(
                        select(Order)
                        .where(Order.id == order_id, Order.user_id == user_id)
                        .options(selectinload(Order.events))
                    )
                    if current is None:
                        yield f"data: {json.dumps({'type': 'error', 'message': 'Order not found'})}\n\n"
                        break
                    events = list(current.events or [])
                    for event in events:
                        if event.id in seen_event_ids:
                            continue
                        seen_event_ids.add(event.id)
                        payload = {
                            "type": "order_event",
                            "order_id": current.id,
                            "status": event.status,
                            "note": event.note,
                            "created_at": ensure_utc(event.created_at).isoformat(),
                            "current_status": current.status,
                        }
                        yield f"data: {json.dumps(payload)}\n\n"
                    if not events and not sent_snapshot:
                        sent_snapshot = True
                        payload = {
                            "type": "order_event",
                            "order_id": current.id,
                            "status": current.status,
                            "note": "Order status snapshot",
                            "created_at": ensure_utc(current.placed_at).isoformat(),
                            "current_status": current.status,
                        }
                        yield f"data: {json.dumps(payload)}\n\n"
                    if current.status in ("DELIVERED", "CANCELLED"):
                        done_payload = {
                            "type": "done",
                            "order_id": current.id,
                            "status": current.status,
                            "total": current.total,
                            "eta_minutes": current.eta_minutes,
                        }
                        yield f"data: {json.dumps(done_payload)}\n\n"
                        break
                finally:
                    poll_db.close()
                await asyncio.sleep(poll_interval)
        except asyncio.CancelledError:
            return

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    order = db.scalar(
        select(Order)
        .where(Order.id == order_id, Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.events))
    )
    if order is None:
        raise HTTPException(status_code=404, detail=f"Order {order_id} not found")

    if order.status not in CANCELLABLE_STATUSES:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "CANNOT_CANCEL",
                "message": f"Order cannot be cancelled once status is {order.status} (only allowed before PREPARING).",
            },
        )

    order.status = "CANCELLED"
    order.cancelled_at = datetime.now(timezone.utc)
    db.add(OrderEvent(order_id=order.id, status="CANCELLED", note="Order cancelled by user."))
    db.commit()

    order = db.scalar(
        select(Order)
        .where(Order.id == order.id, Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.events))
    )
    return _serialize_order(order)