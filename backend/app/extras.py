"""Phase 7 practical extras: order history, guarded reorder, "your usual" and favorites."""

from collections import Counter
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import city_coords, get_current_user, get_default_address
from app.commerce import _get_or_create_cart, _serialize_cart, haversine_km
from app.database import get_db
from app.guardrails import check_allergens, check_diet
from app.models import CartItem, Dish, Favorite, Order, OrderItem, Restaurant, User
from app.schemas import (
    CartOut,
    FavoriteCreate,
    FavoriteOut,
    OrderHistoryOut,
    OrderItemOut,
    ReorderOut,
    ReorderSkippedItem,
)

router = APIRouter(prefix="/api", tags=["Extras"])


def _order_history_item(order: Order) -> OrderHistoryOut:
    return OrderHistoryOut(
        id=order.id,
        restaurant_id=order.restaurant_id,
        restaurant_name=order.restaurant.name if order.restaurant else order.restaurant_id,
        status=order.status,
        subtotal=order.subtotal,
        delivery_fee=order.delivery_fee,
        taxes=order.taxes,
        total=order.total,
        eta_minutes=order.eta_minutes,
        placed_at=order.placed_at,
        cancelled_at=order.cancelled_at,
        items=[OrderItemOut.model_validate(i) for i in order.items],
    )


def _dish_card(db: Session, user: User, dish: Dish, restaurant: Restaurant) -> dict[str, Any]:
    addr = get_default_address(db, user)
    u_lat, u_lng = (addr.lat, addr.lng) if addr else city_coords(user.city)
    dist_km = haversine_km(u_lat, u_lng, restaurant.lat, restaurant.lng)
    return {
        "dish_id": dish.id,
        "name": dish.name,
        "restaurant_id": restaurant.id,
        "restaurant_name": restaurant.name,
        "cuisine": restaurant.cuisine,
        "veg_type": dish.veg_type,
        "jain_friendly": dish.jain_friendly,
        "allergens": list(dish.allergens or []),
        "price": dish.price,
        "rating": dish.rating,
        "spice_level": dish.spice_level,
        "prep_minutes": dish.prep_minutes,
        "eta_minutes": dish.prep_minutes + max(5, round(dist_km * 3)),
        "distance_km": round(dist_km, 1),
        "score": 0,
        "description": dish.name,
    }


# ---------- Order History ----------
@router.get("/orders", response_model=list[OrderHistoryOut])
def list_orders(
    limit: int = Query(default=30, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[OrderHistoryOut]:
    orders = db.scalars(
        select(Order)
        .where(Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .order_by(Order.placed_at.desc())
        .limit(limit)
    ).all()
    return [_order_history_item(o) for o in orders]


# ---------- Reorder (full guardrail re-validation on add) ----------
@router.post("/orders/{order_id}/reorder", response_model=ReorderOut)
def reorder_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ReorderOut:
    order = db.scalar(
        select(Order)
        .where(Order.id == order_id, Order.user_id == current_user.id)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    restaurant = order.restaurant
    if restaurant is None:
        raise HTTPException(status_code=404, detail="Restaurant for this order no longer exists")
    if not restaurant.is_open:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "RESTAURANT_CLOSED",
                "message": f"{restaurant.name} is currently closed. Try again when it reopens.",
            },
        )

    cart = _get_or_create_cart(db, current_user)
    if cart.items and cart.restaurant_id != restaurant.id:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "DIFFERENT_RESTAURANT",
                "message": "Your cart has items from another restaurant. Clear it before reordering.",
            },
        )

    added: list[str] = []
    skipped: list[ReorderSkippedItem] = []
    cart.restaurant_id = restaurant.id

    for item in order.items:
        dish = db.scalar(
            select(Dish).where(Dish.id == item.dish_id).options(selectinload(Dish.restaurant))
        )
        if dish is None or dish.restaurant_id != restaurant.id:
            skipped.append(ReorderSkippedItem(dish_id=item.dish_id, name=item.name, reason="Dish is no longer on the menu"))
            continue
        if not dish.restaurant.is_open:
            skipped.append(ReorderSkippedItem(dish_id=dish.id, name=dish.name, reason="Restaurant is currently closed"))
            continue
        # Re-run deterministic guardrails against the CURRENT profile.
        try:
            check_diet(dish.name, dish.veg_type, dish.jain_friendly, current_user.diet)
            check_allergens(dish.name, list(dish.allergens or []), list(current_user.allergens or []))
        except HTTPException as exc:
            detail = exc.detail
            reason = detail.get("message") if isinstance(detail, dict) else str(detail)
            skipped.append(ReorderSkippedItem(dish_id=dish.id, name=dish.name, reason=reason or "Not allowed on your current profile"))
            continue

        quantity = max(1, min(int(item.quantity), 20))
        existing = next((ci for ci in cart.items if ci.dish_id == dish.id), None)
        if existing:
            existing.quantity = min(existing.quantity + quantity, 20)
            existing.unit_price = dish.price
        else:
            db.add(
                CartItem(
                    cart_id=cart.id,
                    dish_id=dish.id,
                    quantity=quantity,
                    unit_price=dish.price,
                )
            )
        added.append(dish.name)

    if not added:
        # Nothing could be added (e.g. closed menu or all items unsafe) — keep cart clean.
        if not cart.items:
            cart.restaurant_id = None
        db.commit()
        cart = _get_or_create_cart(db, current_user)
        return ReorderOut(cart=_serialize_cart(db, current_user, cart), added=[], skipped=skipped)

    db.commit()
    cart = _get_or_create_cart(db, current_user)
    return ReorderOut(cart=_serialize_cart(db, current_user, cart), added=added, skipped=skipped)


