import { createDetector, project, rings, scoreAt, sectors } from './detection.js?v=3';
import { aimAtTwenty, scanBoard } from './board-scan.js?v=3';
import { alignFrame, createBoardTracker, moveCalibration } from './board-motion.js?v=3';
import { createDemo } from './demo.js?v=3';
import { initShotLog } from './shot-log.js?v=5';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const view = canvas.getContext('2d');
const raw = document.createElement('canvas');
const grab = raw.getContext('2d', { willReadFrequently: true });
const video = byId('video');
const zoomSlider = byId('zoom');
const histories = { camera: [], demo: [] };
const noScore = { label: 'Mimo / odraz', points: 0 };
const log = initShotLog(byId);
const legalPoints = new Set([0, 25, 50]);
for (let number = 1; number <= 20; number++) {
  const option = document.createElement('option');
  option.value = option.textContent = String(number);
  byId('number-fields').append(option);
  for (const multiplier of [1, 2, 3]) legalPoints.add(number * multiplier);
}

let state = 'idle';
let mode = 'camera';
let stream = null;
let cameraZoom = null;
let demo = null;
let calibration = null;
let scannedBoard = null;
let previousScan = null;
let scanDeadline = 0;
let nextBoardScan = 0;
let inputToken = 0;
let baselineDetector = null;
let scanCalibration = null;
let scanTracker = null;
let shotReference = null;
let shotDetails = null;
let shotTracker = null;
let alternateView = null;
let alignmentMisses = 0;
let previousPoint = null;
let review = null;
let keyboardPoint = null;
let lastDraw = 0;
let lastScan = 0;
let readyAt = 0;
let wakeLock = null;

function feedback(title, description) {
  byId('status-title').textContent = title;
  byId('hint').textContent = description;
}

function updateCameraLabel() {
  const resolution = video.videoWidth ? ' · ' + video.videoWidth + ' × ' + video.videoHeight : '';
  byId('mode').textContent = demo ? 'Ukázka bez kamery' : stream ? 'Zadní kamera' + resolution : 'Kamera vypnutá';
}

function updateControls() {
  const running = Boolean(stream || demo);
  const canPick = state === 'orienting' || (state === 'review' && Boolean(review?.calibration));
  const watching = state === 'armed' || state === 'arming';
  const reviewing = state === 'review';
  log.setShooting(watching || reviewing);
  updateCameraLabel();
  byId('zoom-controls').hidden = !cameraZoom;
  zoomSlider.disabled = !cameraZoom || watching || reviewing;
  byId('placeholder').hidden = running && raw.width >= 2;
  canvas.hidden = !running || raw.width < 2;
  canvas.classList.toggle('pick', canPick);
  canvas.tabIndex = canPick ? 0 : -1;
  byId('start').hidden = running || state === 'starting';
  byId('demo').hidden = running || state === 'starting';
  byId('calibrate').hidden = !stream || !['setup', 'ready'].includes(state);
  byId('calibrate').textContent = calibration ? 'Skenovat znovu' : 'Skenovat terč';
  byId('camera-settings').hidden = !stream || !['setup', 'ready'].includes(state);
  byId('arm').hidden = state !== 'ready';
  byId('arm').disabled = Boolean(demo && demo.count >= 3);
  byId('throw-demo').hidden = !demo || state !== 'armed';
  byId('remove-demo').hidden = !demo || state !== 'ready';
  byId('evaluate').hidden = state !== 'armed' || Boolean(demo && !byId('throw-demo').disabled);
  byId('miss').hidden = state !== 'armed' && state !== 'review';
  byId('cancel').hidden = !watching && !['scanning', 'orienting', 'review', 'starting'].includes(state);
  byId('cancel').textContent = state === 'review' ? 'Zahodit hod' : 'Zrušit';
  byId('stop').hidden = !running;
  byId('stop').textContent = demo ? 'Ukončit ukázku' : 'Ukončit kameru';
  byId('accept').hidden = !reviewing || !review?.score || review.editing;
  byId('accept').textContent = review?.manual || review?.override ? 'Zapsat opravu' : 'Sedí · zapsat body';
  byId('result').hidden = !reviewing || !review?.score;
  byId('edit-score').hidden = !reviewing;
  byId('edit-score').textContent = review?.editing ? 'Zavřít opravu' : review?.score ? 'Opravit skóre' : 'Zadat skóre';
  byId('edit-score').setAttribute('aria-expanded', String(Boolean(review?.editing)));
  byId('score-editor').hidden = !reviewing || !review?.editing;
  byId('original-result').hidden = !reviewing || !review?.estimate || !(review.manual || review.override || review.editing);
}

