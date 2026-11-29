const rollingEasing = "cubic-bezier(0.2, 0.75, 0.25, 1)";
const motionQuery = "(prefers-reduced-motion: reduce)";

export function currencyParts(formatter, value) {
  const parts = formatter.formatToParts(value);
  let place = parts.reduce((length, part) => length + (part.type === "integer" ? [...part.value].length : 0), 0);
  let decimalPlace = 0;
  const occurrences = new Map();
  return parts.flatMap(({ type, value: text }) => {
    if (type === "integer") return [...text].map(digit => ({ key: --place, text: digit, digit: true }));
    if (type === "fraction") return [...text].map(digit => ({ key: --decimalPlace, text: digit, digit: true }));
    if (type === "group") return [{ key: `group:${place}`, text, separator: true }];
    const occurrence = occurrences.get(type) || 0;
    occurrences.set(type, occurrence + 1);
    return [{ key: `${type}:${occurrence}`, text, separator: type === "decimal" }];
  });
}

function withDepartures(previous, next) {
  const keys = new Set(next.map(part => part.key));
  const departures = new Map();
  let anchor = null;
  for (let index = previous.length - 1; index >= 0; index--) {
    const part = previous[index];
    if (keys.has(part.key)) anchor = part.key;
    else if (part.digit || part.separator) {
      if (!departures.has(anchor)) departures.set(anchor, []);
      departures.get(anchor).unshift(part);
    }
  }
  if (!departures.size) return next;
  return next.flatMap(part => [...(departures.get(part.key) || []), part]).concat(departures.get(null) || []);
}

const translate = position => `translateY(${position}%)`;
const fullGlyph = text => ({ text, offset: 0, top: 0, bottom: 100 });

function stopDigit(slot) {
  for (const frame of slot.frames) {
    if (!frame.animation) continue;
    frame.animation.onfinish = null;
    frame.animation.cancel();
  }
  slot.frames = [];
  slot.node.textContent = slot.target;
}

function visibleGlyphs(slot) {
  if (!slot.frames.length) return slot.target ? [fullGlyph(slot.target)] : [];
  return slot.frames.flatMap(({ glyphs, from, to, animation }) => {
    const progress = animation?.effect.getComputedTiming().progress ?? 0;
    const offset = from + (to - from) * progress;
    return glyphs.map(glyph => ({
      text: glyph.text,
      offset: glyph.offset + offset,
      top: Math.max(0, glyph.top + offset),
      bottom: Math.min(100, glyph.bottom + offset)
    })).filter(glyph => glyph.bottom - glyph.top >= 0.5);
  });
}

function rollDigit(slot, text, direction, timing, onFinish) {
  if (slot.target === text) return;
  const outgoing = visibleGlyphs(slot);
  slot.target = text;
  stopDigit(slot);
  const frames = [];
  if (outgoing.length) frames.push({ glyphs: outgoing, from: 0, to: -direction * 100 });
  if (text) frames.push({ glyphs: [fullGlyph(text)], from: direction * 100, to: 0 });
  if (!frames.length) return;

  // Snapshot the visible fragments before retargeting. The new glyph and their
  // clipped snapshot move exactly one slot, including when direction reverses.
  const doc = slot.node.ownerDocument;
  slot.node.textContent = "";
  for (const frame of frames) {
    const face = doc.createElement("span");
    face.className = "currency-frame";
    for (const { text, offset, top, bottom } of frame.glyphs) {
      const glyph = doc.createElement("span");
      glyph.className = "currency-glyph";
      glyph.textContent = text;
      if (offset) glyph.style.transform = translate(offset);
      const clipTop = Math.max(0, top - offset);
      const clipBottom = Math.max(0, 100 + offset - bottom);
      if (clipTop || clipBottom) glyph.style.clipPath = `inset(${clipTop}% 0 ${clipBottom}% 0)`;
      face.append(glyph);
    }
    slot.node.append(face);
    frame.animation = face.animate([{ transform: translate(frame.from) }, { transform: translate(frame.to) }], timing);
  }
  slot.frames = frames;
  frames.at(-1).animation.onfinish = () => {
    if (slot.frames !== frames) return;
    stopDigit(slot);
    onFinish();
  };
}

