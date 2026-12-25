// Time-of-day defaults for Genie's suggestions: someone who says "I'm hungry" at 8 am wants
// breakfast, at midnight a late-night bite. India has one time zone, so IST is the user's clock.
// Takes `now` as a parameter, so tests can pin it; only the chat route reads the real clock.

export type Meal = "breakfast" | "lunch" | "evening snacks" | "dinner" | "late night";

const IST_OFFSET_MINUTES = 5 * 60 + 30;

/** Minutes since midnight in IST. */
function istMinutes(now: Date): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MINUTES) % (24 * 60);
}

export function mealAt(now: Date): Meal {
  const m = istMinutes(now);
  if (m >= 5 * 60 && m < 11 * 60) return "breakfast";
  if (m >= 11 * 60 && m < 15 * 60 + 30) return "lunch";
  if (m >= 15 * 60 + 30 && m < 19 * 60) return "evening snacks";
  if (m >= 19 * 60 && m < 23 * 60) return "dinner";
  return "late night";
}

const IDEAS: Record<Meal, string> = {
  breakfast: "dosa, idli, poha, paratha",
  lunch: "thalis, biryani, rice and curry",
  "evening snacks": "chaat, rolls, momos, something sweet",
  dinner: "North Indian curries, biryani, Chinese",
  "late night": "biryani, rolls, desserts (most places close at 23:00; late-night ones stay open)",
};

/** One prompt line: the IST time and what fits it. Only a default: the user's words always win. */
export function mealTimeHint(now: Date): string {
  const m = istMinutes(now);
  const clock = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const meal = mealAt(now);
  return `It is ${clock} IST, ${meal} time. When the user names no dish, lean towards ${meal} food (${IDEAS[meal]}) in suggestions and examples.`;
}