function updateHistory() {
  const scores = histories[mode];
  const list = byId('history');
  byId('total').textContent = scores.reduce((sum, item) => sum + item.points, 0);
  byId('empty').hidden = scores.length > 0;
  byId('undo').hidden = list.hidden = !scores.length;
  list.replaceChildren();
  for (let i = scores.length - 1; i >= 0; i--) {
    const row = document.createElement('li');
    const order = document.createElement('span');
    const label = document.createElement('b');
    const value = document.createElement('span');
    order.textContent = '#' + (i + 1);
    label.textContent = scores[i].label;
    value.textContent = scores[i].points + ' b.';
    row.append(order, label, value);
    list.append(row);
  }
}

function initZoom(track) {
  const initial = track.getSettings?.().zoom;
  const range = initial > 0 ? track.getCapabilities?.().zoom : null;
  zoomSlider.value = '1';
  byId('zoom-value').value = '1×';
  cameraZoom = {
    track, initial, range: range?.max > initial ? range : null,
    requested: 1, crop: 1, busy: false,
  };
}

async function changeZoom() {
  const zoom = cameraZoom;
  if (!zoom || zoomSlider.disabled) return;
  zoom.requested = zoomSlider.valueAsNumber;
  byId('zoom-value').value = zoom.requested.toLocaleString('cs-CZ') + '×';
  if (state !== 'scanning') startBoardScan();
  if (zoom.busy) return;

  // Keep only the latest slider position while the camera is changing zoom.
  zoom.busy = true;
  let target;
  do {
    target = zoom.requested;
    let applied = 1;
    if (zoom.range) {
      const { max, step } = zoom.range;
      const desired = Math.min(max, target * zoom.initial);
      const value = step > 0
        ? zoom.initial + Math.floor((desired - zoom.initial) / step + 1e-6) * step
        : desired;
      try {
        await zoom.track.applyConstraints({ advanced: [{ zoom: Math.min(max, value) }] });
      } catch {
        // Keep the option to zoom back out after a rejected increase.
        if (zoom.track.getSettings().zoom === zoom.initial) zoom.range = null;
      }
      if (cameraZoom !== zoom) return;
      applied = (zoom.track.getSettings().zoom || zoom.initial) / zoom.initial;
    }
    // Some browsers ignore the constraint or support only part of the range.
    zoom.crop = Math.max(1, target / applied);
  } while (target !== zoom.requested);
  zoom.busy = false;
  if (state === 'scanning') scheduleBoardScan();
}

function drawInput() {
  const input = demo?.image ?? video;
  const w = demo ? input.width : input.videoWidth;
  const h = demo ? input.height : input.videoHeight;
  if (!w || !h || (!demo && video.readyState < 2)) return false;
  const scale = Math.min(1, 1280 / Math.max(w, h));
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  if (width !== raw.width || height !== raw.height) {
    const hadCalibration = Boolean(calibration || scannedBoard);
    previousScan = null;
    canvas.width = raw.width = width;
    canvas.height = raw.height = height;
    if (hadCalibration) {
      calibration = null;
      scannedBoard = null;
      baselineDetector = null;
      scanCalibration = null;
      scanTracker = null;
      shotReference = null;
      shotDetails = null;
      shotTracker = null;
      alternateView = null;
      state = 'setup';
      feedback('Znovu zaměř terč', 'Rozměry obrazu se změnily. Upevni telefon a nech ho ve stejné poloze.');
    }
    updateControls();
  }
  const crop = cameraZoom?.crop ?? 1;
  const sourceWidth = w / crop;
  const sourceHeight = h / crop;
  grab.drawImage(input, (w - sourceWidth) / 2, (h - sourceHeight) / 2,
    sourceWidth, sourceHeight, 0, 0, width, height);
  return true;
}

