import { useState } from "react";

export interface DishCardProps {
  dish: {
    dish_id: string;
    name: string;
    restaurant_name: string;
    cuisine?: string;
    price: number;
    rating: number;
    spice_level?: number;
    veg_type?: string;
    jain_friendly?: boolean;
    allergens?: string[];
    eta_minutes?: number;
  };
  onAdd: (dishId: string) => void | Promise<boolean>;
  adding?: boolean;
  added?: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: (dishId: string) => void;
}

type CuisineKey =
  | "south indian"
  | "north indian"
  | "biryani"
  | "chinese"
  | "desserts"
  | "street food"
  | "seafood"
  | "healthy"
  | "beverage";

const CUISINE_THEME: Record<CuisineKey, { gradient: string; label: string }> = {
  "south indian": { gradient: "from-amber-600 via-orange-500 to-rose-500", label: "South Indian" },
  "north indian": { gradient: "from-orange-600 via-amber-500 to-yellow-500", label: "North Indian" },
  biryani: { gradient: "from-rose-600 via-orange-500 to-amber-500", label: "Biryani" },
  chinese: { gradient: "from-red-600 via-rose-500 to-orange-500", label: "Chinese" },
  desserts: { gradient: "from-pink-500 via-rose-400 to-amber-400", label: "Desserts" },
  "street food": { gradient: "from-orange-700 via-orange-500 to-amber-400", label: "Street Food" },
  seafood: { gradient: "from-sky-600 via-teal-500 to-emerald-500", label: "Seafood" },
  healthy: { gradient: "from-emerald-600 via-lime-500 to-amber-400", label: "Healthy" },
  beverage: { gradient: "from-amber-600 via-orange-400 to-rose-400", label: "Beverage" },
};

function cuisineKey(raw?: string): CuisineKey {
  const key = (raw || "").trim().toLowerCase();
  if (key.includes("south")) return "south indian";
  if (key.includes("biryani") || key.includes("rice")) return "biryani";
  if (key.includes("chinese") || key.includes("asian") || key.includes("noodle")) return "chinese";
  if (key.includes("dessert") || key.includes("sweet") || key.includes("ice")) return "desserts";
  if (key.includes("street") || key.includes("chaat") || key.includes("snack")) return "street food";
  if (key.includes("sea") || key.includes("fish") || key.includes("prawn")) return "seafood";
  if (key.includes("health") || key.includes("salad") || key.includes("bowl")) return "healthy";
  if (key.includes("drink") || key.includes("beverage") || key.includes("chai")) return "beverage";
  if (key.includes("north") || key.includes("indian") || key.includes("thali")) return "north indian";
  return "north indian";
}

function CuisineIcon({ cuisine }: { cuisine: CuisineKey }) {
  const common = {
    className: "h-14 w-14 drop-shadow-sm",
    viewBox: "0 0 48 48",
    fill: "none",
    "aria-hidden": true as const,
  };

  switch (cuisine) {
    case "south indian":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="36" rx="17" ry="5" fill="white" opacity="0.28" />
          <path d="M9 32c5-3 10-11 15-18 5 7 10 15 15 18H9z" fill="white" opacity="0.9" />
          <path d="M14 30c3-2 7-7 10-11 3 4 7 9 10 11" stroke="#ea580c" strokeWidth="1.6" opacity="0.55" />
          <circle cx="24" cy="17" r="2.5" fill="#fed7aa" />
        </svg>
      );
    case "biryani":
      return (
        <svg {...common}>
          <path d="M10 23h28l-3 13H13l-3-13z" fill="white" opacity="0.92" />
          <path d="M8 21h32v3H8z" fill="white" />
          <path d="M15 35h18v3H15z" fill="white" opacity="0.75" />
          <path d="M18 16c-2-3 2-4 0-7M24 15c-2-3 2-4 0-7M30 16c-2-3 2-4 0-7" stroke="white" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
          <path d="M16 27h16" stroke="#ea580c" strokeWidth="1.8" strokeLinecap="round" opacity="0.5" />
        </svg>
      );
    case "chinese":
      return (
        <svg {...common}>
          <path d="M17 8l14 14M31 8L17 22" stroke="white" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M8 25h32c0 9-7 15-16 15S8 34 8 25z" fill="white" opacity="0.92" />
          <path d="M11 29h26" stroke="#e11d48" strokeWidth="1.8" opacity="0.45" />
          <path d="M17 21c2 2 4 3 7 3s5-1 7-3" stroke="white" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
        </svg>
      );
    case "desserts":
      return (
        <svg {...common}>
          <path d="M16 25h16l-3 14H19l-3-14z" fill="white" opacity="0.92" />
          <path d="M14 23c0-5 4-8 10-8s10 3 10 8H14z" fill="white" />
          <circle cx="24" cy="10" r="3.5" fill="white" />
          <path d="M20 30c2 1.5 6 1.5 8 0" stroke="#be185d" strokeWidth="1.6" strokeLinecap="round" opacity="0.5" />
        </svg>
      );
    case "street food":
      return (
        <svg {...common}>
          <path d="M8 27c0 8 7 13 16 13s16-5 16-13H8z" fill="white" opacity="0.9" />
          <path d="M13 27l11-14 11 14H13z" fill="white" />
          <circle cx="20" cy="24" r="1.6" fill="#c2410c" opacity="0.55" />
          <circle cx="28" cy="22" r="1.6" fill="#c2410c" opacity="0.55" />
          <circle cx="24" cy="17" r="1.4" fill="#c2410c" opacity="0.55" />
        </svg>
      );
    case "seafood":
      return (
        <svg {...common}>
          <ellipse cx="24" cy="35" rx="17" ry="5" fill="white" opacity="0.3" />
          <path d="M12 25c5-8 15-10 23-5l5-4-1 8 1 8-5-4c-8 5-18 3-23-3z" fill="white" opacity="0.92" />
          <circle cx="17" cy="24" r="1.6" fill="#0f766e" />
          <path d="M26 22c2 2 2 5 0 7" stroke="#0f766e" strokeWidth="1.5" opacity="0.45" />
        </svg>
      );
    case "healthy":
      return (
        <svg {...common}>
          <path d="M8 25h32c0 8-7 14-16 14S8 33 8 25z" fill="white" opacity="0.92" />
          <path d="M24 24c-7-1-10-7-9-13 7 0 12 4 11 11" fill="white" />
          <path d="M25 24c6-2 9-7 8-12-6 1-10 5-9 11" fill="white" opacity="0.75" />
          <path d="M24 24v-9" stroke="#15803d" strokeWidth="1.5" opacity="0.45" />
        </svg>
      );
    case "beverage":
      return (
        <svg {...common}>
          <path d="M14 16h17l-2 22H16l-2-22z" fill="white" opacity="0.92" />
          <path d="M31 20h4a4 4 0 0 1 0 8h-4" stroke="white" strokeWidth="2.5" />
          <path d="M18 10c-2-2 2-3 0-5M25 10c-2-2 2-3 0-5" stroke="white" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
        </svg>
      );
    case "north indian":
    default:
      return (
        <svg {...common}>
          <circle cx="24" cy="24" r="16" fill="white" opacity="0.9" />
          <circle cx="24" cy="24" r="11" stroke="#ea580c" strokeWidth="1.5" opacity="0.45" />
          <circle cx="19" cy="20" r="3.5" fill="#fb923c" opacity="0.9" />
          <circle cx="29" cy="20" r="3.5" fill="#f59e0b" opacity="0.85" />
          <circle cx="24" cy="29" r="4" fill="#ea580c" opacity="0.8" />
        </svg>
      );
  }
}