# ---------- "Your usual": frequent safe dishes from own past orders ----------
@router.get("/orders/usual", response_model=list[dict[str, Any]])
def your_usual(
    limit: int = Query(default=6, ge=1, le=20),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    orders = db.scalars(
        select(Order)
        .where(Order.user_id == current_user.id, Order.status != "CANCELLED")
        .options(selectinload(Order.items))
        .order_by(Order.placed_at.desc())
        .limit(50)
    ).all()
    counts: Counter[str] = Counter()
    last_qty: dict[str, int] = {}
    for order in orders:
        for item in order.items:
            counts[item.dish_id] += max(1, item.quantity)
            last_qty[item.dish_id] = item.quantity

    if not counts:
        return []

    dish_ids = [dish_id for dish_id, _ in counts.most_common(limit * 3)]
    dishes = db.scalars(
        select(Dish)
        .where(Dish.id.in_(dish_ids))
        .options(selectinload(Dish.restaurant))
    ).all()
    by_id = {d.id: d for d in dishes}

    cards: list[dict[str, Any]] = []
    for dish_id, freq in counts.most_common(limit * 3):
        dish = by_id.get(dish_id)
        if dish is None or dish.restaurant is None:
            continue
        if not dish.restaurant.is_open:
            continue
        if dish.restaurant.city.lower() != current_user.city.lower():
            continue
        try:
            check_diet(dish.name, dish.veg_type, dish.jain_friendly, current_user.diet)
            check_allergens(dish.name, list(dish.allergens or []), list(current_user.allergens or []))
        except HTTPException:
            continue
        card = _dish_card(db, current_user, dish, dish.restaurant)
        card["order_count"] = freq
        card["last_quantity"] = last_qty.get(dish_id, 1)
        cards.append(card)
        if len(cards) >= limit:
            break
    return cards


# ---------- Favorites (per-user persisted) ----------
def _serialize_favorite(db: Session, fav: Favorite) -> FavoriteOut:
    name = fav.target_id
    subtitle: str | None = None
    is_open: bool | None = None
    if fav.kind == "restaurant":
        r = db.get(Restaurant, fav.target_id)
        if r:
            name = r.name
            subtitle = f"{r.cuisine} · {r.city}"
            is_open = r.is_open
    elif fav.kind == "dish":
        d = db.get(Dish, fav.target_id)
        if d:
            name = d.name
            rest = db.get(Restaurant, d.restaurant_id)
            subtitle = f"{rest.name if rest else d.restaurant_id} · ₹{d.price}"
            is_open = rest.is_open if rest else None
    return FavoriteOut(
        id=fav.id,
        kind=fav.kind,
        target_id=fav.target_id,
        name=name,
        subtitle=subtitle,
        is_open=is_open,
    )


@router.get("/favorites", response_model=list[FavoriteOut])
def list_favorites(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[FavoriteOut]:
    favs = db.scalars(
        select(Favorite)
        .where(Favorite.user_id == current_user.id)
        .order_by(Favorite.created_at.desc())
    ).all()
    return [_serialize_favorite(db, f) for f in favs]


@router.post("/favorites", response_model=FavoriteOut, status_code=201)
def add_favorite(
    body: FavoriteCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FavoriteOut:
    if body.kind == "restaurant":
        if db.get(Restaurant, body.target_id) is None:
            raise HTTPException(status_code=404, detail="Restaurant not found")
    else:
        if db.get(Dish, body.target_id) is None:
            raise HTTPException(status_code=404, detail="Dish not found")

    existing = db.scalar(
        select(Favorite).where(
            Favorite.user_id == current_user.id,
            Favorite.kind == body.kind,
            Favorite.target_id == body.target_id,
        )
    )
    if existing is None:
        existing = Favorite(user_id=current_user.id, kind=body.kind, target_id=body.target_id)
        db.add(existing)
        db.commit()
        db.refresh(existing)
    return _serialize_favorite(db, existing)


@router.delete("/favorites/{kind}/{target_id}")
def remove_favorite(
    kind: str,
    target_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    fav = db.scalar(
        select(Favorite).where(
            Favorite.user_id == current_user.id,
            Favorite.kind == kind,
            Favorite.target_id == target_id,
        )
    )
    if fav is None:
        return {"ok": True, "deleted": False}
    db.delete(fav)
    db.commit()
    return {"ok": True, "deleted": True}
