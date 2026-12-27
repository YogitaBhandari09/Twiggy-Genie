"""Group ordering: secure multi-user shared cart with owner-only placement.

Endpoints:
  POST /api/group/create              -> create a group order (owner + 1st participant)
  POST /api/group/join                -> join an open group (max 10 participants)
  POST /api/group/{group_id}/items    -> add a dish to the group cart (guardrailed per-participant)
  DELETE /api/group/{group_id}/items/{dish_id} -> remove own item from group cart
  POST /api/group/{group_id}/leave    -> leave group (owner leaving cancels)
  GET  /api/group/{group_id}/cart     -> view group cart grouped by participant
  POST /api/group/{group_id}/preview  -> OWNER ONLY: create single-use confirmation
  POST /api/group/{group_id}/place    -> OWNER ONLY: place order from confirmation
"""

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session, selectinload

from app.auth import get_current_user, get_default_address
from app.config import settings
from app.database import get_db
from app.guardrails import (
    check_allergens,
    check_diet,
    check_restaurant_open,
    ensure_utc,
    validate_confirmation,
)
from app.commerce import _schedule_simulator, _serialize_order
from app.models import (
    Dish,
    GroupCartItem,
    GroupOrder,
    GroupParticipant,
    Order,
    OrderConfirmation,
    OrderEvent,
    OrderItem,
    Restaurant,
    User,
)
from app.schemas import OrderOut

router = APIRouter(prefix="/api/group", tags=["Group Ordering"])

MAX_PARTICIPANTS = 10
GROUP_TTL_HOURS = 2


# ---------- Request / Response Schemas ----------

class GroupCreateRequest(BaseModel):
    restaurant_id: str


class GroupCreateResponse(BaseModel):
    group_id: str
    restaurant_id: str
    share_path: str
    expires_at: datetime
    status: str


class GroupJoinRequest(BaseModel):
    group_id: str


class GroupItemAddRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)


class GroupPreviewResponse(BaseModel):
    confirmation_id: str
    restaurant_id: str
    restaurant_name: str
    items: list[dict[str, Any]]
    subtotal: int
    delivery_fee: int
    taxes: int
    total: int
    eta_minutes: int
    requires_high_value_confirm: bool
    high_value_confirmed: bool
    expires_at: datetime


class GroupPreviewRequest(BaseModel):
    high_value_confirmed: bool = False


class GroupPlaceRequest(BaseModel):
    confirmation_id: str


# ---------- Helpers ----------

def _compute_group_cart_hash(items: list[GroupCartItem]) -> str:
    """SHA-256 over sorted (user_id, dish_id, quantity, unit_price) for the whole group."""
    canonical = sorted(
        [
            {"user_id": i.user_id, "dish_id": i.dish_id, "quantity": i.quantity, "unit_price": i.unit_price}
            for i in items
        ],
        key=lambda x: (x["user_id"], x["dish_id"]),
    )
    return hashlib.sha256(json.dumps(canonical, sort_keys=True).encode("utf-8")).hexdigest()


def _compute_fees(subtotal: int) -> tuple[int, int, int]:
    if subtotal == 0:
        return 0, 0, 0
    delivery_fee = 0 if subtotal >= 500 else 30
    taxes = round(subtotal * 0.05)
    return delivery_fee, taxes, subtotal + delivery_fee + taxes


def _get_group_or_none(db: Session, group_id: str) -> GroupOrder | None:
    return db.scalar(
        select(GroupOrder)
        .where(GroupOrder.id == group_id)
        .options(
            selectinload(GroupOrder.restaurant),
            selectinload(GroupOrder.participants).selectinload(GroupParticipant.user),
            selectinload(GroupOrder.cart_items).selectinload(GroupCartItem.dish),
            selectinload(GroupOrder.cart_items).selectinload(GroupCartItem.user),
        )
    )


def _is_expired(group: GroupOrder) -> bool:
    return ensure_utc(group.expires_at) < datetime.now(timezone.utc)


