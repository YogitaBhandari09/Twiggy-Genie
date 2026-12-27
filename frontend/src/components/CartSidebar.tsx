import { useEffect, useState } from "react";
import {
  confirmHighValueCartOrder,
  placeCartOrder,
  previewCartOrder,
  type OrderPreview,
} from "../api";
import type { CartState, OrderState } from "../types";

const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

interface Props {
  cart: CartState;
  order: OrderState | null;
  budget?: number;
  busyDishId?: string | null;
  token?: string;
  onQuantityChange?: (dishId: string, quantity: number) => void;
  onRemove?: (dishId: string) => void;
  onOrderPlaced?: (order: OrderState) => void;
}

export function CartSidebar({
  cart,
  order,
  budget,
  busyDishId,
  token,
  onQuantityChange,
  onRemove,
  onOrderPlaced,
}: Props) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState<"preview" | "place" | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Any cart mutation invalidates the single-use confirmation_id.
  const cartSignature = `${cart.restaurant_id ?? ""}|${cart.items
    .map((item) => `${item.dish_id}:${item.quantity}`)
    .join(",")}`;
  useEffect(() => {
    setPreview(null);
    setHighValueChecked(false);
    setCheckoutError(null);
  }, [cartSignature]);

  const resetPreview = () => {
    setPreview(null);
    setHighValueChecked(false);
    setCheckoutError(null);
  };

  const handlePreviewOrder = async () => {
    if (!token || checkoutBusy) return;
    if (cart.items.length === 0) {
      setCheckoutError("Your cart is empty. Add a dish before previewing.");
      return;
    }
    setCheckoutBusy("preview");
    setCheckoutError(null);
    try {
      const result = await previewCartOrder(token);
      setPreview(result);
      setHighValueChecked(false);
    } catch (err) {
      setPreview(null);
      setCheckoutError(err instanceof Error ? err.message : "Could not preview order");
    } finally {
      setCheckoutBusy(null);
    }
  };

  const handlePlaceOrder = async () => {
    if (!token || !preview || checkoutBusy) return;
    if (cart.items.length === 0) {
      setPreview(null);
      setCheckoutError("Your cart is empty. Generate a new preview.");
      return;
    }
    const needsHighValue =
      preview.requires_high_value_confirm && !preview.high_value_confirmed;
    if (needsHighValue && !highValueChecked) {
      setCheckoutError("Please confirm the high-value order checkbox first.");
      return;
    }
    setCheckoutBusy("place");
    setCheckoutError(null);
    try {
      let activePreview = preview;
      if (needsHighValue) {
        activePreview = await confirmHighValueCartOrder(token, preview.confirmation_id);
        setPreview(activePreview);
      }
      const placed = await placeCartOrder(token, activePreview.confirmation_id);
      setPreview(null);
      setHighValueChecked(false);
      onOrderPlaced?.(placed);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not place order";
      if (/expired|changed|invalid|already been used|empty/i.test(message)) {
        setPreview(null);
        setHighValueChecked(false);
      }
      setCheckoutError(message);
    } finally {
      setCheckoutBusy(null);
    }
  };

  const currentStepIdx = order ? ORDER_STEPS.indexOf(order.status) : -1;

  const deliveryFee = cart.delivery_fee ?? 0;
  const taxes = cart.taxes ?? 0;
  const subtotal = cart.subtotal ?? 0;
  const budgetValue = budget && budget > 0 ? budget : 500;
  const remaining = budgetValue - cart.total;
  const usedPct = Math.min(100, Math.round((cart.total / budgetValue) * 100));
  const needsHighValue =
    !!preview && preview.requires_high_value_confirm && !preview.high_value_confirmed;

  return (
    <aside className="flex w-full flex-col gap-4 lg:w-72 lg:shrink-0">
      {/* Live Cart Panel */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm flex flex-col">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Live Cart</h2>
          {cart.eta_minutes ? (
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-700">
              ~{cart.eta_minutes} min
            </span>
          ) : null}
        </div>

        {cart.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <div className="w-10 h-10 rounded-full bg-stone-100 flex items-center justify-center mb-2">
              <span className="text-stone-400 text-xs font-semibold">Cart</span>
            </div>
            <p className="text-xs text-stone-500 font-medium mb-1">Your cart is empty</p>
            <p className="text-[10px] text-stone-400 text-center max-w-[150px]">
              Ask Genie for a dish or tap Add to Cart on a recommendation.
            </p>
            {checkoutError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-700" role="alert">
                {checkoutError}
              </div>
            )}
          </div>
        ) : (
          <>
            {cart.restaurant_name && (
              <p className="mb-2 text-xs font-medium text-stone-600">{cart.restaurant_name}</p>
            )}
            <ul className="space-y-2 border-b border-stone-100 pb-3 flex-1 overflow-y-auto">
              {cart.items.map((item) => {
                const busy = busyDishId === item.dish_id;
                return (
                  <li key={item.dish_id} className="flex items-start justify-between text-xs gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-stone-800 truncate">{item.name}</div>
                      <div className="text-[11px] text-stone-400">
                        ₹{item.unit_price} each
                        {item.allergens.length > 0 ? ` · ${item.allergens.join(", ")}` : ""}
                      </div>
                      <div className="mt-1 inline-flex items-center gap-1 rounded-md border border-stone-200">
                        <button
                          type="button"
                          disabled={busy || !!checkoutBusy || !onQuantityChange}
                          onClick={() => onQuantityChange?.(item.dish_id, item.quantity - 1)}
                          className="px-1.5 py-0.5 text-stone-600 hover:bg-stone-100 disabled:opacity-40"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          -
                        </button>
                        <span className="min-w-[16px] text-center text-[11px] font-medium">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busy || !!checkoutBusy || !onQuantityChange || item.quantity >= 20}
                          onClick={() => onQuantityChange?.(item.dish_id, item.quantity + 1)}
                          className="px-1.5 py-0.5 text-stone-600 hover:bg-stone-100 disabled:opacity-40"
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="font-medium text-stone-800">₹{item.line_total}</span>
                      <button
                        type="button"
                        disabled={busy || !!checkoutBusy || !onRemove}
                        onClick={() => onRemove?.(item.dish_id)}
                        className="rounded px-1 text-[10px] text-stone-400 hover:bg-stone-100 hover:text-red-600 disabled:opacity-40"
                        aria-label={`Remove ${item.name} from cart`}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 space-y-1">
              <div className="flex justify-between text-xs text-stone-600">
                <span>Subtotal</span>
                <span>₹{subtotal}</span>
              </div>
              <div className="flex justify-between text-xs text-stone-600">
                <span>Delivery fee</span>
                <span>{deliveryFee === 0 ? "Free" : `₹${deliveryFee}`}</span>
              </div>
              <div className="flex justify-between text-xs text-stone-600">
                <span>GST / taxes (5%)</span>
                <span>₹{taxes}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-stone-900 border-t border-stone-100 pt-2">
                <span>Total</span>
                <span>₹{cart.total}</span>
              </div>
            </div>
            {/* Remaining budget bar */}
            <div className="mt-3">
              <div className="flex justify-between text-[10px] text-stone-500 mb-1">
                <span>Budget ₹{budgetValue}</span>
                <span className={remaining < 0 ? "font-semibold text-red-600" : ""}>
                  {remaining < 0 ? `₹${Math.abs(remaining)} over` : `₹${remaining} left`}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100" role="progressbar" aria-valuemin={0} aria-valuemax={budgetValue} aria-valuenow={Math.min(cart.total, budgetValue)} aria-label="Budget used">
                <div
                  className={`h-full rounded-full transition-all ${remaining < 0 ? "bg-red-500" : "bg-orange-500"}`}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
            </div>
            {cart.total > 2000 && !preview && (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800" role="alert">
                Orders above ₹2,000 need an explicit secondary confirmation before placing.
              </div>
            )}
            {checkoutError && (
              <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-700" role="alert">
                {checkoutError}
              </div>
            )}

            {!preview && (
              <button
                type="button"
                disabled={!token || !!checkoutBusy}
                onClick={() => void handlePreviewOrder()}
                className="mt-3 w-full rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {checkoutBusy === "preview" ? "Checking order…" : "Preview Order"}
              </button>
            )}

            {preview && (
              <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/50 p-2.5 text-xs">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-stone-900">Order Preview</span>
                  <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-medium text-orange-700">
                    ~{preview.eta_minutes} min
                  </span>
                </div>
                {preview.restaurant_name && (
                  <p className="mb-1.5 truncate text-[11px] font-medium text-stone-600">
                    {preview.restaurant_name}
                  </p>
                )}
                <ul className="space-y-0.5 border-b border-orange-100 pb-1.5 text-[11px] text-stone-700">
                  {preview.items.map((item) => (
                    <li key={item.dish_id} className="flex justify-between gap-2">
                      <span className="truncate">{item.quantity} × {item.name}</span>
                      <span className="shrink-0">₹{item.line_total}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-1.5 space-y-0.5 text-[11px] text-stone-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{preview.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery fee</span>
                    <span>{preview.delivery_fee === 0 ? "Free" : `₹${preview.delivery_fee}`}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>GST / taxes</span>
                    <span>₹{preview.taxes}</span>
                  </div>
                  <div className="flex justify-between border-t border-orange-100 pt-1 text-xs font-semibold text-stone-900">
                    <span>Total</span>
                    <span>₹{preview.total}</span>
                  </div>
                </div>
                {needsHighValue && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800" role="alert">
                    <p className="font-medium">Above ₹2,000 — secondary confirmation required.</p>
                    <label className="mt-1 flex items-start gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={highValueChecked}
                        disabled={!!checkoutBusy}
                        onChange={(e) => setHighValueChecked(e.target.checked)}
                        className="mt-0.5 accent-orange-500"
                      />
                      <span>I confirm this high-value order of ₹{preview.total}.</span>
                    </label>
                  </div>
                )}
                <div className="mt-2.5 flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={!token || !!checkoutBusy || (needsHighValue && !highValueChecked)}
                    onClick={() => void handlePlaceOrder()}
                    className="rounded-lg bg-orange-500 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {checkoutBusy === "place" ? "Placing order…" : "Confirm & Place Order"}
                  </button>
                  <button
                    type="button"
                    disabled={!!checkoutBusy}
                    onClick={resetPreview}
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-600 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Back / Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Live Order Tracker */}
      {order && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">Order Status</h2>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                order.status === "CANCELLED"
                  ? "bg-red-100 text-red-700"
                  : order.status === "DELIVERED"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-stone-100 text-stone-600"
              }`}
            >
              {order.status.replace(/_/g, " ")}
            </span>
          </div>
          <p className="mb-3 font-mono text-[11px] text-stone-400">ID: {order.id}</p>

          {order.status !== "CANCELLED" && (
            <ol className="space-y-1.5">
              {ORDER_STEPS.map((step, idx) => {
                const done = idx <= currentStepIdx;
                return (
                  <li
                    key={step}
                    className={`flex items-center gap-2 text-xs ${done ? "font-medium text-stone-900" : "text-stone-400"}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${done ? "bg-emerald-500" : "bg-stone-200"}`} />
                    {step.replace(/_/g, " ")}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </aside>
  );
}
