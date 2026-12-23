// Every number that shapes an ETA, in one place. The reasoning is in DECISIONS.md D13.

// Average door-to-door speed of a delivery rider in an Indian city, applied to the straight-line
// (haversine) distance. 20 km/h is low on purpose: it absorbs traffic, signals and the fact that
// roads are longer than the straight line, so we don't need a separate detour factor.
export const AVG_SPEED_KMPH = 20;

// Rider pickup, parking and walking to the door: time that doesn't depend on distance.
export const HANDOFF_BUFFER_MIN = 5;

// India has one time zone and no daylight saving, so IST is always UTC+5:30.
export const IST_OFFSET_MIN = 5 * 60 + 30;
