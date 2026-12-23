// Every number that shapes an ETA or a delivery fee, in one place. ETA reasoning: DECISIONS.md D13.

// Average door-to-door speed of a delivery rider in an Indian city, applied to the straight-line
// (haversine) distance. 20 km/h is low on purpose: it absorbs traffic, signals and the fact that
// roads are longer than the straight line, so we don't need a separate detour factor.
export const AVG_SPEED_KMPH = 20;

// Rider pickup, parking and walking to the door: time that doesn't depend on distance.
export const HANDOFF_BUFFER_MIN = 5;

// Delivery fee: a flat base plus a little per started kilometre, so near restaurants are cheaper.
// Example: 3.2 km is 4 started km, so 20 + 4 × 5 = ₹40. Integer rupees (D1).
export const DELIVERY_BASE_FEE = 20;
export const DELIVERY_FEE_PER_KM = 5;

// India has one time zone and no daylight saving, so IST is always UTC+5:30.
export const IST_OFFSET_MIN = 5 * 60 + 30;
