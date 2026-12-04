export const STICKER_A3_CALCULATOR = 'sticker-a3-v1';
const dotDiameterMm = 5;
const dotOffsetMm = 8.9;
const dotClearanceMm = 3;
export const STICKER_A3_MEDIA = Object.freeze({
  widthMm: 325,
  lengthMm: 485,
  marginMm: 5,
  dotDiameterMm,
  dotOffsetMm,
  dotClearanceMm,
  cornerMm: dotOffsetMm + dotDiameterMm / 2 + dotClearanceMm
});
const media = STICKER_A3_MEDIA;
export const STICKER_A3_MEDIA_LABEL = `Sticker ${(media.widthMm / 10).toLocaleString('id-ID')} × ${(media.lengthMm / 10).toLocaleString('id-ID')} cm`;

const unitsPerMm = 100_000_000;
const unitsPerCm = 10 * unitsPerMm;
const sheetWidth = media.widthMm * unitsPerMm;
const sheetLength = media.lengthMm * unitsPerMm;
const margin = media.marginMm * unitsPerMm;
const corner = media.cornerMm * unitsPerMm;

function dimensionUnits(value) {
  const parts = /^(\d*)(?:[.,](\d*))?(?:e([+-]?\d+))?$/i.exec(String(value ?? '').trim());
  const [, whole = '', fraction = '', exponent = '0'] = parts || [];
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) throw new Error('Isi panjang dan lebar gambar dengan angka lebih dari 0 cm.');
  // Integer units keep boundary checks exact. Round excess precision outward.
  const places = digits.length + 9 - fraction.length + Number(exponent);
  if (places <= 0) return 1;
  if (places > 11) return sheetLength + 1;
  const units = Number(digits.slice(0, places).padEnd(places, '0'));
  return units + Number(/[1-9]/.test(digits.slice(places)));
}

function rowOrientation(width, height, rotated, gap) {
  const columns = inset => Math.floor((sheetWidth - 2 * inset + gap) / (width + gap));
  return { width, height, rotated, step: height + gap, full: columns(margin), atCorner: columns(corner) };
}

function bestCenteredRows(orientations, gap) {
  if (!orientations.length) return null;
  const [first, second = first] = orientations;
  const canMix = orientations.length > 1;
  let best = null;
  for (const middle of [null, ...orientations]) {
    // One gap is added to the budget so a row can be counted by its height plus gap.
    const budget = sheetLength - 2 * margin + gap - (middle?.step || 0);
    const middleColumns = middle ? (sheetLength - middle.height < 2 * corner ? middle.atCorner : middle.full) : 0;
    if (middle && !middleColumns) continue;
    for (let firstPairs = 0; 2 * firstPairs * first.step <= budget; firstPairs++) {
      const maxSecondPairs = canMix ? Math.floor((budget - 2 * firstPairs * first.step) / (2 * second.step)) : 0;
      for (let secondPairs = 0; secondPairs <= maxSecondPairs; secondPairs++) {
        const rowCount = 2 * (firstPairs + secondPairs) + Number(Boolean(middle));
        const fullCapacity = 2 * (firstPairs * first.full + secondPairs * second.full) + middleColumns;
        if (!rowCount || (best && fullCapacity < best.capacity)) continue;
        const height = 2 * (firstPairs * first.step + secondPairs * second.step) + (middle?.step || 0) - gap;
        const outerRows = [];
        // For fixed pair counts, only the order of rows touching the corners
        // can change capacity. Group the remaining rows to minimize rotations.
        function visit(firstRemaining, secondRemaining, topTwice, capacity) {
          if (best && capacity < best.capacity) return;
          if (topTwice < 2 * corner && (firstRemaining || secondRemaining)) {
            if (firstRemaining && first.atCorner) {
              outerRows.push(first);
              visit(firstRemaining - 1, secondRemaining, topTwice + 2 * first.step, capacity - 2 * (first.full - first.atCorner));
              outerRows.pop();
            }
            if (secondRemaining && second.atCorner) {
              outerRows.push(second);
              visit(firstRemaining, secondRemaining - 1, topTwice + 2 * second.step, capacity - 2 * (second.full - second.atCorner));
              outerRows.pop();
            }
            return;
          }

          const blocks = [];
          if (firstRemaining) blocks.push([first, firstRemaining]);
          if (secondRemaining) blocks.push([second, secondRemaining]);
          const orders = blocks.length === 2 ? [blocks, [...blocks].reverse()] : [blocks];
          for (const order of orders) {
            const sequence = [...outerRows, ...order.map(([row]) => row)];
            if (middle) sequence.push(middle);
            const transitions = sequence.reduce((count, row, index) => count + Number(index > 0 && sequence[index - 1] !== row), 0);
            if (best && capacity === best.capacity &&
                (transitions > best.transitions || (transitions === best.transitions && rowCount >= best.rows.length))) continue;
            const topRows = [...outerRows];
            for (const [row, count] of order) {
              for (let i = 0; i < count; i++) topRows.push(row);
            }
            const rows = [...topRows, ...(middle ? [middle] : []), ...topRows.reverse()];
            best = { capacity, rows, height, transitions };
          }
        }
        visit(firstPairs, secondPairs, sheetLength - height, fullCapacity);
      }
    }
  }
  return best;
}