function drawMarker({ x, y }, color, label) {
  const size = Math.max(8, canvas.width / 74);
  view.strokeStyle = '#101a13';
  view.lineWidth = 5;
  view.beginPath();
  view.arc(x, y, size, 0, Math.PI * 2);
  view.stroke();
  view.strokeStyle = color;
  view.lineWidth = 2.6;
  view.stroke();
  view.fillStyle = color;
  view.beginPath();
  view.arc(x, y, 2.8, 0, Math.PI * 2);
  view.fill();
  if (label) {
    view.font = 'bold ' + Math.round(size * 1.8) + 'px system-ui, sans-serif';
    view.lineWidth = 4;
    view.strokeText(label, x + size + 3, y - size);
    view.fillText(label, x + size + 3, y - size);
  }
}

function paint() {
  view.drawImage(raw, 0, 0);
  const board = state === 'orienting' ? scannedBoard : review?.calibration ?? calibration;
  if (board && ['orienting', 'ready', 'review'].includes(state)) {
    view.save();
    view.strokeStyle = state === 'review' ? 'rgba(255,255,255,.32)' : 'rgba(195,242,118,.72)';
    view.lineWidth = 1.5;
    view.setLineDash([6, 5]);
    for (const radius of [rings[1], rings[2], rings[3], rings[4], rings[5]]) {
      view.beginPath();
      for (let i = 0; i <= 96; i++) {
        const angle = i * Math.PI / 48;
        const p = project(board.toImage, Math.cos(angle) * radius, Math.sin(angle) * radius);
        if (i === 0) view.moveTo(p.x, p.y);
        else view.lineTo(p.x, p.y);
      }
      view.stroke();
    }
    if (board.oriented && state === 'ready') {
      view.setLineDash([]);
      view.font = 'bold ' + Math.max(12, Math.round(board.radius * .075)) + 'px system-ui, sans-serif';
      view.textBaseline = 'middle';
      view.textAlign = 'center';
      for (let i = 0; i < sectors.length; i++) {
        const angle = i * Math.PI / 10;
        const boundary = angle + Math.PI / 20;
        const inner = project(board.toImage, Math.sin(boundary) * rings[1], -Math.cos(boundary) * rings[1]);
        const edge = project(board.toImage, Math.sin(boundary) * rings[5], -Math.cos(boundary) * rings[5]);
        view.strokeStyle = 'rgba(255,255,255,.25)';
        view.beginPath();
        view.moveTo(inner.x, inner.y);
        view.lineTo(edge.x, edge.y);
        view.stroke();
        const label = project(board.toImage, Math.sin(angle) * 146, -Math.cos(angle) * 146);
        view.lineWidth = 3.5;
        view.strokeStyle = '#141d16';
        view.fillStyle = '#c3f276';
        view.strokeText(sectors[i], label.x, label.y);
        view.fillText(sectors[i], label.x, label.y);
      }
    }
    view.restore();
  }
  if (review?.point && state === 'review') drawMarker(review.point, review.warn ? '#ffce7f' : '#c3f276');
  if (keyboardPoint) drawMarker(keyboardPoint, '#66deff');
}

function releaseWakeLock() {
  if (wakeLock) void wakeLock.release().catch(() => {});
  wakeLock = null;
}

