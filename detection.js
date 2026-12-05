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
  const inside = new Uint8Array(size);
  const spacing = Math.max(48, Math.round(calibration.radius * .46));
  const columns = Math.ceil(width / spacing) + 1;
  const rows = Math.ceil(height / spacing) + 1;
  const lightSamples = Array.from({ length: columns * rows }, () => []);
  const allSamples = [];
  let boardArea = 0;
  // Detect around the entire board, including a flight that extends past the outer wire.
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const board = project(calibration.toBoard, x, y);
      const radiusSquared = board.x ** 2 + board.y ** 2;
      if (radiusSquared > 222 ** 2) continue;
      const pixel = y * width + x;
      active.push(pixel);
      if (radiusSquared <= 172 ** 2) {
        boardArea++;
        inside[pixel] = 1;
      }
      if (x % 13 === 0 && y % 13 === 0 && inside[pixel]) {
        const cell = Math.round(y / spacing) * columns + Math.round(x / spacing);
        lightSamples[cell].push(pixel * 4);
        allSamples.push(pixel * 4);
      }
    }
  }
  const strength = new Uint8Array(size);
  const contrast = new Uint8Array(size);
  const luminance = new Int16Array(size);
  const grown = new Uint8Array(size);
  const queue = new Int32Array(size);
  const gap = Math.max(1, Math.min(3, Math.round(calibration.radius / 130)));
  const neighbors = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  const edges = [-4, 4, -4 * width, 4 * width];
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
    const span = length * .48;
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
    function at(out, lateral = 0, slopeAdjustment = 0) {
      const along = tip.along - alongSign * out;
      const across = origin - (drift + slopeAdjustment) * out + lateral;
      return { x: centre.x + along * axis.x - across * axis.y, y: centre.y + along * axis.y + across * axis.x };
    }
    function sample(out, lateral, adjustment) {
      const p = at(out, lateral, adjustment);
      const i = pixelAt(p.x, p.y);
      return { contrast: contrast[i] ?? 0, luma: luminance[i] ?? 0 };
    }
    // Trace a thin change from the shaft toward the point. Compare it to both sides
    // so the wider shadow is not mistaken for the point on a dark sector.
    const surface = [];
    for (const out of [2, 5, 8]) {
      for (const lateral of [-3, 0, 3]) {
        const p = at(out, lateral);
        const index = pixelAt(p.x, p.y) * 4;
        if (index >= 0) surface.push(.25 * before[index] + .65 * before[index + 1] + .1 * before[index + 2]);
      }
    }
    surface.sort((a, b) => a - b);
    const lightSurface = surface[Math.floor(surface.length / 2)] > 113;
    const limit = Math.floor(Math.min(lightSurface ? 10 : 46, calibration.radius * .17, length * .36));
    let best = { end: 0, offset: 0, adjustment: 0, merit: 0, weak: false };
    for (const adjustment of [-.085, -.04, 0, .04, .085]) {
      for (const offset of [-1.4, 0, 1.4]) {
        let last = 0, hits = 0, weak = 0, merit = 0;
        for (let out = 1; out <= limit; out++) {
          const sides = [-4, -3, 3, 4].map(side => sample(out, offset + side, adjustment));
          const lumas = sides.map(p => p.luma).sort((a, b) => a - b);
          const background = (lumas[1] + lumas[2]) / 2;
          const sideContrast = sides.reduce((sum, p) => sum + p.contrast, 0) / sides.length;
          const core = [-.75, 0, .75].map(side => sample(out, offset + side, adjustment));
          const evidence = core.map(p => Math.max(Math.abs(p.luma - background), p.contrast - sideContrast))
            .sort((a, b) => b - a)[0];
          if (evidence >= (lightSurface ? 12 : 5.5) && core.some(p => p.contrast >= (lightSurface ? 18 : 8))) {
            hits++;
            last = out;
            if (evidence < 15) weak++;
            merit += Math.min(evidence, 23) / 10;
            if (hits >= 3 && hits >= .48 * out) {
              const score = merit + out * .24 - Math.abs(adjustment) * 7 - Math.abs(offset) * .3;
              if (score > best.merit) best = { end: out, offset, adjustment, merit: score, weak: weak > .35 * hits };
            }
          } else if (out - last > (hits > 2 ? 5 : 3)) break;
        }
      }
    }
    return { point: at(best.end, best.offset, best.adjustment), lowContrast: best.weak,
      reachedLimit: best.end > 0 && best.end >= limit - 1 };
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
    if (density < Math.max(1.7, calibration.radius * .008)) return null;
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
    if (Math.hypot(hit.x, hit.y) > rings[5] + 1.5) return null;
    // Compare the shape with the geometry we already know. Changes almost entirely
    // on a painted annulus often belong to the ring itself.
    const ringNoise = points.filter((p, index) => {
      if (index % 7) return false;
      const q = project(calibration.toBoard, p.x, p.y);
      const radius = Math.hypot(q.x, q.y);
      return (radius > 94 && radius < 112) || (radius > 156 && radius < 177);
    }).length * 7 / count;
    if (ringNoise > .72 && length > .21 * calibration.radius) return null;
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

  return function detect(frame, all = false) {
    if (frame.width !== width || frame.height !== height) return null;
    const after = frame.data;
    // Fit exposure to many pixels in each part of the board so uneven light does not
    // turn the rest of the board into a candidate when a phone is moved.
    function lightShift(samples, channel) {
      const deltas = samples.map(i => after[i + channel] - before[i + channel]).sort((a, b) => a - b);
      return deltas[Math.floor(deltas.length / 2)] ?? 0;
    }
    const global = [0, 1, 2].map(channel => lightShift(allSamples, channel));
    const shifts = lightSamples.map(samples => samples.length < 10 ? global : global.map((value, channel) => {
      return value + Math.max(-18, Math.min(18, lightShift(samples, channel) - value));
    }));
    strength.fill(0);
    grown.fill(0);
    contrast.fill(0);
    luminance.fill(0);
    let changed = 0;
    let boardChanges = 0;
    let weak = 0;
    for (const pixel of active) {
      const i = pixel * 4;
      const x = pixel % width / spacing, y = Math.floor(pixel / width) / spacing;
      const fx = x % 1, fy = y % 1;
      const cell = Math.floor(y) * columns + Math.floor(x);
      const top = shifts[cell], topRight = shifts[cell + 1];
      const bottom = shifts[cell + columns], bottomRight = shifts[cell + columns + 1];
      function correction(channel) {
        return (top[channel] * (1 - fx) + topRight[channel] * fx) * (1 - fy)
          + (bottom[channel] * (1 - fx) + bottomRight[channel] * fx) * fy;
      }
      const red = after[i] - correction(0), green = after[i + 1] - correction(1), blue = after[i + 2] - correction(2);
      let dr = red - before[i], dg = green - before[i + 1], db = blue - before[i + 2];
      let change = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
      if (frame.registrationError !== undefined && change >= 12) {
        // A wire can shift by a fraction of a pixel even in a correctly aligned frame.
        // Try the colors on both sides of the wire before calling it a new object.
        for (const offset of edges) {
          const j = i + offset;
          const vr = before[j] - before[i], vg = before[j + 1] - before[i + 1], vb = before[j + 2] - before[i + 2];
          if (Math.max(Math.abs(vr), Math.abs(vg), Math.abs(vb)) < 22) continue;
          const r0 = red - before[i], g0 = green - before[i + 1], b0 = blue - before[i + 2];
          const step = Math.max(0, Math.min(1, (r0 * vr + g0 * vg + b0 * vb) / (vr * vr + vg * vg + vb * vb)));
          const rr = r0 - vr * step, gg = g0 - vg * step, bb = b0 - vb * step;
          const local = Math.max(Math.abs(rr), Math.abs(gg), Math.abs(bb)) + 4;
          if (local < change) { change = local; dr = rr; dg = gg; db = bb; }
        }
      }
      contrast[pixel] = Math.min(255, change);
      luminance[pixel] = Math.round(.25 * dr + .65 * dg + .1 * db);
      if (change >= 29) {
        strength[pixel] = 1;
        changed++;
        boardChanges += inside[pixel];
      } else if (change >= 12) {
        strength[pixel] = 2;
        weak++;
      }
    }
    if (changed < minChange || boardChanges > boardArea * .22) return null;
    // Weak pixels can join a strongly changed dart. Ignore them when a large part of
    // the board changed slightly, as happens with movement or uneven lighting.
    const includeWeak = weak < active.length * .125;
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

    const candidates = [];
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
      if (candidate && candidate.density <= calibration.radius * 0.21) candidates.push(candidate);
    }
    candidates.sort((a, b) => b.rank - a.rank);
    return all ? candidates : candidates[0] ?? null;
  };
}
