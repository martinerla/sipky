import { project, rings } from './detection.js?v=3';

const directions = Array.from({ length: 144 }, (_, i) => {
  const angle = 2 * Math.PI * i / 144;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});
const triple = (rings[2] + rings[3]) / (2 * rings[5]);
const double = (rings[4] + rings[5]) / (2 * rings[5]);
const bull = rings[1] / rings[5];
const redStep = Math.PI / 5;

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function leastSquares(rows, columns) {
  const matrix = Array.from({ length: columns }, () => Array(columns + 1).fill(0));
  for (const row of rows) {
    for (let i = 0; i < columns; i++) {
      for (let j = 0; j <= columns; j++) matrix[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < columns; i++) {
    let pivot = i;
    for (let j = i + 1; j < columns; j++) {
      if (Math.abs(matrix[j][i]) > Math.abs(matrix[pivot][i])) pivot = j;
    }
    if (Math.abs(matrix[pivot][i]) < 1e-10) return null;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    const divisor = matrix[i][i];
    for (let j = i; j <= columns; j++) matrix[i][j] /= divisor;
    for (let j = 0; j < columns; j++) {
      if (j === i) continue;
      const factor = matrix[j][i];
      for (let k = i; k <= columns; k++) matrix[j][k] -= factor * matrix[i][k];
    }
  }
  return matrix.map(row => row[columns]);
}

export function invert([a, b, c, d, e, f, g, h]) {
  const scale = a * e - b * d;
  if (Math.abs(scale) < 1e-10) return null;
  return [e - f * h, c * h - b, b * f - c * e, f * g - d,
    a - c * g, c * d - a * f, d * h - e * g, b * g - a * h].map(n => n / scale);
}

function colorMask({ width, height, data }) {
  const mask = new Uint8Array(width * height);
  for (let pixel = 0, i = 0; pixel < mask.length; pixel++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r >= 54 && r - g >= Math.max(19, r * .19, (r - b) * .59) && r - b >= 15) mask[pixel] = 1;
    else if (g >= 40 && g - r >= Math.max(14, g * .15) && g - b >= Math.max(9, g * .085)) mask[pixel] = 2;
  }
  return mask;
}

function bullCandidates(mask, width, height) {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const bullMax = width * height * .013;
  const candidates = [];
  for (let pixel = 0; pixel < mask.length; pixel++) {
    if (mask[pixel] !== 1 || seen[pixel]) continue;
    queue[0] = pixel;
    seen[pixel] = 1;
    let count = 1;
    let sx = 0, sy = 0, left = width, right = 0, top = height, bottom = 0;
    for (let i = 0; i < count; i++) {
      const p = queue[i], x = p % width, y = Math.floor(p / width);
      sx += x; sy += y;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      const visit = q => {
        if (mask[q] === 1 && !seen[q]) {
          seen[q] = 1;
          queue[count++] = q;
        }
      };
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (y > 0) visit(p - width);
      if (y < height - 1) visit(p + width);
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (count < 11 || count > bullMax || count < .4 * w * h || Math.min(w, h) < .48 * Math.max(w, h)) continue;
    const candidate = { x: sx / count, y: sy / count, radius: Math.sqrt(count / Math.PI) };
    if (candidate.radius < 2) continue;
    const green = directions.filter((_, i) => i % 6 === 0)
      .filter(dir => greenEdge(mask, width, height, candidate, dir)).length;
    if (green >= 17) candidates.push({ ...candidate, green });
  }
  return candidates.sort((a, b) => b.green - a.green).slice(0, 5);
}

function greenEdge(mask, width, height, center, dir) {
  let first = 0, last = 0;
  for (let t = 1; t <= 3.65 * center.radius + 2; t++) {
    const x = Math.round(center.x + t * dir.x), y = Math.round(center.y + t * dir.y);
    if (x < 0 || x >= width || y < 0 || y >= height) break;
    if (mask[y * width + x] === 2) {
      first ||= t;
      last = t;
    } else if (last && t - last >= 2) break;
  }
  return first >= .52 * center.radius && first < 1.9 * center.radius + 1
    && last - first >= Math.max(1, .32 * center.radius) && last < 3.65 * center.radius + 1 ? last + .5 : 0;
}

function ringPair(mask, width, height, center, dir) {
  const inner = greenEdge(mask, width, height, center, dir);
  if (!inner) return null;
  const runs = [];
  let color = 0, start = 0, last = 0;
  const end = Math.min(Math.hypot(width, height), inner * 15.5);
  function record() {
    const middle = (start + last) / 2;
    const thickness = (last - start + 1) / middle;
    if (thickness >= .022 && thickness <= .16 && last > start) runs.push({ color, middle, thickness });
  }
  for (let t = Math.ceil(inner * 4); t < end; t++) {
    const x = Math.round(center.x + t * dir.x), y = Math.round(center.y + t * dir.y);
    if (x < 0 || x >= width || y < 0 || y >= height) break;
    const sample = mask[y * width + x];
    if (color && ((sample && sample !== color) || t - last > 2)) {
      record();
      color = 0;
    }
    if (!sample) continue;
    if (!color) { start = t; color = sample; }
    last = t;
  }
  if (color) record();
  let best = null;
  for (const t of runs) {
    const scale = t.middle / inner;
    if (scale < 4.9 || scale > 9.25) continue;
    for (const d of runs) {
      const ratio = d.middle / t.middle;
      if (ratio < 1.37 || ratio > 1.94 || t.color !== d.color || d.thickness > .115) continue;
      const cost = Math.abs(Math.log(scale / (triple / bull))) + 1.1 * Math.abs(Math.log(ratio / (double / triple)))
        + .2 * Math.abs(Math.log(t.thickness / .077)) + .2 * Math.abs(Math.log(d.thickness / .048));
      if (!best || cost < best.cost) best = { x: dir.x, y: dir.y, inner, t: t.middle, d: d.middle, color: t.color, cost };
    }
  }
  return best;
}

function pointOnRay(center, ray, distance) {
  return { x: center.x + ray.x * distance, y: center.y + ray.y * distance };
}

function fitRings(center, pairs, width, height) {
  if (pairs.length < directions.length * .54) return null;
  // Along the same image ray, R / distance is linear in the actual radius R.
  // Two rings give the perspective term. The remaining scale has an elliptical form.
  const rows = pairs.map(p => [p.x, p.y, (triple / p.t - double / p.d) / (double - triple)]);
  const search = median(pairs.map(p => p.d));
  let perspective = leastSquares(rows, 2);
  if (!perspective) return null;
  for (let i = 0; i < 2; i++) {
    const error = rows.map(([x, y, d]) => Math.abs(x * perspective[0] + y * perspective[1] - d));
    const bound = Math.max(median(error) * 2.8, .014 / search);
    const cleaned = rows.filter((_, j) => error[j] < bound);
    if (cleaned.length < rows.length * .56) return null;
    perspective = leastSquares(cleaned, 2);
    if (!perspective) return null;
  }
  const [ex, ey] = perspective;
  const shapeRows = pairs.map(p => {
    const q = p.x * ex + p.y * ey;
    const k = .5 * (triple / p.t + double / p.d + (triple + double) * q) * search;
    return [p.x ** 2, 2 * p.x * p.y, p.y ** 2, k * k];
  });
  let ellipse = leastSquares(shapeRows, 3);
  if (!ellipse) return null;
  for (let i = 0; i < 2; i++) {
    const error = shapeRows.map(([xx, xy, yy, k2]) => Math.abs(xx * ellipse[0] + xy * ellipse[1] + yy * ellipse[2] - k2));
    const bound = Math.max(median(error) * 2.8, .021);
    const cleaned = shapeRows.filter((_, j) => error[j] < bound);
    if (cleaned.length < shapeRows.length * .56) return null;
    ellipse = leastSquares(cleaned, 3);
    if (!ellipse) return null;
  }
  const a = Math.sqrt(ellipse[0]);
  const b = ellipse[1] / a;
  const c = Math.sqrt(ellipse[2] - b * b);
  if (![a, b, c].every(Number.isFinite) || Math.min(a, c) < .47 || Math.max(a, c) > 2.1) return null;
  const denom = 1 - ex * center.x - ey * center.y;
  const norm = rings[5] / search;
  const toBoard = [a * norm, b * norm, -(a * center.x + b * center.y) * norm,
    0, c * norm, -c * center.y * norm, ex, ey].map(n => n / denom);
  const toImage = invert(toBoard);
  if (!toImage) return null;
  let shortest = Infinity, longest = 0, radius = 0;
  for (const dir of directions) {
    const p = project(toImage, dir.x * rings[5], dir.y * rings[5]);
    if (!(p.x >= 1 && p.x < width - 1 && p.y >= 1 && p.y < height - 1)) return null;
    const distance = Math.hypot(p.x - center.x, p.y - center.y);
    shortest = Math.min(shortest, distance);
    longest = Math.max(longest, distance);
    radius += distance / directions.length;
  }
  if (shortest < 43 || longest > 2.1 * shortest) return null;

  const inliers = [];
  for (const p of pairs) {
    const t = pointOnRay(center, p, p.t);
    const d = pointOnRay(center, p, p.d);
    const q = project(toBoard, d.x, d.y);
    const qInner = project(toBoard, t.x, t.y);
    const error = Math.max(Math.abs(Math.hypot(q.x, q.y) - double * rings[5]),
      Math.abs(Math.hypot(qInner.x, qInner.y) - triple * rings[5]));
    if (error <= 5) inliers.push({ angle: Math.atan2(q.x, -q.y), color: p.color, error });
  }
  if (inliers.length < directions.length * .48) return null;
  const quadrants = new Set(inliers.map(p => Math.floor(p.angle / (Math.PI / 2))));
  if (quadrants.size !== 4) return null;

  let cosine = 0, sine = 0;
  for (const p of inliers) {
    const sign = p.color === 1 ? 1 : -1;
    cosine += sign * Math.cos(10 * p.angle);
    sine += sign * Math.sin(10 * p.angle);
  }
  // Alternating colors tell us the positions of all twenty sectors, but not which red sector is 20.
  if (Math.hypot(cosine, sine) / inliers.length < .43) return null;
  return { center: { x: center.x, y: center.y }, radius, toBoard, toImage,
    phase: Math.atan2(sine, cosine) / 10, support: inliers.length,
    residual: median(inliers.map(p => p.error)) };
}

export function scanBoard(frame) {
  const { width, height } = frame;
  if (width < 125 || height < 125) return null;
  const mask = colorMask(frame);
  let best = null;
  for (const center of bullCandidates(mask, width, height)) {
    const pairs = directions.map(dir => ringPair(mask, width, height, center, dir)).filter(Boolean);
    const found = fitRings(center, pairs, width, height);
    if (found && (!best || found.support > best.support)) best = found;
  }
  return best;
}

export function aimAtTwenty(board, imagePoint) {
  const { x, y } = project(board.toBoard, imagePoint.x, imagePoint.y);
  const radius = Math.hypot(x, y);
  if (radius < 38 || radius > 220) return null;
  const clicked = Math.atan2(x, -y);
  const angle = board.phase + redStep * Math.round((clicked - board.phase) / redStep);
  if (Math.abs(clicked - angle) > .155) return null;
  const [a, b, c, d, e, f, g, h] = board.toBoard;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const toBoard = [a * cos + d * sin, b * cos + e * sin, c * cos + f * sin,
    d * cos - a * sin, e * cos - b * sin, f * cos - c * sin, g, h];
  return { ...board, toBoard, toImage: invert(toBoard), oriented: true };
}
