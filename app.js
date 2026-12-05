import { calibrate, createDetector, project, rings, scoreAt } from './detection.js';
import { createDemo } from './demo.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const view = canvas.getContext('2d');
const raw = document.createElement('canvas');
const grab = raw.getContext('2d', { willReadFrequently: true });
const video = byId('video');
const histories = { camera: [], demo: [] };
const calibrationLabels = [
  'Nahoře uprostřed výseku 20',
  'Vpravo uprostřed výseku 6',
  'Dole uprostřed výseku 3',
  'Vlevo uprostřed výseku 11',
];
const noScore = { label: 'Mimo / odraz', points: 0 };

let state = 'idle';
let mode = 'camera';
let stream = null;
let demo = null;
let calibration = null;
let points = [];
let inputToken = 0;
let baselineDetector = null;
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

function updateControls() {
  const running = Boolean(stream || demo);
  const canPick = state === 'calibrating' || state === 'review';
  const watching = state === 'armed' || state === 'arming';
  byId('mode').textContent = demo ? 'Ukázka bez kamery' : stream ? 'Zadní kamera' : 'Kamera vypnutá';
  byId('placeholder').hidden = running && raw.width >= 2;
  canvas.hidden = !running || raw.width < 2;
  canvas.classList.toggle('pick', canPick);
  canvas.tabIndex = canPick ? 0 : -1;
  byId('start').hidden = running || state === 'starting';
  byId('demo').hidden = running || state === 'starting';
  byId('calibrate').hidden = !stream || !['setup', 'ready'].includes(state);
  byId('calibrate').textContent = calibration ? 'Znovu zaměřit' : 'Zaměřit terč';
  byId('camera-settings').hidden = !stream || !['setup', 'ready'].includes(state);
  byId('arm').hidden = state !== 'ready';
  byId('arm').disabled = Boolean(demo && demo.count >= 3);
  byId('throw-demo').hidden = !demo || state !== 'armed';
  byId('remove-demo').hidden = !demo || state !== 'ready';
  byId('evaluate').hidden = state !== 'armed' || Boolean(demo && !byId('throw-demo').disabled);
  byId('miss').hidden = state !== 'armed' && state !== 'review';
  byId('back-point').hidden = state !== 'calibrating' || !points.length;
  byId('cancel').hidden = !watching && !['calibrating', 'review', 'starting'].includes(state);
  byId('cancel').textContent = state === 'review' ? 'Zahodit hod' : 'Zrušit';
  byId('stop').hidden = !running;
  byId('stop').textContent = demo ? 'Ukončit ukázku' : 'Ukončit kameru';
  byId('accept').hidden = state !== 'review' || !review?.score;
  byId('result').hidden = state !== 'review' || !review?.score;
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

function drawInput() {
  const input = demo?.image ?? video;
  const w = demo ? input.width : input.videoWidth;
  const h = demo ? input.height : input.videoHeight;
  if (!w || !h || (!demo && video.readyState < 2)) return false;
  const scale = Math.min(1, 960 / Math.max(w, h));
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  if (width !== raw.width || height !== raw.height) {
    const hadCalibration = Boolean(calibration);
    canvas.width = raw.width = width;
    canvas.height = raw.height = height;
    if (hadCalibration) {
      calibration = null;
      baselineDetector = null;
      state = 'setup';
      feedback('Znovu zaměř terč', 'Rozměry obrazu se změnily. Upevni telefon a nech ho ve stejné poloze.');
    }
    updateControls();
  }
  grab.drawImage(input, 0, 0, width, height);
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
  if (state === 'calibrating') {
    points.forEach((point, index) => drawMarker(point, '#c3f276', ['20', '6', '3', '11'][index]));
  }
  if (calibration && (state === 'ready' || state === 'review')) {
    view.save();
    view.strokeStyle = state === 'review' ? 'rgba(255,255,255,.32)' : 'rgba(195,242,118,.72)';
    view.lineWidth = 1.5;
    view.setLineDash([6, 5]);
    for (const radius of state === 'review' ? rings : [170]) {
      view.beginPath();
      for (let i = 0; i <= 96; i++) {
        const angle = i * Math.PI / 48;
        const p = project(calibration.toImage, Math.cos(angle) * radius, Math.sin(angle) * radius);
        if (i === 0) view.moveTo(p.x, p.y);
        else view.lineTo(p.x, p.y);
      }
      view.stroke();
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
  demo = null;
  raw.width = 1;
  raw.height = 1;
  calibration = null;
  baselineDetector = null;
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
    state = 'setup';
    drawInput();
    feedback('Upevni telefon a zaměř terč', 'Vyber, ze které strany je telefon. Celý vnější dvojitý prstenec musí být v záběru.');
    updateControls();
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
  baselineDetector = null;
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

function calibrationPrompt() {
  feedback('Zaměření ' + (points.length + 1) + ' ze 4', calibrationLabels[points.length] + '. Klepni na vnější drátek dvojitého prstence.');
  updateControls();
  paint();
}

function startCalibration() {
  if (!drawInput()) return;
  state = 'calibrating';
  points = [];
  keyboardPoint = null;
  calibrationPrompt();
}

function mark(point) {
  if (state === 'calibrating') {
    points.push(point);
    if (points.length < 4) {
      calibrationPrompt();
      return;
    }
    const measured = calibrate(points, raw.width, raw.height);
    if (!measured) {
      points = [];
      feedback('Zaměření se nepovedlo', 'Zkus body znovu. Začni nahoře uprostřed pole 20 a pokračuj doprava. Terč musí být celý vidět a dostatečně blízko.');
      updateControls();
      paint();
      return;
    }
    calibration = measured;
    ready();
  } else if (state === 'review') {
    review.point = point;
    review.manual = true;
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
  baselineDetector = createDetector(frame(), calibration, demo ? 'left' : byId('side').value);
  previousPoint = null;
  byId('throw-demo').disabled = false;
  state = 'armed';
  feedback('Teď hoď jednu šipku', demo
    ? 'Tlačítko Simulovat hod přidá šipku do obrazu.'
    : 'Aplikace hledá novou šipku. Po zásahu zkontroluj značku a zapiš body.');
  updateControls();
}

function renderReview() {
  if (!review.point) {
    feedback('Hrot se nepodařilo rozpoznat', 'Klepni do snímku přesně tam, kde je šipka zapíchnutá. Pokud se nezapíchla, zvol Mimo / odraz.');
  } else {
    const p = review.point;
    review.score = scoreAt(project(calibration.toBoard, p.x, p.y));
    review.warn = review.score.nearWire || (!review.manual && review.uncertain);
    feedback(review.manual ? 'Upravený zásah' : 'Zkontroluj navržený zásah',
      review.score.nearWire
        ? 'Značka je u drátku. Zkontroluj, na které straně se šipka skutečně zapíchla.'
        : 'Klepnutím do obrazu můžeš značku přesunout přímo na hrot.');
    byId('result-label').textContent = review.score.label;
    byId('result-points').textContent = review.score.points;
    byId('result').classList.toggle('warn', review.warn);
  }
  updateControls();
  paint();
}

function startReview(candidate) {
  state = 'review';
  review = { point: candidate?.point, uncertain: candidate?.uncertain, manual: false };
  renderReview();
}

function watch(now) {
  if (now - lastScan < 240) return;
  lastScan = now;
  const candidate = baselineDetector(frame());
  if (candidate && previousPoint
    && Math.hypot(candidate.point.x - previousPoint.x, candidate.point.y - previousPoint.y) < Math.max(5, calibration.radius * .045)) {
    startReview(candidate);
  }
  previousPoint = candidate?.point ?? null;
}

function record(score) {
  histories[mode].push(score);
  updateHistory();
  ready('Zapsáno · ' + score.label + ' · ' + score.points + ' b.', demo?.count >= 3
    ? 'Tři šipky jsou v terči. Vyjmi je a můžeš pokračovat.'
    : 'Až budeš chtít házet další šipku, stiskni Připravit hod.');
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!(stream || demo) || ['calibrating', 'review', 'starting'].includes(state) || now - lastDraw < 90) return;
  lastDraw = now;
  if (!drawInput()) return;
  if (state === 'arming' && now >= readyAt) arm();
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
  if (state !== 'calibrating' && state !== 'review') return;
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

byId('start').addEventListener('click', startCamera);
byId('demo').addEventListener('click', startDemo);
byId('stop').addEventListener('click', () => stop());
byId('calibrate').addEventListener('click', startCalibration);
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
byId('back-point').addEventListener('click', () => {
  points.pop();
  calibrationPrompt();
});
byId('cancel').addEventListener('click', () => {
  if (state === 'starting') stop();
  else ready();
});
byId('evaluate').addEventListener('click', () => {
  if (state === 'armed' && drawInput() && state === 'armed') startReview(baselineDetector(frame()));
});
byId('accept').addEventListener('click', () => {
  if (review?.score) record(review.score);
});
byId('miss').addEventListener('click', () => record(noScore));
byId('undo').addEventListener('click', () => {
  histories[mode].pop();
  updateHistory();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) void keepScreenOn(); });
window.addEventListener('pagehide', () => { if (state !== 'idle') stop(); });
raw.width = 1;
raw.height = 1;
requestAnimationFrame(tick);
