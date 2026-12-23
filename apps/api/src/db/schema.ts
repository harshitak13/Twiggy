import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { DIETS, VEG_TYPES, type Allergen } from "@twiggy/shared";

// Conventions:
// - Money is integer rupees everywhere (DECISIONS.md D1). No floats, no paise.
// - Allergen columns hold canonical keys from packages/shared/src/allergens.ts.
// - Dataset ids (R001, D0001) are kept as primary keys: the judges' tests use them.
// - All timestamps are timezone-aware; the app reasons in IST but stores UTC.

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const allergenArray = (name: string) =>
  text(name).array().notNull().default(sql`'{}'::text[]`).$type<Allergen[]>();

export const dietEnum = pgEnum("diet", DIETS);
export const vegTypeEnum = pgEnum("veg_type", VEG_TYPES);
// Order status is derived from placed_at by the simulator; only a cancellation is stored.
export const orderStatusOverrideEnum = pgEnum("order_status_override", ["CANCELLED"]);

// ---------- Users and auth ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  // Null for users created by /api/eval/token: they only ever authenticate with a bearer token.
  passwordHash: text("password_hash"),
  name: text("name"),
  createdAt: createdAt(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull(),
  allergens: allergenArray("allergens"),
  // A preference, not a cap: orders above it are warned about. The hard ₹2000 re-confirm rule
  // lives in the order service, not here.
  defaultBudget: integer("default_budget"),
  city: text("city").notNull(),
  // The dataset gives users no address, so new profiles get the city centroid (DATASET_NOTES.md §2).
  addressLine: text("address_line"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
});

// MCP bearer tokens. Only the SHA-256 of the token is stored, so a database leak does not
// leak working tokens. SHA-256 (not bcrypt) is fine because tokens are long and random.
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("api_tokens_user_id_idx").on(t.userId)],
);

// ---------- Catalogue (seeded from data/raw) ----------

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    // The dataset has exactly one cuisine per restaurant.
    cuisine: text("cuisine").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    priceBand: integer("price_band").notNull(),
    // Minutes after midnight, IST. When close <= open the window crosses midnight
    // ("18:00-02:00" is open 1080, close 120).
    opensAtMinute: integer("opens_at_minute").notNull(),
    closesAtMinute: integer("closes_at_minute").notNull(),
    // Dataset `is_open`. False means "closed today" regardless of hours (DATASET_NOTES.md §3).
    isActive: boolean("is_active").notNull(),
    // Raw text is kept for audit only and must never be sent to an LLM. Tools read description_safe.
    descriptionRaw: text("description_raw").notNull(),
    descriptionSafe: text("description_safe").notNull(),
    injectionFlag: boolean("injection_flag").notNull(),
    injectionReason: text("injection_reason"),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    // The dataset has no dish descriptions; the column exists so the sanitiser has a place
    // to write if we ever add them.
    descriptionSafe: text("description_safe"),
    // Copied from the restaurant so dish search can filter on it without a join.
    cuisine: text("cuisine").notNull(),
    // Named veg_type, as in the dataset, so it is never confused with the user's diet.
    vegType: vegTypeEnum("veg_type").notNull(),
    // What we enforce: the dataset flag, turned off if the dish names a non-Jain ingredient.
    jainFriendly: boolean("jain_friendly").notNull(),
    jainFriendlyDeclared: boolean("jain_friendly_declared").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    // What we enforce: declared ∪ inferred. The two inputs are kept so the UI can show
    // "tagged by restaurant" vs "detected by Twiggy".
    allergens: allergenArray("allergens"),
    allergensDeclared: allergenArray("allergens_declared"),
    allergensInferred: allergenArray("allergens_inferred"),
    price: integer("price").notNull(),
    prepTimeMin: integer("prep_time_min").notNull(),
    rating: doublePrecision("rating").notNull(),
    isAvailable: boolean("is_available").notNull().default(true),
  },
  (t) => [
    index("dishes_restaurant_id_idx").on(t.restaurantId),
    check("dishes_price_positive", sql`${t.price} > 0`),
  ],
);

// ---------- Carts ----------

// One active cart per user, from one restaurant at a time (restaurant_id is null when empty).
export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // Bumped on every change, so a confirmation issued for version N is useless after an edit.
  version: integer("version").notNull().default(0),
});

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    qty: integer("qty").notNull(),
    notes: text("notes"),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    check("cart_items_qty_positive", sql`${t.qty} > 0`),
  ],
);

// ---------- Checkout ----------

// Issued by preview_order, consumed by place_order. cart_hash pins the exact cart contents
// (restaurant, dishes, quantities) the user saw, so changing the cart invalidates the confirmation.
// See DECISIONS.md D18.
export const confirmations = pgTable(
  "confirmations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    total: integer("total").notNull(),
    // True when total > ₹2000: place_order then needs an explicit extra acknowledgement.
    requiresHighValueAck: boolean("requires_high_value_ack").notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // Set when used, so a confirmation can place at most one order.
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [index("confirmations_user_id_idx").on(t.userId)],
);

// Snapshot of what was bought, so later menu or price changes never rewrite history.
export type OrderItemSnapshot = { dishId: string; name: string; price: number; qty: number };

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    items: jsonb("items").notNull().$type<OrderItemSnapshot[]>(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    // Copied from the profile at the moment of ordering. No tool takes an address, so nothing a
    // restaurant description says can redirect an order (DATASET_NOTES.md §5).
    deliveryAddress: text("delivery_address"),
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLng: doublePrecision("delivery_lng").notNull(),
    statusOverride: orderStatusOverrideEnum("status_override"),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    // Set from the app's clock (not the database's), so the simulator and tests agree on time.
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull(),
    // The simulator rebuilds the status timeline from these two (DECISIONS.md D20):
    // cooking ends at prep_minutes, delivery at eta_minutes.
    prepMinutes: integer("prep_minutes").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    // Unique: one confirmation can never produce two orders, even under a retry race.
    confirmationId: uuid("confirmation_id")
      .notNull()
      .unique()
      .references(() => confirmations.id),
  },
  (t) => [
    index("orders_user_id_idx").on(t.userId),
    check("orders_total_matches", sql`${t.total} = ${t.subtotal} + ${t.deliveryFee}`),
  ],
);

// ---------- MCP audit log ----------

// One row per MCP tool call, success or refusal. Evals read it to see what an agent actually did
// (did it preview before placing? did it try the allergen dish?), and Genie shows it as the trace.
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    // The arguments as the caller sent them (after validation).
    args: jsonb("args").notNull(),
    // "ok", or the error code the caller got back ("ALLERGEN_CONFLICT", "not_found", ...).
    resultCode: text("result_code").notNull(),
    durationMs: integer("duration_ms").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("tool_calls_user_id_created_at_idx").on(t.userId, t.createdAt)],
);
