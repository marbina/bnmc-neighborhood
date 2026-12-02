// Food & coffee listings are shown only this close to campus (pilot: 0.3 mi from 640 Ellicott).
// Other categories keep the visitor's chosen radius. FOOD_RADIUS_MILES (0.1–3) changes it.
export function foodRadius(env = {}) {
  const miles = Number(env.FOOD_RADIUS_MILES ?? 0.3);
  return Math.round((Number.isFinite(miles) && miles >= 0.1 && miles <= 3 ? miles : 0.3) * 1609.344);
}
