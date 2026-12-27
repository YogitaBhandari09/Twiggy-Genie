from datetime import datetime
from typing import Literal
from pydantic import BaseModel, EmailStr, Field

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]


# ---------- Auth & Profile ----------
class AddressIn(BaseModel):
    label: str = "Home"
    line1: str = Field(min_length=2)
    city: str
    lat: float
    lng: float


class AddressOut(AddressIn):
    id: str
    is_default: bool

    model_config = {"from_attributes": True}


class SignupRequest(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=6, max_length=128)
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    default_budget: int = Field(default=500, gt=0)
    address: AddressIn | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    token: str
    token_type: str = "bearer"


class EvalTokenRequest(BaseModel):
    diet: DietType
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, gt=0)


class UserProfileUpdate(BaseModel):
    name: str | None = None
    diet: DietType | None = None
    allergens: list[str] | None = None
    city: str | None = None
    default_budget: int | None = Field(default=None, gt=0)
    address: AddressIn | None = None


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    diet: DietType
    allergens: list[str]
    city: str
    default_budget: int
    is_eval_user: bool
    default_address: AddressOut | None = None


# ---------- Restaurants & Menu ----------
class RestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    description: str
    lat: float
    lng: float
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    distance_km: float
    eta_minutes: int
    min_dish_price: int | None = None


class DishOut(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float
    eta_minutes: int

    model_config = {"from_attributes": True}


class RestaurantMenuOut(BaseModel):
    restaurant: RestaurantOut
    dishes: list[DishOut]


# ---------- Cart ----------
class CartItemAddRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)


class CartItemUpdateRequest(BaseModel):
    quantity: int = Field(ge=0, le=20)  # 0 removes the item


class CartItemOut(BaseModel):
    dish_id: str
    name: str
    veg_type: str
    allergens: list[str]
    unit_price: int
    quantity: int
    line_total: int


class CartOut(BaseModel):
    restaurant_id: str | None
    restaurant_name: str | None
    items: list[CartItemOut]
    subtotal: int
    delivery_fee: int
    taxes: int
    total: int
    eta_minutes: int | None = None


# ---------- Orders ----------
class OrderPreviewRequest(BaseModel):
    high_value_confirmed: bool = False


class OrderPreviewOut(BaseModel):
    confirmation_id: str
    restaurant_id: str
    restaurant_name: str
    items: list[CartItemOut]
    subtotal: int
    delivery_fee: int
    taxes: int
    total: int
    eta_minutes: int
    requires_high_value_confirm: bool
    high_value_confirmed: bool
    expires_at: datetime


class PlaceOrderRequest(BaseModel):
    confirmation_id: str


class OrderEventOut(BaseModel):
    status: str
    note: str
    created_at: datetime

    model_config = {"from_attributes": True}


class OrderItemOut(BaseModel):
    dish_id: str
    name: str
    unit_price: int
    quantity: int

    model_config = {"from_attributes": True}


class OrderOut(BaseModel):
    id: str
    restaurant_id: str
    status: str
    subtotal: int
    delivery_fee: int
    taxes: int
    total: int
    eta_minutes: int
    delivery_address: str
    placed_at: datetime
    cancelled_at: datetime | None
    items: list[OrderItemOut]
    events: list[OrderEventOut]


# ---------- Phase 7 Extras: Order History, Reorder, Favorites ----------
class OrderHistoryOut(BaseModel):
    id: str
    restaurant_id: str
    restaurant_name: str
    status: str
    subtotal: int
    delivery_fee: int
    taxes: int
    total: int
    eta_minutes: int
    placed_at: datetime
    cancelled_at: datetime | None
    items: list[OrderItemOut]


class ReorderSkippedItem(BaseModel):
    dish_id: str
    name: str
    reason: str


class ReorderOut(BaseModel):
    cart: CartOut
    added: list[str]
    skipped: list[ReorderSkippedItem]


class FavoriteCreate(BaseModel):
    kind: Literal["restaurant", "dish"]
    target_id: str = Field(min_length=1, max_length=64)


class FavoriteOut(BaseModel):
    id: str
    kind: str
    target_id: str
    name: str
    subtitle: str | None = None
    is_open: bool | None = None