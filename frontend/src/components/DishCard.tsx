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

const CUISINE_ICONS: Record<string, string> = {
  "north indian": `
    <path d="M12 2L1 21h22L12 2zm0 13.5L4 9.5l1.41-1.41L12 10.59l6.59-6.58L20 9.5l-8 8.5z" fill="#ea580c"/>
    <circle cx="12" cy="13" r="3" fill="#f97316" opacity="0.9"/>
  `,
  "south indian": `
    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z" fill="#ea580c"/>
    <path d="M12 16c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm0-8c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z" fill="#f97316" opacity="0.9"/>
  `,
  chinese: `
    <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-1 16H6v-1.5h12V19zm0-4H6V11h12V15zm0-6H6V5h12v8z" fill="#ea580c"/>
    <circle cx="9" cy="9" r="1" fill="#f97316"/>
    <circle cx="15" cy="9" r="1" fill="#f97316" opacity="0.8"/>
    <circle cx="12" cy="13" r="1" fill="#f97316" opacity="0.6"/>
  `,
  dessert: `
    <path d="M19 4H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-3 12h-6v-1.5h6V18z" fill="#ea580c"/>
    <path d="M12 6c-1.7 0-3 1.3-3 3s1.3 3 3 3 3-1.3 3-3-1.3-3-3-3z" fill="#f97316" opacity="0.9"/>
    <circle cx="10" cy="10" r="0.7" fill="#fb923c" opacity="0.7"/>
    <circle cx="14" cy="10" r="0.7" fill="#fb923c" opacity="0.7"/>
  `,
  beverage: `
    <path d="M17 3H7c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-3 16H10V7h4v12z" fill="#ea580c"/>
    <path d="M9 7c0-.6.4-1 1-1s1 .4 1 1-.4 1-1 1-1-.4-1-1z" fill="#f97316" opacity="0.9"/>
    <path d="M13 7c0-.6.4-1 1-1s1 .4 1 1-.4 1-1 1-1-.4-1-1z" fill="#f97316" opacity="0.7"/>
  `,
};

function CuisineIcon({ cuisine }: { cuisine: string | undefined }) {
  const key = (cuisine || "").toLowerCase();
  const svg = CUISINE_ICONS[key] || CUISINE_ICONS["north indian"];
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function DishCard({ dish, onAdd, adding, added, isFavorite, onToggleFavorite }: DishCardProps) {
  const [addedLocally, setAddedLocally] = useState(!!added);
  const [busyLocally, setBusyLocally] = useState(false);
  const vegTag = dish.veg_type || "veg";
  const tags: Array<{ label: string; color: string }> = [];
  if (dish.jain_friendly) tags.push({ label: "Jain", color: "bg-emerald-100 text-emerald-700" });
  else if (vegTag === "nonveg") tags.push({ label: "Non-veg", color: "bg-amber-100 text-amber-700" });
  else if (vegTag === "egg") tags.push({ label: "Egg", color: "bg-amber-50 text-amber-800" });
  else tags.push({ label: "Veg", color: "bg-emerald-50 text-emerald-700" });
  if (dish.allergens && dish.allergens.length > 0) {
    tags.push({ label: dish.allergens.join(", "), color: "bg-amber-100 text-amber-800" });
  }
  if (dish.spice_level && dish.spice_level >= 4) tags.push({ label: "Spicy", color: "bg-orange-100 text-orange-700" });

  const disabled = adding || busyLocally || addedLocally;

  return (
    <article className="dish-card group">
      <div className="flex flex-col gap-2">
        <div className="dish-card-img relative">
          <CuisineIcon cuisine={dish.cuisine} />
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(dish.dish_id)}
              className={`absolute right-1 top-1 rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                isFavorite ? "bg-amber-100 text-amber-700" : "bg-white/80 text-stone-400 hover:text-amber-600"
              }`}
              aria-label={isFavorite ? `Remove ${dish.name} from favorites` : `Save ${dish.name} to favorites`}
              title={isFavorite ? "Remove from favorites" : "Save to favorites"}
            >
              {isFavorite ? "*" : "+"}
            </button>
          )}
        </div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <h3 className="font-semibold text-stone-900 leading-tight">{dish.name}</h3>
            <p className="text-[10px] text-stone-500 leading-tight">{dish.restaurant_name}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {tags.map((t, i) => (
                <span key={i} className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ${t.color}`}>
                  {t.label}
                </span>
              ))}
            </div>
          </div>
          <div className="text-right">
            <div className="font-bold text-stone-900">₹{dish.price}</div>
            {dish.eta_minutes !== undefined && (
              <div className="text-[10px] text-stone-400">~{dish.eta_minutes} min</div>
            )}
          </div>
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
          className={`w-full mt-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            disabled ? "bg-stone-100 text-stone-400 cursor-not-allowed" : "bg-orange-500 text-white hover:bg-orange-500/90"
          }`}
          aria-label={`Add ${dish.name} to cart`}
        >
          {adding || busyLocally ? "Adding..." : addedLocally ? "Added" : "Add to Cart"}
        </button>
      </div>
    </article>
  );
}
