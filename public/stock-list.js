export function updateStockRows(body, versions, rows, rowHtml) {
  const nextVersions = new Map(rows.map(row => [row.key, row.version]));
  const changed = rows.filter(row => versions.get(row.key) !== row.version);
  if (!versions.size) {
    body.innerHTML = changed.map(rowHtml).join("");
    return nextVersions;
  }

  const replacements = document.createElement("tbody");
  if (changed.length) replacements.innerHTML = changed.map(rowHtml).join("");
  const current = new Map();
  for (const node of Array.from(body.rows)) {
    if (nextVersions.has(node.dataset.stockRow)) current.set(node.dataset.stockRow, node);
    else node.remove();
  }
  let previous = null;
  for (const { key, version } of rows) {
    let node = current.get(key);
    if (versions.get(key) !== version) {
      const replacement = replacements.firstElementChild;
      node?.replaceWith(replacement);
      node = replacement;
    }
    const next = previous ? previous.nextElementSibling : body.firstElementChild;
    if (node !== next) body.insertBefore(node, next);
    previous = node;
  }
  return nextVersions;
}

// The page scrolls vertically. The existing table wrapper only scrolls horizontally.
export function adjustStockTableHeader(wrap, navigation) {
  const head = wrap.querySelector("thead");
  const bounds = wrap.getBoundingClientRect();
  const top = (navigation?.getBoundingClientRect().bottom ?? 0) - bounds.top;
  const offset = Math.max(0, Math.min(top, bounds.height - head.offsetHeight));
  head.style.transform = offset ? `translateY(${offset}px)` : "";
}

export function captureStockScroll(page, navigation) {
  const scroller = document.scrollingElement;
  const { scrollTop, scrollLeft } = scroller;
  const { scrollLeft: tableLeft } = page.querySelector(".stock-table-wrap");
  const table = page.querySelector(".stock-table");
  const rows = table.tBodies[0].rows;
  const navigationBottom = navigation?.getBoundingClientRect().bottom ?? 0;
  const bounds = table.getBoundingClientRect();
  const visibleTop = Math.max(navigationBottom,
    Math.min(bounds.bottom, Math.max(bounds.top, navigationBottom) + table.tHead.offsetHeight));
  // Row bounds follow the display order. Find the first visible row without
  // measuring each row in long inventories.
  let start = 0, end = rows.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (rows[middle].getBoundingClientRect().bottom <= visibleTop) start = middle + 1;
    else end = middle;
  }
  const anchor = rows[start]?.getBoundingClientRect();
  const visible = anchor && anchor.top < window.innerHeight;
  const keys = visible ? Array.from(rows, row => row.dataset.stockRow) : [];

  return nextPage => {
    nextPage.querySelector(".stock-table-wrap").scrollLeft = tableLeft;
    let target = scrollTop;
    if (visible) {
      const remaining = new Map(Array.from(nextPage.querySelector(".stock-table tbody").rows,
        row => [row.dataset.stockRow, row]));
      const nearest = remaining.get(keys[start]) ??
        closestStockRow(remaining, keys, start);
      if (nearest) target = scroller.scrollTop + nearest.getBoundingClientRect().top - anchor.top;
    }
    scroller.scrollTo({ top: target, left: scrollLeft, behavior: "instant" });
  };
}

function closestStockRow(remaining, keys, start) {
  for (let distance = 1; distance < keys.length; distance++) {
    const row = remaining.get(keys[start + distance]) ?? remaining.get(keys[start - distance]);
    if (row) return row;
  }
}
