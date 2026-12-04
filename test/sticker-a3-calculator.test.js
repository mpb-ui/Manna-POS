import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStickerA3Layout, stickerA3Snapshot, STICKER_A3_MEDIA
} from '../public/sticker-a3-calculator.js';

const fit = (widthCm, lengthCm, allowRotation = true, gapMm) =>
  calculateStickerA3Layout({ widthCm, lengthCm, allowRotation, gapMm });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≈ ${expected}`);

function assertGeometry({ capacity, rows, gapMm, widthCm, lengthCm, allowRotation }) {
  const { widthMm, lengthMm, marginMm, cornerMm } = STICKER_A3_MEDIA;
  let count = 0;
  rows.forEach((row, index) => {
    const opposite = rows.at(-1 - index);
    const bottom = row.yMm + row.heightMm;
    close(row.xMm * 2 + row.usedWidthMm, widthMm);
    close(row.yMm + opposite.yMm + row.heightMm, lengthMm);
    assert.equal(row.columns, opposite.columns);
    assert.equal(row.rotated, opposite.rotated);
    assert.ok(allowRotation || !row.rotated);
    close(row.widthMm, (row.rotated ? lengthCm : widthCm) * 10);
    close(row.heightMm, (row.rotated ? widthCm : lengthCm) * 10);
    assert.ok(row.yMm >= marginMm && bottom <= lengthMm - marginMm + 1e-7);
    if (index) close(row.yMm - rows[index - 1].yMm - rows[index - 1].heightMm, gapMm);
    assert.ok(row.columns > 0);
    for (let col = 0; col < row.columns; col++) {
      const x = row.xMm + col * (row.widthMm + gapMm);
      assert.ok(x >= marginMm && x + row.widthMm <= widthMm - marginMm + 1e-7);
      if (row.yMm < cornerMm && bottom > 0 || row.yMm < lengthMm && bottom > lengthMm - cornerMm) {
        assert.ok(x >= cornerMm - 1e-7 && x + row.widthMm <= widthMm - cornerMm + 1e-7);
      }
      count++;
    }
    close(row.usedWidthMm, row.columns * row.widthMm + (row.columns - 1) * gapMm);
  });
  assert.equal(count, capacity);
}

test('Sticker A3+ memenuhi contoh kapasitas, simetri dan batas dot mark', () => {
  assert.deepEqual(STICKER_A3_MEDIA, {
    widthMm: 325, lengthMm: 485, marginMm: 5, dotDiameterMm: 5, dotOffsetMm: 8.9, dotClearanceMm: 3, cornerMm: 14.4
  });
  const cases = [
    [5, 52, [5, 6, 6, 6, 6, 6, 6, 6, 5], 5.5],
    [7.5, 22, [3, 4, 4, 4, 4, 3], 10],
    [3, 126, Array(14).fill(9), 13]
  ];
  for (const [size, capacity, perRow, inset] of cases) {
    const result = fit(size, size);
    assert.equal(result.gapMm, 3);
    assert.equal(result.capacity, capacity);
    assert.deepEqual(result.rows.map(row => row.columns), perRow);
    assert.equal(result.rows[0].yMm, inset);
    assertGeometry(result);
  }
  assert.deepEqual(calculateStickerA3Layout({ widthCm: 5, lengthCm: 5, shape: 'circle' }), fit(5, 5));
  assert.equal(fit(5, 5, true, 2).capacity, 52);
  assert.equal(fit(5, 5, true, 2).rows[0].yMm, 9.5);
  assert.equal(fit(7.5, 7.5, true, 2).capacity, 22);
  assertGeometry(fit(3, 3, true, 2));
});

// Compare with every mirrored sequence for sizes with few enough rows.
function exhaustiveCapacity(widthCm, lengthCm, allowRotation, gapMm) {
  const orientations = [[widthCm * 100, lengthCm * 100]];
  if (allowRotation && widthCm !== lengthCm) orientations.push([lengthCm * 100, widthCm * 100]);
  const gap = gapMm * 10;
  const maxRows = Math.floor((4750 + gap) / (Math.min(...orientations.map(([, h]) => h)) + gap));
  let maximum = 0;
  for (let count = 1; count <= maxRows; count++) {
    const halfSize = Math.ceil(count / 2);
    for (let combination = 0; combination < orientations.length ** halfSize; combination++) {
      const sequence = Array.from({ length: count }, (_, row) => {
        const position = Math.min(row, count - 1 - row);
        return orientations[(combination >> position) % orientations.length];
      });
      const height = sequence.reduce((sum, [, h]) => sum + h, (count - 1) * gap);
      if (height > 4750) continue;
      let y = (4850 - height) / 2;
      let placed = 0;
      for (const [w, h] of sequence) {
        const inset = y < 144 || y + h > 4850 - 144 ? 144 : 50;
        let columns = 0;
        while ((columns + 1) * w + columns * gap <= 3250 - 2 * inset) columns++;
        if (!columns) { placed = 0; break; }
        placed += columns;
        y += h + gap;
      }
      maximum = Math.max(maximum, placed);
    }
  }
  return maximum;
}

test('Sticker A3+ mencari kapasitas terbaik dari orientasi seragam dan baris campuran', () => {
  const sizes = [[4, 6], [5, 7], [5, 10], [10, 15], [15, 20], [4.5, 6.3], [5.1, 9.7], [7.5, 9.8], [8, 13], [13, 9], [22, 26], [29.7, 10]];
  for (const [width, length] of sizes) {
    for (const rotation of [false, true]) {
      for (const gap of [2, 3]) {
        const result = fit(width, length, rotation, gap);
        assertGeometry(result);
        assert.equal(result.capacity, exhaustiveCapacity(width, length, rotation, gap), `${width} × ${length}, rotation ${rotation}, gap ${gap}`);
        assert.deepEqual(fit(width, length, rotation, gap), result);
      }
    }
  }
  const mixed = fit(5, 7);
  assert.ok(mixed.rows.some(row => row.rotated) && mixed.rows.some(row => !row.rotated));
  assert.ok(mixed.capacity > fit(5, 7, false).capacity);
  assert.ok(fit(10, 15).rows.every(row => !row.rotated));
});

test('Sticker A3+ menerima desimal dan menolak objek yang melewati batas sekecil apa pun', () => {
  assert.deepEqual(fit('7,5', '7.5'), fit(7.5, 7.5));
  for (const bad of [null, '', ' ', '0', '-1', false, '3cm', '3,2.0', Infinity, NaN]) {
    assert.throws(() => fit(bad, 5), /angka lebih dari 0/);
  }
  const marginBoundary = fit('31,5', '45,62', false);
  assert.equal(marginBoundary.rows[0].xMm, 5);
  assert.equal(marginBoundary.rows[0].yMm, 14.4);
  assertGeometry(marginBoundary);
  assert.throws(() => fit('31.500000000001', '45.62', false), /tidak muat/);
  assert.throws(() => fit('31.5', '45.620000000001', false), /tidak muat/);
  const cornerBoundary = fit('29.62', '47.5', false);
  assert.equal(cornerBoundary.rows[0].xMm, 14.4);
  assert.equal(cornerBoundary.rows[0].yMm, 5);
  assertGeometry(cornerBoundary);
  assert.throws(() => fit('29.620000000001', '47.5', false), /tidak muat/);
  assert.throws(() => fit(47.5, 29.62, false), /tidak muat/);
  assert.equal(fit(47.5, 29.62).rows[0].rotated, true);
  assert.throws(() => fit(100, 100), /tidak muat/);

  const tiny = fit('0.000000001', '0.00000002', true, 2);
  assertGeometry(tiny);
  assert.ok(tiny.capacity > 37_000);
  assert.deepEqual(calculateStickerA3Layout(stickerA3Snapshot(tiny)), tiny);
  assert.ok(tiny.rows.length < 240);
});
