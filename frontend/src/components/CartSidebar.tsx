import type { CartState, OrderState } from "../types";

const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

interface Props {
  cart: CartState;
  order: OrderState | null;
}

export function CartSidebar({ cart, order }: Props) {
  const currentStepIdx = order ? ORDER_STEPS.indexOf(order.status) : -1;

  return (
    <aside className="flex w-full flex-col gap-4 lg:w-72 lg:shrink-0">
      {/* Live Cart Panel */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Live Cart</h2>
          {cart.eta_minutes ? (
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-700">
              ~{cart.eta_minutes} min
            </span>
          ) : null}
        </div>

        {cart.items.length === 0 ? (
          <p className="text-xs text-stone-500">
            Your cart is empty. Ask Genie to search or add a dish!
          </p>
        ) : (
          <>
            {cart.restaurant_name && (
              <p className="mb-2 text-xs font-medium text-stone-600">{cart.restaurant_name}</p>
            )}
            <ul className="space-y-2 border-b border-stone-100 pb-3">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="flex items-start justify-between text-xs">
                  <div>
                    <div className="font-medium text-stone-800">
                      {item.quantity}× {item.name}
                    </div>
                    <div className="text-[11px] text-stone-400">
                      {item.veg_type}
                      {item.allergens.length > 0 ? ` · ${item.allergens.join(", ")}` : ""}
                    </div>
                  </div>
                  <span className="font-medium text-stone-800">₹{item.line_total}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between text-sm font-semibold text-stone-900">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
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
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {order.status}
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
                    className={`flex items-center gap-2 text-xs ${
                      done ? "font-medium text-stone-900" : "text-stone-400"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        done ? "bg-emerald-500" : "bg-stone-200"
                      }`}
                    />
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