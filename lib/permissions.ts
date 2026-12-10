/** What the owner can switch on for each team member. */
export const PERMISSIONS = [
  { key: "calendar", label: "לוח שנה ואירועים פרטיים", hint: "לוח שנה, פניות לאירועים, תיקי אירועים ומטבח (מתכונים, חומרי גלם, ספקים)" },
  { key: "meals", label: "ארוחות פתוחות", hint: "ארוחות, הרשמות ותשלומים פתוחים" },
  { key: "shop_orders", label: "הזמנות החנות", hint: "צפייה בהזמנות, הכנה, תשלום ותעודות" },
  { key: "shop_admin", label: "ניהול החנות", hint: "מוצרים, קופונים, סגירת איסוף והגדרות החנות" },
  { key: "content", label: "תוכן האתר", hint: "תמונות האתר וצוות באודות" },
] as const;

export type Permission = (typeof PERMISSIONS)[number]["key"];

export function parsePermissions(raw: unknown): Permission[] {
  const valid = new Set<string>(PERMISSIONS.map((p) => p.key));
  return Array.isArray(raw) ? (raw.filter((x) => typeof x === "string" && valid.has(x)) as Permission[]) : [];
}
