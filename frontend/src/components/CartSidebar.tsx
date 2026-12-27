import type { CartState, OrderState } from "../types";

const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

interface Props {
  cart: CartState;
  order: OrderState | null;
  budget?: number;
  busyDishId?: string | null;
  onQuantityChange?: (dishId: string, quantity: number) => void;
  onRemove?: (dishId: string) => void;
}

export function CartSidebar({ cart, order, budget, busyDishId, onQuantityChange, onRemove }: Props) {
  const currentStepIdx = order ? ORDER_STEPS.indexOf(order.status) : -1;

  const deliveryFee = cart.delivery_fee ?? 0;
  const taxes = cart.taxes ?? 0;
  const subtotal = cart.subtotal ?? 0;
  const budgetValue = budget && budget > 0 ? budget : 500;
  const remaining = budgetValue - cart.total;
  const usedPct = Math.min(100, Math.round((cart.total / budgetValue) * 100));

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
                          disabled={busy || !onQuantityChange}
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
                          disabled={busy || !onQuantityChange || item.quantity >= 20}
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
                        disabled={busy || !onRemove}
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
            {cart.total > 2000 && (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800" role="alert">
                Orders above ₹2,000 need an explicit secondary confirmation before placing.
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