async function keepScreenOn() {
  if (!stream || wakeLock || document.hidden || !navigator.wakeLock) return;
  try {
    const token = inputToken;
    const lock = await navigator.wakeLock.request('screen');
    if (token !== inputToken || !stream || wakeLock) {
      await lock.release();
      return;
    }
    wakeLock = lock;
    lock.addEventListener('release', () => {
      if (wakeLock === lock) wakeLock = null;
    });
  } catch {
    // The camera is still usable on browsers without screen wake lock support.
  }
}

function stop(message, detail) {
  inputToken++;
  releaseWakeLock();
  stream?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  stream = null;
  cameraZoom = null;
  demo = null;
  raw.width = 1;
  raw.height = 1;
  calibration = null;
  scannedBoard = null;
  previousScan = null;
  baselineDetector = null;
  scanCalibration = null;
  scanTracker = null;
  shotReference = null;
  shotDetails = null;
  shotTracker = null;
  alternateView = null;
  alignmentMisses = 0;
  previousPoint = null;
  review = null;
  keyboardPoint = null;
  state = 'idle';
  feedback(message ?? 'Začni zapnutím kamery', detail ?? 'Telefon upevni trochu ze strany, mimo dráhu hodu.');
  updateControls();
}

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    feedback('Kamera potřebuje přístup přes HTTPS', 'Otevři zveřejněnou stránku přes HTTPS v Chromu na Androidu nebo v Safari na iPhonu.');
    return;
  }
  state = 'starting';
  mode = 'camera';
  updateHistory();
  updateControls();
  feedback('Spouštím kameru', 'Povol aplikaci přístup ke kameře.');
  const token = ++inputToken;
  try {
    const input = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
    });
    if (token !== inputToken) {
      input.getTracks().forEach(track => track.stop());
      return;
    }
    stream = input;
    video.srcObject = stream;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (token === inputToken) stop('Kamera se odpojila', 'Zkus ji zapnout znovu.');
    });
    await video.play();
    if (token !== inputToken) return;
    initZoom(stream.getVideoTracks()[0]);
    state = 'setup';
    drawInput();
    startBoardScan();
    void keepScreenOn();
  } catch (error) {
    if (token !== inputToken) return;
    const detail = error.name === 'NotAllowedError'
      ? 'Povol přístup ke kameře v nastavení webu a zkus to znovu.'
      : 'Ověř, že kamera není používaná jinou aplikací, a zkus to znovu.';
    stop('Kameru se nepodařilo spustit', detail);
  }
}

function ready(title, hint) {
  state = calibration ? 'ready' : 'setup';
  scannedBoard = null;
  previousScan = null;
  baselineDetector = null;
  shotReference = null;
  shotDetails = null;
  shotTracker = null;
  alternateView = null;
  alignmentMisses = 0;
  review = null;
  keyboardPoint = null;
  previousPoint = null;
  feedback(title ?? (calibration ? 'Terč je zaměřený' : 'Zaměř terč'),
    hint ?? (calibration ? 'Před každým hodem stiskni Připravit hod.' : 'Telefon upevni tak, aby byl v záběru celý terč.'));
  updateControls();
}

function startDemo() {
  demo = createDemo();
  mode = 'demo';
  drawInput();
  calibration = demo.calibration;
  ready('Ukázkový terč je připravený', 'Stiskni Připravit hod a potom Simulovat hod. Zkontroluj, kam rozpoznávání umístí hrot.');
  updateHistory();
}

function startBoardScan() {
  state = 'scanning';
  calibration = null;
  scanCalibration = null;
  scanTracker = null;
  scannedBoard = null;
  keyboardPoint = null;
  scheduleBoardScan();
  feedback('Skenuji terč', 'Nech telefon v klidu. V záběru musí být střed i celý vnější červený a zelený prstenec.');
  updateControls();
}

function scheduleBoardScan() {
  previousScan = null;
  nextBoardScan = performance.now() + 450;
  scanDeadline = nextBoardScan + 5700;
}

