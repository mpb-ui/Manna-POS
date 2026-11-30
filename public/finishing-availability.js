export const activeFinishing = finishing => Boolean(finishing && finishing.active !== false && !finishing.deletedAt);

export function canUseProductFinishing(finishing, { category, categoryId, current }) {
  if (!activeFinishing(finishing) || !finishing.categories?.includes(category)) return false;
  // Curated paper SKUs already encode print sides and the applicable lamination.
  if (categoryId !== "print-a3" || current?.category !== category || current.a3Kind !== "paper" || !current.a3Family ||
      current.finishingIds?.includes(finishing.id)) return true;
  return finishing.id !== "fin-a3-two-side" &&
    !finishing.id.startsWith("fin-a3-card-") && finishing.id !== "fin-a3-nota-design" &&
    !(finishing.id.startsWith("fin-a3-lam-") && !finishing.id.endsWith(current.a3Side === "1S" ? "-1" : "-2"));
}
