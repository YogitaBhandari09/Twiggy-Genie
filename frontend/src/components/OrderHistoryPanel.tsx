import { useEffect, useState } from "react";
import {
  addCartItem,
  fetchOrderHistory,
  fetchUsual,
  reorderOrder,
} from "../api";
import type {
  CartState,
  FavoriteItem,
  OrderHistoryItem,
  RecommendedDish,
  ToastKind,
} from "../types";

interface Props {
  token: string;
  favorites: FavoriteItem[];
  onToggleFavorite: (kind: "restaurant" | "dish", targetId: string) => void;
  onCartUpdated: (cart: CartState) => void;
  onToast: (message: string, kind?: ToastKind) => void;
  refreshKey: string;
}

function statusClass(status: string): string {
  if (status === "CANCELLED") return "bg-red-100 text-red-700";
  if (status === "DELIVERED") return "bg-emerald-100 text-emerald-800";
  return "bg-orange-50 text-orange-700";
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function OrderHistoryPanel({
  token,
  favorites,
  onToggleFavorite,
  onCartUpdated,
  onToast,
  refreshKey,
}: Props) {
  const [history, setHistory] = useState<OrderHistoryItem[]>([]);
  const [usual, setUsual] = useState<RecommendedDish[]>([]);
  const [loading, setLoading] = useState(true);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([fetchOrderHistory(token), fetchUsual(token)])
      .then(([orders, usualDishes]) => {
        if (cancelled) return;
        setHistory(orders);
        setUsual(usualDishes);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, refreshKey]);

  const handleReorder = async (order: OrderHistoryItem) => {
    if (reorderingId) return;
    setReorderingId(order.id);
    try {
      const result = await reorderOrder(token, order.id);
      onCartUpdated(result.cart);
      if (result.added.length === 0) {
        const reason = result.skipped[0]?.reason || "No items from this order could be added right now.";
        onToast(reason, "error");
      } else if (result.skipped.length > 0) {
        onToast(
          `Added ${result.added.length} item(s). Skipped: ${result.skipped.map((s) => s.name).join(", ")}`,
          "info"
        );
      } else {
        onToast(`Added ${result.added.length} item(s) from ${order.restaurant_name} to your cart`, "success");
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not reorder", "error");
    } finally {
      setReorderingId(null);
    }
  };

  const handleAdd = async (dishId: string, quantity: number, label: string) => {
    if (addingId) return;
    setAddingId(dishId);
    try {
      const cart = await addCartItem(token, dishId, quantity);
      onCartUpdated(cart);
      onToast(`Added ${label} to cart`, "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not add item", "error");
    } finally {
      setAddingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm" aria-busy="true">
        <div className="skeleton h-4 w-1/3" />
        <div className="skeleton h-12 w-full" />
        <div className="skeleton h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Your usual */}
      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm" aria-label="Your usual">
        <h2 className="mb-2 text-sm font-semibold text-stone-900">Your usual</h2>
        {usual.length === 0 ? (
          <p className="text-[11px] text-stone-400">
            Order a few times and your frequent safe dishes will show up here.
          </p>
        ) : (
          <ul className="space-y-2">
            {usual.map((dish) => (
              <li key={dish.dish_id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium text-stone-800">{dish.name}</div>
                  <div className="truncate text-[10px] text-stone-400">
                    {dish.restaurant_name} · ₹{dish.price}
                    {dish.order_count ? ` · ordered ${dish.order_count}x` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={addingId === dish.dish_id}
                  onClick={() => handleAdd(dish.dish_id, dish.last_quantity ?? 1, dish.name)}
                  className="shrink-0 rounded-md bg-orange-500 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {addingId === dish.dish_id ? "Adding..." : "Add"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Past orders */}
      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm" aria-label="Order history">
        <h2 className="mb-2 text-sm font-semibold text-stone-900">Past orders</h2>
        {history.length === 0 ? (
          <p className="text-[11px] text-stone-400">No orders yet. Your order history will appear here.</p>
        ) : (
          <ul className="space-y-3">
            {history.map((order) => {
              const isFav = favorites.some((f) => f.kind === "restaurant" && f.target_id === order.restaurant_id);
              return (
                <li key={order.id} className="rounded-xl border border-stone-100 bg-stone-50/60 p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-stone-900">
                        {order.restaurant_name}
                      </div>
                      <div className="text-[10px] text-stone-400">
                        {formatDate(order.placed_at)} · #{order.id.slice(0, 6)}
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusClass(order.status)}`}>
                      {order.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-stone-600">
                    {order.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-900">₹{order.total}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite("restaurant", order.restaurant_id)}
                        className={`rounded-md border px-2 py-1 text-[10px] font-medium ${
                          isFav
                            ? "border-amber-300 bg-amber-50 text-amber-700"
                            : "border-stone-200 bg-white text-stone-500 hover:bg-stone-100"
                        }`}
                        aria-label={isFav ? `Remove ${order.restaurant_name} from favorites` : `Favorite ${order.restaurant_name}`}
                      >
                        {isFav ? "Favorited" : "Favorite"}
                      </button>
                      <button
                        type="button"
                        disabled={reorderingId !== null}
                        onClick={() => handleReorder(order)}
                        className="rounded-md bg-orange-500 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-orange-600 disabled:opacity-50"
                        aria-label={`Reorder from ${order.restaurant_name}`}
                      >
                        {reorderingId === order.id ? "Reordering..." : "Reorder"}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Favorites */}
      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm" aria-label="Favorites">
        <h2 className="mb-2 text-sm font-semibold text-stone-900">Favorites</h2>
        {favorites.length === 0 ? (
          <p className="text-[11px] text-stone-400">
            Tap + on a recommendation or Favorite on a past order to save it here.
          </p>
        ) : (
          <ul className="space-y-2">
            {favorites.map((fav) => (
              <li key={fav.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-stone-800">{fav.name}</span>
                    <span className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[9px] uppercase text-stone-500">
                      {fav.kind}
                    </span>
                    {fav.is_open === false && (
                      <span className="text-[9px] text-red-500">closed</span>
                    )}
                  </div>
                  {fav.subtitle && <div className="truncate text-[10px] text-stone-400">{fav.subtitle}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {fav.kind === "dish" && (
                    <button
                      type="button"
                      disabled={addingId === fav.target_id}
                      onClick={() => handleAdd(fav.target_id, 1, fav.name)}
                      className="rounded-md bg-orange-500 px-2 py-1 text-[10px] font-medium text-white hover:bg-orange-600 disabled:opacity-50"
                    >
                      {addingId === fav.target_id ? "Adding..." : "Add"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(fav.kind === "restaurant" ? "restaurant" : "dish", fav.target_id)}
                    className="rounded-md border border-stone-200 px-2 py-1 text-[10px] text-stone-500 hover:bg-stone-100 hover:text-red-600"
                    aria-label={`Remove ${fav.name} from favorites`}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