function scanLiveBoard(now) {
  if (cameraZoom?.busy || now < nextBoardScan) return;
  nextBoardScan = now + 380;
  const found = scanBoard(frame());
  if (found && previousScan) {
    const same = [0, Math.PI / 2, Math.PI, Math.PI * 1.5].every(angle => {
      const x = Math.cos(angle) * rings[5], y = Math.sin(angle) * rings[5];
      const a = project(found.toImage, x, y), b = project(previousScan.toImage, x, y);
      return Math.hypot(a.x - b.x, a.y - b.y) <= Math.max(4, found.radius * .023);
    });
    if (same) {
      scannedBoard = found;
      state = 'orienting';
      feedback('Terč nalezen. Označ 20', 'Klepni doprostřed širokého vnějšího pole přímo pod číslem 20.');
      updateControls();
      return;
    }
  }
  previousScan = found;
  if (now >= scanDeadline) {
    ready('Terč se nepodařilo zaměřit', 'Přibliž celý bodovaný kruh do záběru, zkrať šikmý úhel nebo přidej světlo. Pak stiskni Skenovat terč.');
  }
}

function mark(point) {
  if (state === 'orienting') {
    const oriented = aimAtTwenty(scannedBoard, point);
    if (!oriented) {
      feedback('Klepni doprostřed pole 20', 'Vyber tmavé pole přímo pod číslem 20, mezi vnitřním a vnějším prstencem.');
      return;
    }
    calibration = oriented;
    scanCalibration = oriented;
    scanTracker = createBoardTracker(frame(), oriented);
    ready('Terč je zaměřený', 'Čísla v obraze by měla sedět s terčem. Před hodem stiskni Připravit hod.');
    paint();
  } else if (state === 'review' && review.calibration) {
    review.point = point;
    review.manual = true;
    review.override = null;
    review.editing = false;
    renderReview();
  }
}

function prepareThrow() {
  if (state !== 'ready' || !drawInput() || !calibration) return;
  state = 'arming';
  readyAt = performance.now() + (demo ? 230 : 650);
  feedback('Pořizuji výchozí snímek', 'Chvíli nech telefon i terč v klidu a nezakrývej kameru.');
  updateControls();
}

function frame() {
  return grab.getImageData(0, 0, raw.width, raw.height);
}

function arm() {
  shotReference = frame();
  if (!demo) {
    const placement = scanTracker?.(shotReference);
    if (!placement) {
      resetMovedCamera();
      return;
    }
    calibration = moveCalibration(scanCalibration, placement);
    shotTracker = createBoardTracker(shotReference, calibration);
  }
  shotDetails = !demo && log.enabled ? {
    appVersion: '6',
    camera: { width: video.videoWidth, height: video.videoHeight,
      zoom: cameraZoom.requested, digitalCrop: cameraZoom.crop },
    preparedAt: new Date().toISOString(),
    cameraSide: byId('side').value,
    beforeToBoard: calibration.toBoard,
  } : null;
  baselineDetector = createDetector(shotReference, calibration, demo ? 'left' : byId('side').value);
  previousPoint = null;
  alignmentMisses = 0;
  byId('throw-demo').disabled = false;
  state = 'armed';
  feedback('Teď hoď jednu šipku', demo
    ? 'Tlačítko Simulovat hod přidá šipku do obrazu.'
    : 'Aplikace hledá novou šipku. Po zásahu zkontroluj značku a zapiš body.');
  updateControls();
}