def _serialize_group_cart(db: Session, group: GroupOrder, current_user_id: str) -> dict[str, Any]:
    """Serialize group cart items grouped by participant."""
    participants_by_id: dict[str, dict[str, Any]] = {}
    for p in group.participants:
        participants_by_id[p.user_id] = {
            "user_id": p.user_id,
            "display_name": p.display_name or (p.user.name if p.user else "Participant"),
            "joined_at": p.joined_at,
            "items": [],
            "subtotal": 0,
        }

    items_by_participant: dict[str, list[dict[str, Any]]] = {}
    grand_subtotal = 0

    for ci in group.cart_items:
        user_id = ci.user_id
        entry = {
            "dish_id": ci.dish_id,
            "name": ci.dish.name,
            "veg_type": ci.dish.veg_type,
            "allergens": list(ci.dish.allergens or []),
            "unit_price": ci.unit_price,
            "quantity": ci.quantity,
            "line_total": ci.unit_price * ci.quantity,
            "added_by_user_id": user_id,
        }
        items_by_participant.setdefault(user_id, []).append(entry)
        grand_subtotal += ci.unit_price * ci.quantity

    for user_id, items in items_by_participant.items():
        pinfo = participants_by_id.get(user_id)
        if pinfo:
            pinfo["items"] = items
            pinfo["subtotal"] = sum(i["line_total"] for i in items)

    delivery_fee, taxes, total = _compute_fees(grand_subtotal)

    return {
        "group_id": group.id,
        "restaurant_id": group.restaurant_id,
        "restaurant_name": group.restaurant.name if group.restaurant else None,
        "status": group.status,
        "is_owner": current_user_id == group.owner_id,
        "owner_id": group.owner_id,
        "participants": list(participants_by_id.values()),
        "item_groups": list(items_by_participant.values()),
        "subtotal": grand_subtotal,
        "delivery_fee": delivery_fee,
        "taxes": taxes,
        "total": total,
        "expires_at": ensure_utc(group.expires_at).isoformat(),
    }


# ---------- Endpoints ----------