export function DishCard({ dish, onAdd, adding, added, isFavorite, onToggleFavorite }: DishCardProps) {
  const [addedLocally, setAddedLocally] = useState(!!added);
  const [busyLocally, setBusyLocally] = useState(false);
  const key = cuisineKey(dish.cuisine);
  const theme = CUISINE_THEME[key];
  const vegTag = dish.veg_type || "veg";

  const badges: Array<{ label: string; className: string }> = [];
  if (dish.jain_friendly) {
    badges.push({ label: "Jain", className: "bg-emerald-100 text-emerald-800" });
  } else if (vegTag === "nonveg") {
    badges.push({ label: "Non-veg", className: "bg-rose-100 text-rose-800" });
  } else if (vegTag === "egg") {
    badges.push({ label: "Egg", className: "bg-amber-100 text-amber-800" });
  } else {
    badges.push({ label: "Veg", className: "bg-emerald-50 text-emerald-700" });
  }
  if (dish.spice_level && dish.spice_level >= 4) {
    badges.push({ label: "Spicy", className: "bg-orange-100 text-orange-800" });
  } else if (dish.spice_level === 3) {
    badges.push({ label: "Medium", className: "bg-amber-50 text-amber-800" });
  }

  const disabled = adding || busyLocally || addedLocally;

  return (
    <article className="dish-card group">
      <div className={`relative flex h-28 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${theme.gradient}`}>
        <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-white/10" />
        <div className="absolute -bottom-8 -left-4 h-20 w-20 rounded-full bg-black/5" />
        <CuisineIcon cuisine={key} />
        <span className="absolute bottom-1.5 left-2 rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-semibold text-stone-700 shadow-sm">
          {theme.label}
        </span>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={() => onToggleFavorite(dish.dish_id)}
            className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-xs leading-none shadow-sm ${
              isFavorite ? "bg-amber-100 text-amber-700" : "bg-white/85 text-stone-500 hover:text-amber-600"
            }`}
            aria-label={isFavorite ? `Remove ${dish.name} from favorites` : `Save ${dish.name} to favorites`}
            title={isFavorite ? "Remove from favorites" : "Save to favorites"}
          >
            {isFavorite ? "★" : "+"}
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 pt-2.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold leading-snug text-stone-900" title={dish.name}>
            {dish.name}
          </h3>
          <span className="shrink-0 text-base font-bold text-orange-700">₹{dish.price}</span>
        </div>
        <p className="truncate text-xs font-medium text-stone-600" title={dish.restaurant_name}>
          {dish.restaurant_name}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
          {dish.rating > 0 && (
            <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
              ★ {Number(dish.rating).toFixed(1)}
            </span>
          )}
          {dish.eta_minutes !== undefined && <span>· ~{dish.eta_minutes} min</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {badges.map((b, i) => (
            <span key={i} className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${b.className}`}>
              {b.label}
            </span>
          ))}
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={async () => {
            setBusyLocally(true);
            try {
              const ok = await onAdd(dish.dish_id);
              if (ok !== false) setAddedLocally(true);
            } finally {
              setBusyLocally(false);
            }
          }}
          className={`mt-auto w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
            disabled ? "bg-stone-100 text-stone-400 cursor-not-allowed" : "bg-orange-500 text-white hover:bg-orange-600"
          }`}
          aria-label={`Add ${dish.name} to cart`}
        >
          {adding || busyLocally ? "Adding..." : addedLocally ? "Added" : "Add to Cart"}
        </button>
      </div>
    </article>
  );
}
