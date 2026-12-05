import { calibrate, project, rings, sectors } from './detection.js?v=2';

export function createDemo() {
  const image = document.createElement('canvas');
  image.width = 900;
  image.height = 630;
  const ctx = image.getContext('2d');
  const board = document.createElement('canvas');
  board.width = image.width;
  board.height = image.height;
  const paint = board.getContext('2d');
  const points = [{ x: 455, y: 71 }, { x: 697, y: 312 }, { x: 468, y: 557 }, { x: 218, y: 319 }];
  const calibration = calibrate(points, board.width, board.height);
  const toImage = (x, y) => project(calibration.toImage, x, y);
  const wedge = Math.PI / 10;

  function patch(inner, outer, start, end, color) {
    const steps = Math.ceil((end - start) * 55);
    paint.beginPath();
    for (let i = 0; i <= steps * 2 + 1; i++) {
      const onOuter = i <= steps;
      const a = start + (end - start) * (onOuter ? i : 2 * steps + 1 - i) / steps;
      const r = onOuter ? outer : inner;
      const { x, y } = toImage(r * Math.sin(a), -r * Math.cos(a));
      if (i === 0) paint.moveTo(x, y);
      else paint.lineTo(x, y);
    }
    paint.closePath();
    paint.fillStyle = color;
    paint.fill();
    paint.strokeStyle = '#aaa889';
    paint.lineWidth = 0.9;
    paint.stroke();
  }

  const wall = paint.createLinearGradient(0, 0, board.width, board.height);
  wall.addColorStop(0, '#566054');
  wall.addColorStop(1, '#26342d');
  paint.fillStyle = wall;
  paint.fillRect(0, 0, board.width, board.height);
  patch(0, 201, 0, Math.PI * 2, '#20251f');
  for (let i = 0; i < sectors.length; i++) {
    const start = (i - 0.5) * wedge;
    const end = (i + 0.5) * wedge;
    const single = i % 2 ? '#c9b991' : '#303730';
    const color = i % 2 ? '#3d7759' : '#ac4a3e';
    patch(rings[1], rings[2], start, end, single);
    patch(rings[2], rings[3], start, end, color);
    patch(rings[3], rings[4], start, end, single);
    patch(rings[4], rings[5], start, end, color);
    const a = i * wedge;
    const p = toImage(184 * Math.sin(a), -184 * Math.cos(a));
    paint.fillStyle = '#eee8d7';
    paint.font = 'bold 20px system-ui, sans-serif';
    paint.textAlign = 'center';
    paint.textBaseline = 'middle';
    paint.fillText(sectors[i], p.x, p.y);
  }
  patch(0, rings[1], 0, Math.PI * 2, '#3d7759');
  patch(0, rings[0], 0, Math.PI * 2, '#ac4a3e');

  const thrown = [];
  const examples = [[0, -103], [-137, 96], [42, -40], [0, 0]];
  let next = 0;
  function render() {
    ctx.drawImage(board, 0, 0);
    for (const [bx, by] of thrown) {
      const p = toImage(bx, by);
      const shaft = toImage(bx + 42, by - 7);
      const tail = toImage(bx + 61, by - 10);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#e0eaef';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(shaft.x, shaft.y);
      ctx.stroke();
      ctx.strokeStyle = '#a4f0e2';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(p.x * 0.72 + shaft.x * 0.28, p.y * 0.72 + shaft.y * 0.28);
      ctx.lineTo(tail.x, tail.y);
      ctx.stroke();
      ctx.fillStyle = '#85daca';
      ctx.beginPath();
      ctx.moveTo(shaft.x - 4, shaft.y);
      ctx.lineTo(tail.x, tail.y - 7);
      ctx.lineTo(tail.x + 7, tail.y);
      ctx.lineTo(tail.x + 2, tail.y + 7);
      ctx.closePath();
      ctx.fill();
    }
  }
  render();
  return {
    image,
    calibration,
    get count() {
      return thrown.length;
    },
    throwDart() {
      thrown.push(examples[next++ % examples.length]);
      render();
    },
    clear() {
      thrown.length = 0;
      render();
    },
  };
}
