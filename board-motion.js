import { aimAtTwenty, invert, leastSquares, scanBoard } from './board-scan.js?v=3';
import { project } from './detection.js?v=3';

const identity = [1, 0, 0, 0, 1, 0, 0, 0];
const patch = [];
for (let y = -4; y <= 4; y += 2) {
  for (let x = -4; x <= 4; x += 2) patch.push({ x, y });
}

function compose(left, right) {
  const a = [...left, 1], b = [...right, 1];
  const m = a.map((_, i) => {
    const row = 3 * Math.floor(i / 3), col = i % 3;
    return a[row] * b[col] + a[row + 1] * b[col + 3] + a[row + 2] * b[col + 6];
  });
  return m.slice(0, 8).map(x => x / m[8]);
}

export function moveCalibration(calibration, transform) {
  return { ...calibration, toBoard: compose(calibration.toBoard, transform.toReference),
    toImage: compose(transform.toFrame, calibration.toImage) };
}

function grayscale({ width, height, data }) {
  const gray = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    gray[p] = (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) >> 8;
  }
  return gray;
}

function features(gray, width, height, calibration) {
  const found = [];
  for (const radius of [18, 83, 100, 107, 124, 160, 168, 181]) {
    const count = radius < 20 ? 8 : 20;
    for (let k = 0; k < count; k++) {
      const angle = 2 * Math.PI * k / count + (radius === 18 ? 0 : Math.PI / count);
      const p = project(calibration.toImage, Math.sin(angle) * radius, -Math.cos(angle) * radius);
      let best = null;
      for (let dy = -3; dy <= 3; dy += 3) {
        for (let dx = -3; dx <= 3; dx += 3) {
          const x = Math.round(p.x) + dx, y = Math.round(p.y) + dy;
          if (x < 7 || x >= width - 7 || y < 7 || y >= height - 7) continue;
          let xx = 0, yy = 0, xy = 0;
          const intensities = patch.map(o => {
            const i = (y + o.y) * width + x + o.x;
            const u = gray[i + 1] - gray[i - 1], v = gray[i + width] - gray[i - width];
            xx += u * u;
            yy += v * v;
            xy += u * v;
            return gray[i];
          });
          const corner = (xx + yy - Math.hypot(xx - yy, 2 * xy)) / (2 * patch.length);
          if (corner < 42 || (best && best.corner >= corner)) continue;
          const avg = intensities.reduce((a, b) => a + b, 0) / patch.length;
          const values = intensities.map(i => i - avg);
          const energy = values.reduce((sum, i) => sum + i * i, 0);
          if (energy >= 850) best = { x, y, corner, values, energy };
        }
      }
      if (best) found.push(best);
    }
  }
  return found;
}

function solveWarp(pairs, center, scale) {
  const rows = pairs.flatMap(({ from, to }) => {
    const x = (from.x - center.x) / scale, y = (from.y - center.y) / scale;
    const u = (to.x - center.x) / scale, v = (to.y - center.y) / scale;
    return [[x, y, 1, 0, 0, 0, -x * u, -y * u, u],
      [0, 0, 0, x, y, 1, -x * v, -y * v, v]];
  });
  const normalized = leastSquares(rows, 8);
  if (!normalized) return null;
  const from = [1 / scale, 0, -center.x / scale, 0, 1 / scale, -center.y / scale, 0, 0];
  const to = [scale, 0, center.x, 0, scale, center.y, 0, 0];
  return compose(to, compose(normalized, from));
}