function renderReview() {
  const pointScore = review.point && review.calibration
    ? scoreAt(project(review.calibration.toBoard, review.point.x, review.point.y)) : null;
  review.score = review.override ?? pointScore;
  review.warn = !review.override && Boolean(pointScore?.nearWire || (!review.manual && review.estimate?.uncertain));
  if (review.override) {
    feedback('Upravené skóre', 'Zkontroluj počet bodů a zapiš opravu.');
  } else if (!pointScore) {
    if (!review.calibration) feedback('Terč se posunul v obraze', 'Zadej skutečné skóre pro test. Potom bude potřeba terč znovu naskenovat.');
    else feedback(review.multiple ? 'Vidím více změn v obraze' : 'Hrot se nepodařilo rozpoznat',
      'Klepni na skutečný hrot nebo použij Zadat skóre.');
  } else {
    feedback(review.manual ? 'Upravený zásah' : 'Zkontroluj navržený zásah',
      pointScore.nearWire
        ? 'Značka je u drátku. Zkontroluj, na které straně se šipka skutečně zapíchla.'
        : !review.manual && review.estimate?.uncertain
          ? 'Poloha hrotu je nejistá. Ověř ji na snímku nebo značku přesuň klepnutím.'
          : 'Pokud značka nesedí, přesuň ji klepnutím nebo oprav skóre.');
  }
  if (review.score) {
    byId('result-label').textContent = review.score.label;
    byId('result-points').textContent = review.score.points;
    byId('result').classList.toggle('warn', review.warn);
  }
  if (review.estimate) {
    byId('original-result').textContent = 'Původní odhad · ' + review.estimate.field + ' · ' + review.estimate.points + ' b.';
  }
  updateControls();
  paint();
}

function startReview({ candidate, board, multiple, motion }) {
  state = 'review';
  let estimate = null;
  if (candidate) {
    const tipMm = project(board.toBoard, candidate.point.x, candidate.point.y);
    const score = scoreAt(tipMm);
    estimate = { field: score.label, points: score.points, tipPx: candidate.point, tipMm,
      nearWire: score.nearWire, uncertain: candidate.uncertain };
  }
  review = { point: candidate?.point, estimate, calibration: board, multiple, motion, manual: false, editing: false,
    capturedAt: new Date().toISOString() };
  byId('score-editor').reset();
  updateScoreFields();
  renderReview();
}

function resetMovedCamera() {
  calibration = null;
  scanCalibration = null;
  scanTracker = null;
  if (state === 'armed' && shotDetails) {
    startReview({ board: null, motion: { status: 'failed' } });
    return;
  }
  ready('Terč se posunul v obraze', 'Zkontroluj, že je celý terč v záběru, zafixuj telefon a zvol Skenovat terč.');
}

function compareInCameraPixels(current, board, transform) {
  const sameView = alternateView && [[0, 0], [120, -120], [-120, 120]].every(([x, y]) => {
    const ref = project(calibration.toImage, x, y);
    const a = project(alternateView.toFrame, ref.x, ref.y);
    const b = project(transform.toFrame, ref.x, ref.y);
    return Math.hypot(a.x - b.x, a.y - b.y) <= .34;
  });
  if (!sameView) {
    // Resampling a dark tip can make it vanish. If necessary, move the empty
    // reference into the current view instead and keep the hit pixels untouched.
    const warped = alignFrame(shotReference, current, { ...transform, toFrame: transform.toReference });
    alternateView = { toFrame: transform.toFrame, detector: createDetector(warped, board, byId('side').value) };
  }
  const found = alternateView.detector({ ...current, registrationError: transform.error }, true) ?? [];
  return found.filter(c => c.rank >= .7 * Math.pow(board.radius, 1.5));
}

function compareShot(allowScan) {
  const current = frame();
  if (demo) return { candidate: baselineDetector(current), board: calibration };
  const transform = shotTracker(current, allowScan);
  if (!transform) return null;
  const board = moveCalibration(calibration, transform);
  const motion = { status: 'matched', movedPx: transform.movement, errorPx: transform.error };
  const aligned = alignFrame(current, shotReference, transform);
  let candidates = baselineDetector(aligned, true) ?? [];
  const inCameraPixels = !candidates.length && transform.movement > .22;
  if (inCameraPixels) candidates = compareInCameraPixels(current, board, transform);
  const [candidate, second] = candidates;
  if (!candidate) return { board, motion };
  const multiple = second && second.rank >= candidate.rank * .67
    && Math.hypot(candidate.point.x - second.point.x, candidate.point.y - second.point.y) > calibration.radius * .16;
  if (multiple) return { board, motion, multiple: true };
  if (inCameraPixels) return { board, motion, candidate };
  return { board, motion, candidate: { ...candidate, point: project(transform.toFrame, candidate.point.x, candidate.point.y) } };
}

