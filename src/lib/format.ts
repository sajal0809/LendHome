export const CATEGORY_LABELS: Record<string, string> = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  cleaning: "Cleaning",
  other: "Other",
};
export const CATEGORIES = Object.keys(CATEGORY_LABELS) as (keyof typeof CATEGORY_LABELS)[];

export const CONDITION_LABELS: Record<string, string> = { new: "Like new", good: "Good", fair: "Fair", worn: "Well used" };

export const CATEGORY_ICONS: Record<string, string> = {
  power_tools: "🔌", hand_tools: "🔨", garden: "🌱", kitchen: "🍳", camping: "⛺", cleaning: "🧽", other: "📦",
};

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
}

export function timeAgo(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const units: [number, string][] = [[60, "minute"], [3600, "hour"], [86400, "day"], [604800, "week"]];
  let [div, unit] = units[0];
  for (const u of units) if (s >= u[0]) [div, unit] = u;
  const n = Math.floor(s / div);
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

/** ConvexError messages are meant for users; anything else gets a generic message. */
export function errorMessage(e: unknown) {
  const data = (e as { data?: unknown })?.data;
  if (typeof data === "string") return data;
  return "Something went wrong. Please try again.";
}
