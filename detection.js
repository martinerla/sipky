export const sectors = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
export const rings = [6.35, 15.9, 99.4, 107.4, 162, 170];
export const landmarks = [{ x: 0, y: -170 }, { x: 170, y: 0 }, { x: 0, y: 170 }, { x: -170, y: 0 }];
const wedge = Math.PI / 10;

export function project(matrix, x, y) {
  const scale = matrix[6] * x + matrix[7] * y + 1;
  return {
    x: (matrix[0] * x + matrix[1] * y + matrix[2]) / scale,
    y: (matrix[3] * x + matrix[4] * y + matrix[5]) / scale,
  };
}

function homography(from, to) {
  const rows = from.flatMap(({ x, y }, i) => {
    const { x: u, y: v } = to[i];
    return [[x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v]];
  });
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let row = col + 1; row < 8; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) < 1e-8) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    for (let i = col; i <= 8; i++) rows[col][i] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === col) continue;
      const factor = rows[row][col];
      for (let i = col; i <= 8; i++) rows[row][i] -= factor * rows[col][i];
    }
  }
  return rows.map(row => row[8]);
}

export function calibrate(points, width, height) {
  if (points.length !== 4) return null;
  const [north, east, south, west] = points;
  const radius = (Math.hypot(north.x - south.x, north.y - south.y)
    + Math.hypot(east.x - west.x, east.y - west.y)) / 4;
  if (radius < 60 || south.y - north.y < radius || east.x - west.x < radius) return null;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [points[i], points[(i + 1) % 4], points[(i + 2) % 4]];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < radius * radius / 3) return null;
  }
  const toBoard = homography(points, landmarks);
  const toImage = homography(landmarks, points);
  if (!toBoard || !toImage) return null;
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    const point = project(toImage, 170 * Math.cos(angle), 170 * Math.sin(angle));
    if (!(point.x >= 0 && point.x < width && point.y >= 0 && point.y < height)) return null;
  }
  return { toBoard, toImage, radius };
}

export function scoreAt({ x, y }) {
  const radius = Math.hypot(x, y);
  const nearRing = rings.some(ring => Math.abs(radius - ring) <= 2);
  if (radius > rings[5]) return { label: 'Mimo', points: 0, nearWire: nearRing };
  if (radius <= rings[0]) return { label: 'Bull', points: 50, nearWire: nearRing };
  if (radius <= rings[1]) return { label: 'Vnější střed', points: 25, nearWire: nearRing };

  const angle = Math.atan2(x, -y);
  const position = angle / wedge;
  const index = Math.round(position);
  const single = sectors[(index + 20) % 20];
  const nearSegment = radius * Math.sin((0.5 - Math.abs(position - index)) * wedge) <= 2;
  const multiplier = radius >= rings[4] ? 2 : radius >= rings[2] && radius <= rings[3] ? 3 : 1;
  return {
    label: multiplier === 1 ? String(single) : (multiplier === 2 ? 'D' : 'T') + single,
    points: single * multiplier,
    nearWire: nearRing || nearSegment,
  };
}