@router.post("/create", response_model=GroupCreateResponse, status_code=201)
def create_group(
    body: GroupCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupCreateResponse:
    restaurant = db.get(Restaurant, body.restaurant_id)
    if restaurant is None:
        raise HTTPException(status_code=404, detail=f"Restaurant {body.restaurant_id} not found")
    check_restaurant_open(restaurant.id, restaurant.name, restaurant.is_open)

    group_id = f"grp_{secrets.token_hex(8)}"
    expires_at = datetime.now(timezone.utc) + timedelta(hours=GROUP_TTL_HOURS)

    group = GroupOrder(
        id=group_id,
        owner_id=current_user.id,
        restaurant_id=restaurant.id,
        status="OPEN",
        expires_at=expires_at,
    )
    db.add(group)
    db.flush()

    participant = GroupParticipant(
        group_id=group_id,
        user_id=current_user.id,
        display_name=current_user.name,
    )
    db.add(participant)
    db.commit()
    db.refresh(group)

    return GroupCreateResponse(
        group_id=group_id,
        restaurant_id=restaurant.id,
        share_path=f"/?group={group_id}",
        expires_at=expires_at,
        status="OPEN",
    )


@router.post("/join", status_code=200)
def join_group(
    body: GroupJoinRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = _get_group_or_none(db, body.group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    if group.status != "OPEN":
        raise HTTPException(status_code=409, detail="Group is not open for joining")
    if _is_expired(group):
        raise HTTPException(status_code=410, detail="Group has expired")

    # Idempotent: already a participant
    existing = db.scalar(
        select(GroupParticipant).where(
            GroupParticipant.group_id == body.group_id,
            GroupParticipant.user_id == current_user.id,
        )
    )
    if existing:
        return {"status": "already_joined", "group_id": body.group_id}

    all_parts = db.scalars(select(GroupParticipant).where(GroupParticipant.group_id == body.group_id)).all()
    if len(all_parts) >= MAX_PARTICIPANTS:
        raise HTTPException(status_code=403, detail="Group is full (maximum 10 participants)")

    participant = GroupParticipant(
        group_id=body.group_id,
        user_id=current_user.id,
        display_name=current_user.name,
    )
    db.add(participant)
    db.commit()
    return {"status": "joined", "group_id": body.group_id, "share_path": f"/?group={body.group_id}"}


@router.post("/{group_id}/items", status_code=200)
def add_group_item(
    group_id: str,
    body: GroupItemAddRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    if group.status != "OPEN":
        raise HTTPException(status_code=409, detail="Group is not open for adding items")
    if _is_expired(group):
        raise HTTPException(status_code=410, detail="Group has expired")

    # Verify user is a participant
    participant = db.scalar(
        select(GroupParticipant).where(
            GroupParticipant.group_id == group_id,
            GroupParticipant.user_id == current_user.id,
        )
    )
    if participant is None:
        raise HTTPException(status_code=403, detail="You are not a participant in this group")

    dish = db.get(Dish, body.dish_id)
    if dish is None:
        raise HTTPException(status_code=404, detail=f"Dish {body.dish_id} not found")
    if dish.restaurant_id != group.restaurant_id:
        raise HTTPException(status_code=400, detail="Dish does not belong to the group's restaurant")

    # Run guardrails using THIS participant's own profile
    check_restaurant_open(dish.restaurant_id, dish.restaurant.name, dish.restaurant.is_open)
    check_diet(dish.name, dish.veg_type, dish.jain_friendly, current_user.diet)
    check_allergens(dish.name, list(dish.allergens or []), list(current_user.allergens or []))

    existing = db.scalar(
        select(GroupCartItem).where(
            GroupCartItem.group_id == group_id,
            GroupCartItem.user_id == current_user.id,
            GroupCartItem.dish_id == body.dish_id,
        )
    )
    if existing:
        existing.quantity += body.quantity
        existing.unit_price = dish.price
    else:
        db.add(
            GroupCartItem(
                group_id=group_id,
                user_id=current_user.id,
                dish_id=body.dish_id,
                quantity=body.quantity,
                unit_price=dish.price,
            )
        )

    db.commit()
    return {"status": "added", "group_id": group_id, "dish_id": body.dish_id, "quantity": body.quantity}


@router.delete("/{group_id}/items/{dish_id}", status_code=200)
def remove_group_item(
    group_id: str,
    dish_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    if group.status != "OPEN":
        raise HTTPException(status_code=409, detail="Group is not open")

    item = db.scalar(
        select(GroupCartItem).where(
            GroupCartItem.group_id == group_id,
            GroupCartItem.user_id == current_user.id,
            GroupCartItem.dish_id == dish_id,
        )
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Item not found in your group cart")

    db.delete(item)
    db.commit()
    return {"status": "removed", "group_id": group_id, "dish_id": dish_id}


@router.post("/{group_id}/leave", status_code=200)
def leave_group(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")

    participant = db.scalar(
        select(GroupParticipant).where(
            GroupParticipant.group_id == group_id,
            GroupParticipant.user_id == current_user.id,
        )
    )
    if participant is None:
        raise HTTPException(status_code=403, detail="You are not a participant in this group")

    # Remove this user's group cart items
    db.execute(delete(GroupCartItem).where(GroupCartItem.group_id == group_id, GroupCartItem.user_id == current_user.id))

    if current_user.id == group.owner_id:
        # Owner leaving cancels the whole group and clears all participants' items
        db.execute(delete(GroupCartItem).where(GroupCartItem.group_id == group_id))
        group.status = "CANCELLED"
        db.commit()
        return {"status": "cancelled", "group_id": group_id, "reason": "owner left"}
    else:
        db.delete(participant)
        db.commit()
        return {"status": "left", "group_id": group_id}


@router.get("/{group_id}/cart", status_code=200)
def get_group_cart(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    participant = db.scalar(
        select(GroupParticipant).where(
            GroupParticipant.group_id == group_id,
            GroupParticipant.user_id == current_user.id,
        )
    )
    if participant is None:
        raise HTTPException(status_code=403, detail="You are not a participant in this group")

    return _serialize_group_cart(db, group, current_user.id)


@router.post("/{group_id}/preview", response_model=GroupPreviewResponse, status_code=200)
def preview_group_order(
    group_id: str,
    body: GroupPreviewRequest = GroupPreviewRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupPreviewResponse:
    """OWNER ONLY: re-validate all items and create a single-use OrderConfirmation."""
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    if current_user.id != group.owner_id:
        raise HTTPException(status_code=403, detail="Only the group owner can preview the order")
    if group.status != "OPEN":
        raise HTTPException(status_code=409, detail="Group is not open")
    if _is_expired(group):
        raise HTTPException(status_code=410, detail="Group has expired")

    items = db.scalars(
        select(GroupCartItem)
        .where(GroupCartItem.group_id == group_id)
        .options(selectinload(GroupCartItem.dish), selectinload(GroupCartItem.user))
    ).all()

    if not items:
        raise HTTPException(status_code=400, detail="Group cart is empty")

    # Re-validate every item against its owner's profile
    for ci in items:
        user = db.get(User, ci.user_id)
        check_restaurant_open(ci.dish.restaurant_id, ci.dish.restaurant.name, ci.dish.restaurant.is_open)
        check_diet(ci.dish.name, ci.dish.veg_type, ci.dish.jain_friendly, user.diet)
        check_allergens(ci.dish.name, list(ci.dish.allergens or []), list(user.allergens or []))

    restaurant = db.get(Restaurant, group.restaurant_id)

    subtotal = sum(ci.unit_price * ci.quantity for ci in items)
    delivery_fee, taxes, total = _compute_fees(subtotal)
    requires_hv = total > settings.HIGH_VALUE_THRESHOLD_INR

    expires_at = datetime.now(timezone.utc) + timedelta(seconds=settings.CONFIRMATION_TTL_SECONDS)
    confirmation_id = f"conf_{secrets.token_hex(12)}"
    cart_hash = _compute_group_cart_hash(items)

    conf = OrderConfirmation(
        id=confirmation_id,
        user_id=group.owner_id,
        restaurant_id=group.restaurant_id,
        cart_hash=cart_hash,
        subtotal=subtotal,
        delivery_fee=delivery_fee,
        taxes=taxes,
        total=total,
        eta_minutes=45,
        requires_high_value_confirm=requires_hv,
        high_value_confirmed=(not requires_hv) or body.high_value_confirmed,
        expires_at=expires_at,
    )
    db.add(conf)
    db.commit()

    items_out = [
        {
            "dish_id": ci.dish_id,
            "name": ci.dish.name,
            "user_id": ci.user_id,
            "quantity": ci.quantity,
            "unit_price": ci.unit_price,
            "line_total": ci.unit_price * ci.quantity,
        }
        for ci in items
    ]

    return GroupPreviewResponse(
        confirmation_id=confirmation_id,
        restaurant_id=group.restaurant_id,
        restaurant_name=restaurant.name if restaurant else group.restaurant_id,
        items=items_out,
        subtotal=subtotal,
        delivery_fee=delivery_fee,
        taxes=taxes,
        total=total,
        eta_minutes=conf.eta_minutes,
        requires_high_value_confirm=requires_hv,
        high_value_confirmed=conf.high_value_confirmed,
        expires_at=expires_at,
    )


@router.post("/{group_id}/place", response_model=OrderOut, status_code=201)
async def place_group_order(
    group_id: str,
    body: GroupPlaceRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    """OWNER ONLY: validate confirmation, create Order + OrderItems, mark group PLACED."""
    group = _get_group_or_none(db, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Group not found")
    if current_user.id != group.owner_id:
        raise HTTPException(status_code=403, detail="Only the group owner can place the order")
    if group.status != "OPEN":
        raise HTTPException(status_code=409, detail="Group is not open")
    if _is_expired(group):
        group.status = "EXPIRED"
        db.commit()
        raise HTTPException(status_code=410, detail="Group has expired")

    conf = db.scalar(
        select(OrderConfirmation).where(
            OrderConfirmation.id == body.confirmation_id,
            OrderConfirmation.user_id == group.owner_id,
        )
    )
    all_items = db.scalars(
        select(GroupCartItem)
        .where(GroupCartItem.group_id == group_id)
        .options(selectinload(GroupCartItem.dish), selectinload(GroupCartItem.user))
    ).all()
    cart_hash = _compute_group_cart_hash(list(all_items))
    validate_confirmation(conf, group.owner_id, cart_hash)

    # Re-validate closed restaurant and every participant's diet/allergens at placement.
    restaurant = db.get(Restaurant, group.restaurant_id)
    if restaurant is None or not restaurant.is_open:
        check_restaurant_open(group.restaurant_id, restaurant.name if restaurant else group.restaurant_id, False)
    for ci in all_items:
        item_user = ci.user
        if item_user is None:
            item_user = db.get(User, ci.user_id)
        check_restaurant_open(ci.dish.restaurant_id, ci.dish.restaurant.name, ci.dish.restaurant.is_open)
        check_diet(ci.dish.name, ci.dish.veg_type, ci.dish.jain_friendly, item_user.diet)
        check_allergens(ci.dish.name, list(ci.dish.allergens or []), list(item_user.allergens or []))

    now = datetime.now(timezone.utc)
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

    addr = get_default_address(db, current_user)

    order = Order(
        user_id=group.owner_id,
        restaurant_id=group.restaurant_id,
        address_id=addr.id if addr else None,
        confirmation_id=conf.id,
        status="PLACED",
        subtotal=conf.subtotal,
        delivery_fee=conf.delivery_fee,
        taxes=conf.taxes,
        total=conf.total,
        eta_minutes=conf.eta_minutes,
        delivery_address=addr.line1 if addr else f"{current_user.city} City Center",
        delivery_lat=addr.lat if addr else 0.0,
        delivery_lng=addr.lng if addr else 0.0,
    )
    db.add(order)
    db.flush()

    items = db.scalars(
        select(GroupCartItem).where(GroupCartItem.group_id == group_id).options(selectinload(GroupCartItem.dish))
    ).all()

    for ci in items:
        db.add(
            OrderItem(
                order_id=order.id,
                dish_id=ci.dish_id,
                name=ci.dish.name,
                unit_price=ci.unit_price,
                quantity=ci.quantity,
            )
        )

    # Clear group cart items and mark group placed
    db.execute(delete(GroupCartItem).where(GroupCartItem.group_id == group_id))
    group.status = "PLACED"
    db.add(OrderEvent(order_id=order.id, status="PLACED", note="Group order placed and sent to restaurant."))
    db.commit()

    # Start lifecycle simulator
    _schedule_simulator(order.id)

    order = db.scalar(
        select(Order)
        .where(Order.id == order.id, Order.user_id == group.owner_id)
        .options(selectinload(Order.items), selectinload(Order.events))
    )
    return _serialize_order(order)
