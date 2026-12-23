import { describe, expect, test } from "vitest";
import { cartEtaMinutes, etaMinutes, haversineKm, median, restaurantEtaMinutes, travelMinutes } from "./eta.js";

describe("haversineKm", () => {
  test("one degree of latitude is about 111.2 km", () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });

  test("same point is 0 and distance is symmetric", () => {
    const a = { lat: 12.968, lng: 77.587 };
    const b = { lat: 13.042, lng: 77.614 };
    expect(haversineKm(a, a)).toBe(0);
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
  });
});

describe("ETA", () => {
  test("10 km at 20 km/h is 30 minutes of travel", () => {
    expect(travelMinutes(10)).toBe(30);
  });

  test("prep + travel + 5 min handoff, rounded up", () => {
    expect(etaMinutes(10, 10)).toBe(45); // 10 + 30 + 5
    expect(etaMinutes(12, 1)).toBe(20); // 12 + 3 + 5
    expect(etaMinutes(10, 1.01)).toBe(19); // 10 + 3.03 + 5 = 18.03 -> 19
  });

  test("restaurant ETA uses the median prep time", () => {
    expect(restaurantEtaMinutes([10, 30, 12], 0)).toBe(17); // median 12 + 5
    expect(restaurantEtaMinutes([10, 20], 0)).toBe(20); // median 15 + 5
  });

  test("cart ETA uses the slowest item", () => {
    expect(cartEtaMinutes([10, 25, 12], 0)).toBe(30);
  });

  test("median of nothing is 0", () => {
    expect(median([])).toBe(0);
  });
});