export function createDetector({ width, height, data: before }, calibration, cameraSide) {
  const size = width * height;
  const active = [];
  const lightSamples = [];
  // Detect around the entire board, including a flight that extends past the outer wire.
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const board = project(calibration.toBoard, x, y);
      if (board.x ** 2 + board.y ** 2 > 235 ** 2) continue;
      const pixel = y * width + x;
      active.push(pixel);
      if (x % 17 === 0 && y % 17 === 0) lightSamples.push(pixel * 4);
    }
  }
  const strength = new Uint8Array(size);
  const contrast = new Uint8Array(size);
  const darkening = new Uint8Array(size);
  const grown = new Uint8Array(size);
  const queue = new Int32Array(size);
  const gap = Math.max(1, Math.min(3, Math.round(calibration.radius / 130)));
  const neighbors = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  const minChange = Math.max(14, Math.round(calibration.radius * 0.1));
  const perspective = { x: -calibration.toImage[6], y: -calibration.toImage[7] };
  const tilt = Math.hypot(perspective.x, perspective.y);
  const tipDirection = cameraSide === 'left' || cameraSide === 'right'
    ? { x: cameraSide === 'right' ? 1 : -1, y: 0 }
    : tilt * rings[5] > .045 ? { x: perspective.x / tilt, y: perspective.y / tilt } : { x: 0, y: 0 };

  function pixelAt(x, y) {
    x = Math.round(x);
    y = Math.round(y);
    return x >= 0 && x < width && y >= 0 && y < height ? y * width + x : -1;
  }

  function refineTip(tip, alongSign, length, points, centre, axis) {
    // Fit the first half of the shaft separately, so a wide flight does not pull the tip sideways.
    const bins = Array.from({ length: 5 }, () => []);
    const span = length * .46;
    for (const point of points) {
      const offset = (point.along - tip.along) * alongSign;
      if (offset >= 0 && offset < span) bins[Math.floor(offset / span * bins.length)].push(point);
    }
    const samples = bins.filter(bin => bin.length >= 2).map(bin => {
      const across = bin.map(p => p.across).sort((a, b) => a - b);
      return { t: bin.reduce((sum, p) => sum + (p.along - tip.along) * alongSign, 0) / bin.length,
        w: across[Math.floor(across.length / 2)] };
    });
    const meanT = samples.reduce((sum, p) => sum + p.t, 0) / samples.length;
    const meanW = samples.reduce((sum, p) => sum + p.w, 0) / samples.length;
    const variance = samples.reduce((sum, p) => sum + (p.t - meanT) ** 2, 0);
    const slope = variance > 1
      ? samples.reduce((sum, p) => sum + (p.t - meanT) * (p.w - meanW), 0) / variance : 0;
    const fitted = meanW - slope * meanT;
    const usable = samples.length >= 3 && Math.abs(slope) < .24 && Math.abs(fitted - tip.across) < 3.5;
    const origin = usable ? fitted : tip.across;
    const drift = usable ? slope : 0;
    function at(out, lateral = 0) {
      const along = tip.along - alongSign * out;
      const across = origin - drift * out + lateral;
      return { x: centre.x + along * axis.x - across * axis.y, y: centre.y + along * axis.y + across * axis.x };
    }
    function sample(out, lateral) {
      const p = at(out, lateral);
      const i = pixelAt(p.x, p.y);
      return { contrast: contrast[i] ?? 0, darkening: darkening[i] ?? 0 };
    }
    // Look for a thin, contiguous change past the strongly detected shaft. A black point
    // can be visible here at a lower contrast than was needed to identify the whole dart.
    const limit = Math.min(20, calibration.radius * .085, length * .22);
    let end = 0, last = 0, hits = 0, lowContrast = false;
    for (let out = 1; out <= limit; out++) {
      const background = Math.max(sample(out, -3).contrast, sample(out, 3).contrast);
      const core = [-1, 0, 1].map(side => sample(out, side))
        .sort((a, b) => b.contrast - a.contrast)[0];
      if (core.contrast >= Math.max(12, background + 8) && (core.darkening >= 7 || core.contrast >= 25)) {
        hits++;
        last = out;
        if (hits >= 2) {
          end = out;
          lowContrast ||= core.contrast < 29;
        }
      } else if (out - last >= 2) break;
    }
    return { point: at(end), lowContrast, reachedLimit: end > 0 && end >= Math.floor(limit) - 1 };
  }

  function describe(points) {
    const count = points.length;
    if (count < minChange || count > active.length * 0.055) return null;
    let x = 0;
    let y = 0;
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const point of points) {
      x += point.x;
      y += point.y;
      xx += point.x * point.x;
      yy += point.y * point.y;
      xy += point.x * point.y;
    }
    x /= count;
    y /= count;
    xx = xx / count - x * x;
    yy = yy / count - y * y;
    xy = xy / count - x * y;
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const major = Math.hypot(xx - yy, 2 * xy);
    const elongation = (xx + yy + major) / Math.max(xx + yy - major, 1);
    if (elongation < 3) return null;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const sorted = points.map(point => ({
      along: (point.x - x) * ux + (point.y - y) * uy,
      across: (point.y - y) * ux - (point.x - x) * uy,
      strong: point.strong,
    })).sort((a, b) => a.along - b.along);
    const trim = Math.floor(count * 0.004);
    const low = sorted[trim].along;
    const high = sorted[count - 1 - trim].along;
    const length = high - low;
    if (length < calibration.radius * 0.085 || length > calibration.radius * 1.15) return null;
    const density = count / length;
    const span = Math.max(4, length * 0.25);
    function endpoint(along) {
      const edge = sorted.filter(point => Math.abs(point.along - along) <= span);
      const lateral = edge.map(p => p.across).sort((a, b) => a - b);
      const across = lateral[Math.floor(lateral.length / 2)];
      const point = { x: x + along * ux - across * uy, y: y + along * uy + across * ux };
      return {
        along,
        across,
        board: project(calibration.toBoard, point.x, point.y),
        width: lateral[Math.floor((lateral.length - 1) * 0.9)] - lateral[Math.floor(lateral.length * 0.1)],
      };
    }
    const a = endpoint(low);
    const b = endpoint(high);
    // The flight is usually wider, and the tip tends to face the near side of the board.
    const towardsCamera = (a.board.x - b.board.x) * tipDirection.x + (a.board.y - b.board.y) * tipDirection.y;
    const sideHint = Math.max(-1, Math.min(1, towardsCamera / 24));
    const choice = (b.width - a.width) / Math.max(a.width + b.width, 2) + 0.48 * sideHint;
    const tip = choice >= 0 ? a : b;
    const refined = refineTip(tip, choice >= 0 ? 1 : -1, length, sorted, { x, y }, { x: ux, y: uy });
    const hit = project(calibration.toBoard, refined.point.x, refined.point.y);
    if (Math.hypot(hit.x, hit.y) > 198) return null;
    const nearest = sorted.filter(p => Math.abs(p.along - tip.along) < Math.max(3, length * .09));
    const weakPoint = nearest.filter(p => p.strong).length < .5 * nearest.length;
    return {
      point: refined.point,
      uncertain: Math.abs(choice) < 0.2 || length < calibration.radius * 0.17
        || weakPoint || refined.lowContrast || refined.reachedLimit,
      rank: length * Math.sqrt(count) * Math.min(3, Math.sqrt(elongation)),
      density,
    };
  }

  return function detect(frame) {
    if (frame.width !== width || frame.height !== height) return null;
    const after = frame.data;
    // Remove small global exposure/white-balance jumps from comparing video frames.
    const shift = [0, 1, 2].map(channel => {
      const deltas = lightSamples.map(i => after[i + channel] - before[i + channel]).sort((a, b) => a - b);
      return deltas[Math.floor(deltas.length / 2)] ?? 0;
    });
    strength.fill(0);
    grown.fill(0);
    contrast.fill(0);
    darkening.fill(0);
    let changed = 0;
    let weak = 0;
    for (const pixel of active) {
      const i = pixel * 4;
      const dr = after[i] - before[i] - shift[0];
      const dg = after[i + 1] - before[i + 1] - shift[1];
      const db = after[i + 2] - before[i + 2] - shift[2];
      const change = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
      contrast[pixel] = Math.min(255, change);
      darkening[pixel] = Math.min(255, Math.max(0, -Math.round(.25 * dr + .65 * dg + .1 * db)));
      if (change >= 29) {
        strength[pixel] = 1;
        changed++;
      } else if (change >= 12) {
        strength[pixel] = 2;
        weak++;
      }
    }
    if (changed < minChange || changed > active.length * 0.095) return null;
    // Weak pixels can join a strongly changed dart. Ignore them when a large part of
    // the board changed slightly, as happens with movement or uneven lighting.
    const includeWeak = weak < active.length * .12;
    const included = value => value === 1 || (includeWeak && value === 2);
    for (const pixel of active) {
      if (!included(strength[pixel])) continue;
      let support = 0;
      for (const offset of neighbors) if (included(strength[pixel + offset])) support++;
      if (support < 2) {
        strength[pixel] = 3;
        continue;
      }
      const spread = strength[pixel] === 1 ? gap : 1;
      const left = Math.min(spread, pixel % width - 1);
      const right = Math.min(spread, width - 2 - pixel % width);
      const top = Math.min(spread, Math.floor(pixel / width) - 1);
      const bottom = Math.min(spread, height - 2 - Math.floor(pixel / width));
      for (let offset = -top; offset <= bottom; offset++) {
        const row = pixel + offset * width;
        grown.fill(1, row - left, row + right + 1);
      }
    }

    let best = null;
    for (const start of active) {
      if (grown[start] !== 1) continue;
      const points = [];
      let head = 0;
      let end = 1;
      let seeds = 0;
      queue[0] = start;
      grown[start] = 2;
      while (head < end) {
        const pixel = queue[head++];
        if (included(strength[pixel])) {
          const strong = strength[pixel] === 1;
          if (strong) seeds++;
          points.push({ x: pixel % width, y: Math.floor(pixel / width), strong });
        }
        for (const offset of neighbors) {
          const next = pixel + offset;
          if (grown[next] !== 1) continue;
          grown[next] = 2;
          queue[end++] = next;
        }
      }
      if (seeds < minChange || seeds < points.length * .27) continue;
      const candidate = describe(points);
      if (candidate && candidate.density <= calibration.radius * 0.21
        && (!best || candidate.rank > best.rank)) best = candidate;
    }
    return best;
  };
}