export function createBoardTracker(reference, calibration) {
  const { width, height } = reference;
  const points = features(grayscale(reference), width, height, calibration);
  const center = project(calibration.toImage, 0, 0);
  const anchors = [[0, 0], [0, -167], [167, 0], [0, 167], [-167, 0]]
    .map(([x, y]) => project(calibration.toImage, x, y));
  const radius = calibration.radius;
  const search = Math.max(5, Math.min(13, Math.round(radius * .045)));
  const offsets = patch.map(p => p.y * width + p.x);
  let prior = identity;

  function correlation(gray, point, x, y) {
    if (x < 4 || x >= width - 4 || y < 4 || y >= height - 4) return -1;
    const i = y * width + x;
    let sum = 0, squares = 0, product = 0;
    for (let n = 0; n < offsets.length; n++) {
      const value = gray[i + offsets[n]];
      sum += value;
      squares += value * value;
      product += point.values[n] * value;
    }
    return product / Math.sqrt(point.energy * Math.max(1, squares - (sum * sum) / offsets.length));
  }

  function track(gray, seed) {
    const pairs = [];
    for (const point of points) {
      const guess = project(seed, point.x, point.y);
      const x0 = Math.round(guess.x), y0 = Math.round(guess.y);
      let bx = x0, by = y0, best = .83;
      for (let y = y0 - search; y <= y0 + search; y++) {
        for (let x = x0 - search; x <= x0 + search; x++) {
          const score = correlation(gray, point, x, y);
          if (score > best) { bx = x; by = y; best = score; }
        }
      }
      if (best <= .83) continue;
      let alternative = -1;
      for (let y = y0 - search; y <= y0 + search; y += 2) {
        for (let x = x0 - search; x <= x0 + search; x += 2) {
          if ((x - bx) ** 2 + (y - by) ** 2 < 9) continue;
          alternative = Math.max(alternative, correlation(gray, point, x, y));
        }
      }
      if (best - alternative < .018) continue;
      function subpixel(a, b) {
        const curve = 2 * best - a - b;
        return curve > .001 ? Math.max(-.55, Math.min(.55, (b - a) / (2 * curve))) : 0;
      }
      const x = bx + subpixel(correlation(gray, point, bx - 1, by), correlation(gray, point, bx + 1, by));
      const y = by + subpixel(correlation(gray, point, bx, by - 1), correlation(gray, point, bx, by + 1));
      pairs.push({ from: point, to: { x, y } });
    }
    if (pairs.length < 16) return null;
    const inliers = (matrix, limit) => pairs.filter(({ from, to }) => {
      const p = project(matrix, from.x, from.y);
      return Math.hypot(p.x - to.x, p.y - to.y) < limit;
    });
    let best = inliers(seed, 1.65);
    // Outlier patches may be covered by darts, hands or shadows.
    let random = 22457;
    for (let pass = 0; pass < 74; pass++) {
      const sample = new Set();
      while (sample.size < 4) {
        random = (Math.imul(1664525, random) + 1013904223) >>> 0;
        sample.add((random >>> 8) % pairs.length);
      }
      const warp = solveWarp([...sample].map(i => pairs[i]), center, radius);
      if (!warp) continue;
      const fits = inliers(warp, 1.65);
      if (fits.length > best.length) best = fits;
      if (best.length > pairs.length * .90) break;
    }
    if (best.length < Math.max(15, pairs.length * .48)) return null;
    let warp = solveWarp(best, center, radius);
    if (!warp) return null;
    best = inliers(warp, 1.2);
    const quadrants = new Set(best.map(p => (p.from.x >= center.x ? 1 : 0) + (p.from.y >= center.y ? 2 : 0)));
    if (best.length < 14 || quadrants.size < 4) return null;
    warp = solveWarp(best, center, radius) ?? warp;
    const errors = best.map(({ from, to }) => {
      const p = project(warp, from.x, from.y);
      return Math.hypot(p.x - to.x, p.y - to.y);
    }).sort((a, b) => a - b);
    return { warp, error: errors[Math.floor(errors.length / 2)], support: best.length };
  }

  return function match(frame, allowScan = true) {
    if (frame.width !== width || frame.height !== height || points.length < 16) return null;
    const gray = grayscale(frame);
    const still = points.filter(p => correlation(gray, p, p.x, p.y) >= .992).length;
    if (still >= points.length * .79) {
      prior = identity;
      return { toFrame: identity, toReference: identity, error: 0, movement: 0 };
    }
    let matched = track(gray, prior);
    if (!matched && allowScan) {
      const found = scanBoard(frame);
      if (!found) return null;
      const oldTwenty = project(calibration.toImage, 0, -145);
      const scale = found.radius / radius;
      const oriented = aimAtTwenty(found, { x: found.center.x + (oldTwenty.x - center.x) * scale,
        y: found.center.y + (oldTwenty.y - center.y) * scale });
      if (oriented) matched = track(gray, compose(oriented.toImage, calibration.toBoard));
    }
    if (!matched) return null;
    const movement = Math.max(...anchors.map(a => {
      const p = project(matched.warp, a.x, a.y);
      return Math.hypot(p.x - a.x, p.y - a.y);
    }));
    const toReference = invert(matched.warp);
    if (!(movement <= radius * .21) || !toReference) return null;
    prior = matched.warp;
    return { toFrame: matched.warp, toReference, error: matched.error, movement, support: matched.support };
  };
}

export function alignFrame(frame, reference, transform) {
  if (transform.movement <= .22) return frame;
  const { width, height, data } = frame;
  const aligned = new Uint8ClampedArray(data.length);
  const [a, b, c, d, e, f, g, h] = transform.toFrame;
  for (let y = 0; y < height; y++) {
    let u = b * y + c, v = e * y + f, w = h * y + 1;
    for (let x = 0, index = 4 * y * width; x < width; x++, index += 4, u += a, v += d, w += g) {
      const sx = u / w, sy = v / w;
      if (!(sx >= 0 && sy >= 0 && sx < width - 1 && sy < height - 1)) {
        for (let ch = 0; ch < 4; ch++) aligned[index + ch] = reference.data[index + ch];
        continue;
      }
      const ix = Math.floor(sx), iy = Math.floor(sy);
      const fx = sx - ix, fy = sy - iy, i = 4 * (iy * width + ix);
      for (let ch = 0; ch < 3; ch++) {
        const top = data[i + ch] * (1 - fx) + data[i + 4 + ch] * fx;
        const below = i + 4 * width + ch;
        const bottom = data[below] * (1 - fx) + data[below + 4 + ch] * fx;
        aligned[index + ch] = top * (1 - fy) + bottom * fy;
      }
      aligned[index + 3] = 255;
    }
  }
  return { width, height, data: aligned, registrationError: transform.error };
}