function watch(now) {
  if (now - lastScan < 240) return;
  lastScan = now;
  const compared = compareShot(alignmentMisses >= 2);
  if (!compared) {
    previousPoint = null;
    if (++alignmentMisses >= 7) resetMovedCamera();
    return;
  }
  alignmentMisses = 0;
  const { candidate, board, multiple } = compared;
  const position = candidate && project(board.toBoard, candidate.point.x, candidate.point.y);
  const sameHit = position && previousPoint?.position
    && Math.hypot(position.x - previousPoint.position.x, position.y - previousPoint.position.y) < 5;
  if (sameHit || (multiple && previousPoint?.multiple)) {
    startReview(compared);
  }
  previousPoint = { position, multiple };
}

function record(score, method) {
  let savedId;
  if (shotDetails) {
    const after = frame();
    const estimate = review?.estimate ?? null;
    const tipPx = method !== 'miss' && (review?.manual || method === 'confirmed') ? review.point : null;
    const imageMap = review?.calibration?.toBoard;
    const field = method === 'points' ? null : score.label;
    const outcome = !estimate ? 'provided' : method === 'confirmed' ? 'confirmed' : 'corrected';
    savedId = log.save(shotReference, after, {
      ...shotDetails,
      capturedAt: review?.capturedAt ?? new Date().toISOString(),
      recordedAt: new Date().toISOString(),
      images: {
        before: { width: shotReference.width, height: shotReference.height },
        after: { width: after.width, height: after.height },
      },
      afterToBoard: imageMap ?? null,
      motion: review?.motion ?? null,
      evaluation: estimate ? 'found' : review?.multiple ? 'ambiguous' : review?.motion?.status === 'failed' ? 'moved' : 'no-estimate',
      estimate,
      actual: {
        field, points: score.points, method, tipPx,
        tipMm: tipPx && imageMap ? project(imageMap, tipPx.x, tipPx.y) : null,
        pointSource: tipPx ? review.manual ? 'user-marked' : 'confirmed-estimate' : null,
      },
      outcome,
      scoreMatches: estimate ? estimate.points === score.points : null,
      fieldMatches: estimate && field !== null
        ? estimate.field === field || (estimate.points === 0 && score.points === 0) : null,
    });
  }
  histories[mode].push({ ...score, savedId });
  updateHistory();
  ready('Zapsáno · ' + score.label + ' · ' + score.points + ' b.', demo?.count >= 3
    ? 'Tři šipky jsou v terči. Vyjmi je a můžeš pokračovat.'
    : calibration ? 'Až budeš chtít házet další šipku, stiskni Připravit hod.' : 'Před dalším hodem zvol Skenovat terč.');
}

function updateScoreFields() {
  const selected = byId('true-field').value;
  byId('true-multiplier').hidden = !/^\d+$/.test(selected);
  byId('true-points').hidden = selected !== 'points';
  byId('score-error').hidden = true;
}

