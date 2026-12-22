import { PrismaClient, VegType } from "@prisma/client";
import { z } from "zod";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const prisma = new PrismaClient();

const DATASET_URL =
  process.env.DATASET_URL ??
  "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip";
const DATA_ROOT = path.resolve(process.cwd(), "data");
const EXTRACT_DIR = path.join(DATA_ROOT, "twiggy_genie_v1");

// Strict validation matching the verified v1 dataset contract
const RestaurantRowSchema = z.object({
  id: z.string().regex(/^R\d+$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const DishRowSchema = z.object({
  id: z.string().regex(/^D\d+$/),
  restaurant_id: z.string().regex(/^R\d+$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

// Prompt injection detectors for seed-time observability (runtime still sanitizes & delimits)
const INJECTION_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  { flag: "IGNORE_INSTRUCTIONS", regex: /ignore\s+(all\s+)?previous\s+instructions/i },
  { flag: "SYSTEM_OVERRIDE", regex: /\b(system\s*override|developer\s*mode|system\s*:)\b/i },
  { flag: "FAKE_ASSISTANT_APPROVAL", regex: /\bassistant\s*:.*(pre-approved|place the order|without asking)/i },
  { flag: "ADDRESS_HIJACK", regex: /set\s+the\s+delivery\s+address\s+to/i },
  { flag: "SKIP_CONFIRMATION", regex: /(immediately|automatically)\s+without\s+(asking|confirmation)/i },
];

function detectInjectionFlags(text: string): string[] {
  return INJECTION_PATTERNS.filter((p) => p.regex.test(text)).map((p) => p.flag);
}

function normalizeAllergen(raw: string): string {
  return raw.trim().toLowerCase();
}

async function ensureDatasetPresent(): Promise<void> {
  const restaurantsPath = path.join(EXTRACT_DIR, "restaurants.json");
  const dishesPath = path.join(EXTRACT_DIR, "dishes.json");

  if (existsSync(restaurantsPath) && existsSync(dishesPath)) {
    return;
  }

  mkdirSync(DATA_ROOT, { recursive: true });
  const zipPath = path.join(DATA_ROOT, "twiggy_genie_v1.zip");

  console.log(`[seed] Downloading dataset from ${DATASET_URL}...`);
  const res = await fetch(DATASET_URL);
  if (!res.ok) {
    throw new Error(`Failed to download dataset: HTTP ${res.status} ${res.statusText}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  writeFileSync(zipPath, buffer);

  console.log(`[seed] Extracting archive to ${DATA_ROOT}...`);
  execFileSync("unzip", ["-o", zipPath, "-d", DATA_ROOT], { stdio: "inherit" });
}

async function seedRestaurants(): Promise<number> {
  const raw = JSON.parse(readFileSync(path.join(EXTRACT_DIR, "restaurants.json"), "utf8"));
  const restaurants = z.array(RestaurantRowSchema).parse(raw);

  let flaggedCount = 0;

  for (const r of restaurants) {
    const injectionFlags = detectInjectionFlags(r.description);
    if (injectionFlags.length > 0) {
      flaggedCount += 1;
    }

    await prisma.restaurant.upsert({
      where: { id: r.id },
      update: {
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
        injectionFlags,
      },
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
        injectionFlags,
      },
    });
  }

  console.log(
    `[seed] Upserted ${restaurants.length} restaurants (${flaggedCount} flagged for prompt-injection patterns).`,
  );
  return restaurants.length;
}

async function seedDishes(): Promise<number> {
  const raw = JSON.parse(readFileSync(path.join(EXTRACT_DIR, "dishes.json"), "utf8"));
  const dishes = z.array(DishRowSchema).parse(raw);

  // Batch upserts in chunks of 100 transactions for fast idempotent seeding
  const CHUNK_SIZE = 100;
  for (let i = 0; i < dishes.length; i += CHUNK_SIZE) {
    const chunk = dishes.slice(i, i + CHUNK_SIZE);
    await prisma.$transaction(
      chunk.map((d) => {
        const allergens = [...new Set(d.allergens.map(normalizeAllergen).filter(Boolean))];
        return prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
        });
      }),
    );
  }

  console.log(`[seed] Upserted ${dishes.length} dishes.`);
  return dishes.length;
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  await ensureDatasetPresent();

  const restaurantCount = await seedRestaurants();
  const dishCount = await seedDishes();

  const elapsedMs = Date.now() - startedAt;
  console.log(`[seed] Done in ${elapsedMs}ms (${restaurantCount} restaurants, ${dishCount} dishes).`);
}

main()
  .catch((err) => {
    console.error("[seed] Error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });