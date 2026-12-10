export function committedCartAddition(before, proposal, committed) {
  // Each add plan affects one row. Keep its stable ID through server quotation.
  const previousQuantities = new Map(before.map(line => [line.cartId, Number(line.quantity)]));
  const previousQuantity = id => previousQuantities.get(id) ?? 0;
  const target = proposal.find(line => Number(line.quantity) > previousQuantity(line.cartId));
  if (target && committed.some(line => line.cartId === target.cartId && Number(line.quantity) > previousQuantity(line.cartId))) {
    return target.cartId;
  }
}

export function revealCartLine(body, cartId) {
  if (!body || body.scrollHeight <= body.clientHeight) return;
  const row = body.querySelector('#cart-list [data-cart-row="' + CSS.escape(cartId) + '"]');
  if (!row) return;

  const start = body.getBoundingClientRect().top + body.clientTop;
  const end = start + body.clientHeight;
  // The footer already includes its responsive padding and bottom safe area.
  const footer = body.querySelector(".checkout-footer")?.getBoundingClientRect();
  const bottom = footer && footer.bottom > start ? Math.min(end, footer.top) : end;
  const availableHeight = bottom - start;
  if (availableHeight <= 0) return;

  const bounds = row.getBoundingClientRect();
  if (bounds.top >= start && bounds.bottom <= bottom) return;
  const topPadding = Number.parseFloat(getComputedStyle(body).scrollPaddingTop) || 0;
  let delta;
  if (bounds.height > availableHeight) {
    const heading = row.querySelector(".cart-item-heading")?.getBoundingClientRect() ?? bounds;
    if (heading.top >= start && heading.bottom <= bottom) return;
    const inset = Math.min(topPadding, Math.max(0, availableHeight - heading.height));
    delta = heading.top - start - inset;
  } else {
    const room = availableHeight - bounds.height;
    delta = bounds.top < start
      ? bounds.top - start - Math.min(topPadding, room)
      : bounds.bottom - bottom + Math.min(12, room);
  }

  const top = Math.max(0, Math.min(body.scrollTop + delta, body.scrollHeight - body.clientHeight));
  if (Math.abs(top - body.scrollTop) < .5) return;
  body.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}