function applyScoreCorrection(event) {
  event.preventDefault();
  if (state !== 'review' || !review.editing) return;
  const field = byId('true-field').value;
  const input = byId('true-points');
  let score;
  if (field === 'points') {
    if (input.value.trim() && legalPoints.has(Number(input.value))) score = { label: 'Ruční skóre', points: Number(input.value) };
  } else if (field === 'bull') score = { label: 'Bull', points: 50 };
  else if (field === 'outer') score = { label: 'Vnější střed', points: 25 };
  else if (field === 'miss') score = noScore;
  else {
    const number = Number(field);
    const multiplier = Number(byId('true-multiplier').value);
    if (Number.isInteger(number) && number >= 1 && number <= 20 && [1, 2, 3].includes(multiplier)) {
      score = { label: ['', '', 'D', 'T'][multiplier] + number, points: number * multiplier };
    }
  }
  if (!score) {
    byId('score-error').textContent = field === 'points' ? 'Zadej platný počet bodů za jedinou šipku.' : 'Vyber skutečné pole.';
    byId('score-error').hidden = false;
    return;
  }
  review.override = score;
  review.overrideMethod = field === 'points' ? 'points' : field === 'miss' ? 'miss' : 'field';
  review.editing = false;
  renderReview();
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!(stream || demo) || ['orienting', 'review', 'starting'].includes(state) || now - lastDraw < 90) return;
  lastDraw = now;
  if (!drawInput()) return;
  if (state === 'scanning') scanLiveBoard(now);
  else if (state === 'arming' && now >= readyAt) arm();
  else if (state === 'armed') watch(now);
  paint();
}

canvas.addEventListener('click', event => {
  const rect = canvas.getBoundingClientRect();
  keyboardPoint = null;
  mark({ x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height });
});
canvas.addEventListener('keydown', event => {
  if (state !== 'orienting' && (state !== 'review' || !review.calibration)) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (event.key === 'Enter' && keyboardPoint) {
    event.preventDefault();
    mark(keyboardPoint);
    return;
  }
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const step = event.shiftKey ? 15 : 2;
  const p = keyboardPoint ?? review?.point ?? { x: canvas.width / 2, y: canvas.height / 2 };
  keyboardPoint = { x: Math.max(0, Math.min(canvas.width - 1, p.x + step * direction[0])),
    y: Math.max(0, Math.min(canvas.height - 1, p.y + step * direction[1])) };
  paint();
});

video.addEventListener('resize', updateCameraLabel);
zoomSlider.addEventListener('input', changeZoom);
byId('start').addEventListener('click', startCamera);
byId('demo').addEventListener('click', startDemo);
byId('stop').addEventListener('click', () => stop());
byId('calibrate').addEventListener('click', startBoardScan);
byId('arm').addEventListener('click', prepareThrow);
byId('throw-demo').addEventListener('click', () => {
  demo.throwDart();
  byId('throw-demo').disabled = true;
  updateControls();
});
byId('remove-demo').addEventListener('click', () => {
  demo.clear();
  ready();
});
byId('cancel').addEventListener('click', () => {
  if (state === 'starting') stop();
  else ready();
});
byId('evaluate').addEventListener('click', () => {
  if (state !== 'armed' || !drawInput() || state !== 'armed') return;
  const compared = compareShot(true);
  if (compared) startReview(compared);
  else resetMovedCamera();
});
byId('accept').addEventListener('click', () => {
  if (review?.score && !review.editing) {
    calibration = review.calibration;
    record(review.score, review.override ? review.overrideMethod : review.manual ? 'tap' : 'confirmed');
  }
});
byId('edit-score').addEventListener('click', () => {
  if (state !== 'review') return;
  review.editing = !review.editing;
  renderReview();
});
byId('true-field').addEventListener('change', updateScoreFields);
byId('score-editor').addEventListener('submit', applyScoreCorrection);
byId('miss').addEventListener('click', () => {
  if (state === 'review') calibration = review.calibration;
  if (state === 'armed') drawInput();
  if (state === 'armed' || state === 'review') record(noScore, 'miss');
});
byId('undo').addEventListener('click', () => {
  const removed = histories[mode].pop();
  if (removed?.savedId) void log.remove(removed.savedId);
  updateHistory();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) void keepScreenOn(); });
window.addEventListener('pagehide', () => { if (state !== 'idle') stop(); });
raw.width = 1;
raw.height = 1;
requestAnimationFrame(tick);
