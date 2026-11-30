import { A3_TABS } from "./a3-selection.js";

export const A3_FINISHING_SCOPES = [...A3_TABS, ["both", "Keduanya"]];

export function finishingMatchesA3Tab(finishing, a3Kind) {
  const scope = finishing.a3Scope;
  return scope === undefined || scope === "both" || scope === (a3Kind === "sticker" ? "sticker" : "paper");
}

export function canUseProductFinishing(finishing, { category, categoryId, a3Kind, current }) {
  if (!finishing || finishing.active === false || finishing.deletedAt || !finishing.categories?.includes(category)) return false;
  if (categoryId !== "print-a3") return true;
  if (finishing.a3Scope !== undefined) return finishingMatchesA3Tab(finishing, a3Kind);

  // Keep existing assignments and the old defaults for unconfigured finishings.
  if (current?.category !== category || current.a3Kind !== a3Kind || !current.a3Family ||
      current.finishingIds?.includes(finishing.id)) return true;
  if (a3Kind === "sticker") return finishing.id.startsWith("fin-a3-sticker-");
  if (a3Kind === "paper") return !finishing.id.startsWith("fin-a3-sticker-") && finishing.id !== "fin-a3-two-side" &&
    !finishing.id.startsWith("fin-a3-card-") && finishing.id !== "fin-a3-nota-design" &&
    !(finishing.id.startsWith("fin-a3-lam-") && !finishing.id.endsWith(current.a3Side === "1S" ? "-1" : "-2"));
  return true;
}