export function mountAnimatedCurrency(element, { formatter, highlightRow, duration = 200 }) {
  const doc = element.ownerDocument;
  const preference = doc.defaultView.matchMedia(motionQuery);
  const announcement = doc.createElement("span");
  announcement.className = "visually-hidden";
  announcement.setAttribute("role", "status");
  announcement.setAttribute("aria-atomic", "true");
  const visual = doc.createElement("span");
  visual.className = "animated-currency";
  visual.setAttribute("aria-hidden", "true");
  element.replaceChildren(announcement, visual);

  const timing = { duration, easing: rollingEasing, fill: "both" };
  const canAnimate = typeof visual.animate === "function";
  const nodes = new Map();
  let latestValue;
  let latestParts = [], visibleParts = latestParts;
  let highlight = null;

  function renderParts(parts) {
    const keys = new Set(parts.map(part => part.key));
    for (const [key, slot] of nodes) {
      if (keys.has(key)) continue;
      stopDigit(slot);
      slot.node.remove();
      nodes.delete(key);
    }
    let cursor = visual.firstChild;
    for (const part of parts) {
      let slot = nodes.get(part.key);
      if (!slot) {
        const node = doc.createElement("span");
        if (part.digit) {
          node.className = "currency-digit";
          node.dataset.place = part.key;
        }
        slot = { node, target: "", frames: [] };
        nodes.set(part.key, slot);
      }
      if (!part.digit && slot.target !== part.text) {
        slot.target = part.text;
        slot.node.textContent = part.text;
      }
      if (slot.node === cursor) cursor = cursor.nextSibling;
      else visual.insertBefore(slot.node, cursor);
    }
    visibleParts = parts;
  }

  function removeDepartures() {
    if (visibleParts === latestParts) return;
    const exiting = visibleParts.some(part => {
      const { target, frames } = nodes.get(part.key);
      return part.digit && !target && frames.length;
    });
    if (!exiting) renderParts(latestParts);
  }

  function settle() {
    renderParts(latestParts);
    for (const part of latestParts) {
      if (!part.digit) continue;
      const slot = nodes.get(part.key);
      slot.target = part.text;
      stopDigit(slot);
    }
  }

  function changeMotionPreference(event) {
    if (event.matches) settle();
  }
  preference.addEventListener("change", changeMotionPreference);

  function stopHighlight() {
    if (!highlight) return;
    highlight.animation.onfinish = null;
    highlight.animation.cancel();
    highlight = null;
  }

  function highlightChange() {
    if (!highlightRow || !canAnimate) return;
    // Extend a fading highlight from its current intensity during rapid entry.
    const progress = highlight?.animation.effect.getComputedTiming().progress ?? 0;
    const opacity = highlight ? highlight.opacity * (1 - progress) : 1;
    stopHighlight();
    const animation = highlightRow.animate([
      { backgroundColor: `rgb(220 234 255 / ${opacity})` },
      { backgroundColor: "rgb(220 234 255 / 0)" }
    ], { duration: 450, easing: "ease-out" });
    highlight = { animation, opacity };
    animation.onfinish = () => { if (highlight?.animation === animation) stopHighlight(); };
  }

  return {
    update(value, { animate = true } = {}) {
      if (Object.is(value, latestValue)) return;
      const direction = Math.sign(value - latestValue);
      latestValue = value;
      latestParts = currencyParts(formatter, value);
      const text = latestParts.map(part => part.text).join("");
      if (announcement.textContent !== text) announcement.textContent = text;
      if (!animate || !direction) {
        stopHighlight();
        settle();
        return;
      }
      if (!canAnimate || preference.matches) settle();
      else {
        renderParts(withDepartures(visibleParts, latestParts));
        const digits = new Map(latestParts.filter(part => part.digit).map(part => [part.key, part.text]));
        for (const part of visibleParts) {
          if (part.digit) rollDigit(nodes.get(part.key), digits.get(part.key) ?? "", direction, timing, removeDepartures);
        }
        removeDepartures();
      }
      highlightChange();
    },
    destroy() {
      stopHighlight();
      settle();
      preference.removeEventListener("change", changeMotionPreference);
    }
  };
}