export function calculateStickerA3Layout(input) {
  const width = dimensionUnits(input.widthCm);
  const length = dimensionUnits(input.lengthCm);
  const gapMm = input.gapMm === 2 ? 2 : 3;
  const gap = gapMm * unitsPerMm;
  const allowRotation = input.allowRotation !== false;
  const orientations = [rowOrientation(width, length, false, gap)];
  if (allowRotation && width !== length) orientations.push(rowOrientation(length, width, true, gap));
  const best = bestCenteredRows(orientations.filter(row => row.full > 0 && row.height <= sheetLength - 2 * margin), gap);
  if (!best) throw new Error('Ukuran gambar tidak muat pada media Sticker A3+.');

  let topTwice = sheetLength - best.height;
  const rows = best.rows.map(row => {
    const intersectsCorner = topTwice < 2 * corner || topTwice + 2 * row.height > 2 * (sheetLength - corner);
    const columns = intersectsCorner ? row.atCorner : row.full;
    const usedWidth = columns * row.width + (columns - 1) * gap;
    const placed = {
      columns, rotated: row.rotated,
      xMm: (sheetWidth - usedWidth) / (2 * unitsPerMm), yMm: topTwice / (2 * unitsPerMm),
      widthMm: row.width / unitsPerMm, heightMm: row.height / unitsPerMm, usedWidthMm: usedWidth / unitsPerMm
    };
    topTwice += 2 * row.step;
    return placed;
  });
  return { capacity: best.capacity, widthCm: width / unitsPerCm, lengthCm: length / unitsPerCm, allowRotation, gapMm, rows };
}

export function stickerA3Snapshot({ capacity, widthCm, lengthCm, allowRotation, gapMm }) {
  const paperWidthCm = media.widthMm / 10;
  const paperLengthCm = media.lengthMm / 10;
  const areaWidthCm = (media.widthMm - 2 * media.marginMm) / 10;
  const areaLengthCm = (media.lengthMm - 2 * media.marginMm) / 10;
  // Keep the display metadata understood by existing order and receipt readers.
  const profile = {
    id: STICKER_A3_CALCULATOR, name: STICKER_A3_MEDIA_LABEL, paperWidthCm, paperLengthCm, areaWidthCm, areaLengthCm,
    cuttingWidthCm: areaWidthCm, cuttingLengthCm: areaLengthCm, gapMm
  };
  return { mode: 'capacity', calculator: STICKER_A3_CALCULATOR, shape: 'rectangle', widthCm, lengthCm, allowRotation,
    gapMm, capacity, areaWidthCm, areaLengthCm, profile };
}
