const RAD = Math.PI / 180;
const LAT = 37.503 * RAD;
const LON = 127.10;
const STEP = 10;
const TILT = .61;
const VERTICAL = Math.sqrt(1 - TILT ** 2);
const SEASONS = [['12/22', '겨울'], ['3/21', '봄·가을'], ['6/21', '여름']];
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
const NO_CANVAS = '이 기기에서는 그림을 볼 수 없어요';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const cross = (ax, ay, bx, by) => ax * by - ay * bx;
const lerp = (a, b, t) => a + (b - a) * t;

// KST minutes since midnight; alt/azi are radians, azi clockwise from north.
export function sunAt(monthDay, minute) {
  const date = typeof monthDay === 'string' && /^(\d{1,2})\/(\d{1,2})$/.exec(monthDay);
  if (!date || !Number.isFinite(minute) || minute < 0 || minute > 1440) return null;
  const month = +date[1], day = +date[2];
  if (month < 1 || month > 12 || day < 1 || day > MONTH_START[month] - MONTH_START[month - 1]) return null;
  const n = MONTH_START[month - 1] + day;
  const g = 2 * Math.PI / 365 * (n - 1 + (minute / 60 - 12) / 24);
  const eq = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const dec = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g)
    + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
  const ha = ((minute + eq + 4 * (LON - 135)) / 4 - 180) * RAD;
  const alt = Math.asin(Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(ha));
  const azi = Math.atan2(-Math.cos(dec) * Math.sin(ha), Math.sin(dec) * Math.cos(LAT) - Math.cos(dec) * Math.sin(LAT) * Math.cos(ha));
  return {alt, azi: (azi + 2 * Math.PI) % (2 * Math.PI)};
}

function points(flat) {
  const ring = [];
  for (let i = 0; i < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
  if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop();
  return ring;
}

function area2(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += cross(ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
  }
  return sum;
}

function ringEdges(ring) {
  const winding = Math.sign(area2(ring));
  return ring.map(([x, y], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    const dx = bx - x, dy = by - y, length = Math.hypot(dx, dy);
    return {x, y, dx, dy, length, nx: winding * dy / length, ny: -winding * dx / length};
  });
}

function wallEdge(ring, wall) {
  const [ax, ay, bx, by] = wall;
  return ringEdges(ring).find(e => [[ax, ay], [bx, by]].every(([x, y]) => {
    const u = (x - e.x) * e.dx + (y - e.y) * e.dy;
    return cross(x - e.x, y - e.y, e.dx, e.dy) === 0 && u >= 0 && u <= e.dx ** 2 + e.dy ** 2;
  }));
}

// Accept only the scene payload, never listing or map metadata.
export function sceneRow(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return null;
  const {b, wall, z, dir} = value;
  // A neighbourhood in local metres, not absolute coordinates or unbounded work.
  const half = n => Number.isFinite(n) && Math.abs(n) <= 10000 && Number.isInteger(n * 2);
  const numeric = (a, length) => Array.isArray(a) && a.length === length && Array.from(a).every(half);
  if (!['동향', '서향', '남향', '북향', '남동향', '남서향', '북동향', '북서향'].includes(dir) ||
      !Array.isArray(b) || b.length < 1 || b.length > 60 || !numeric(wall, 4) ||
      (wall[0] === wall[2] && wall[1] === wall[3]) || !numeric(z, 2) || z[0] < 0 || z[1] <= z[0]) return null;
  for (const building of b) {
    if (!Array.isArray(building) || building.length !== 2) return null;
    const [height, flat] = building;
    if (!half(height) || height <= 0 || !Array.isArray(flat) || flat.length < 6 || flat.length % 2 || !numeric(flat, flat.length)) return null;
    const ring = points(flat);
    if (ring.length < 3 || !area2(ring) || new Set(ring.map(p => p.join(','))).size !== ring.length) return null;
  }
  return z[1] <= b[0][0] && wallEdge(points(b[0][1]), wall) ? value : null;
}

function geometry(scene) {
  const buildings = scene.b.map(([h, flat], id) => {
    const ring = points(flat);
    return {id, h, ring, edges: ringEdges(ring).map(e => ({...e, h, id}))};
  });
  const [ax, ay, bx, by] = scene.wall;
  const edge = wallEdge(buildings[0].ring, scene.wall);
  const {nx, ny} = edge;
  const count = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 2));
  const wall = {edge, ax, ay, bx, by, nx, ny, z: scene.z, count};
  return {buildings, edges: buildings.flatMap(b => b.edges), wall};
}

function lightAt({alt, azi}) {
  return {alt, sx: Math.sin(azi), sy: Math.cos(azi), rise: Math.tan(alt), up: alt > 3 * RAD};
}

function blocked(edges, x, y, z, sx, sy, rise) {
  for (const e of edges) {
    if (e.h <= z) continue;
    const qx = e.x - x, qy = e.y - y;
    const det = cross(sx, sy, e.dx, e.dy);
    if (Math.abs(det) < 1e-9) continue;
    const t = cross(qx, qy, sx, sy) / det;
    if (t < 0 || t > 1) continue;
    const d = cross(qx, qy, e.dx, e.dy) / det;
    if (d > .02 && z + d * rise < e.h) return true;
  }
  return false;
}

function wallLight(model, light, bands) {
  const {ax, ay, bx, by, nx, ny, z, count} = model.wall;
  const {up, sx, sy, rise} = light;
  const facesSun = up && sx * nx + sy * ny > .05;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const t = (i + .5) / count;
    const lit = facesSun && !blocked(model.edges, lerp(ax, bx, t) + .1 * nx, lerp(ay, by, t) + .1 * ny, z[0] + 1.5, sx, sy, rise);
    if (bands) bands.push(lit);
    total += Number(lit);
  }
  return total / count;
}

export function litShare(scene, monthDay, minute) {
  const sun = sunAt(monthDay, minute);
  return sun && sceneRow(scene) ? wallLight(geometry(scene), lightAt(sun)) : 0;
}

const FACADES = [
  ['#ab6958', '#d99f88', '#91574d', '#f3dbbf'], // brick, mortar, sill, roof
  ['#e6d8bd', '#c5b397', '#aa9278', '#f1e8d4'],
  ['#bc7f68', '#e5af93', '#9d6656', '#ead4bb'],
  ['#d6cdbf', '#b8ad9e', '#a09182', '#eae3d7'],
  ['#ae796c', '#d9a695', '#906459', '#edd9c9'],
  ['#e6dfcb', '#c5bda5', '#a4987d', '#f1e8d6'],
];

function path(ctx, vertices) {
  ctx.moveTo(...vertices[0]);
  for (let i = 1; i < vertices.length; i++) ctx.lineTo(...vertices[i]);
  ctx.closePath();
}

function fill(ctx, vertices, color) {
  ctx.beginPath();
  path(ctx, vertices);
  ctx.fillStyle = color;
  ctx.fill();
}

// Use a common winding so overlapping shadow polygons get one coat, not several.
function shadowPath(ctx, vertices) {
  if (area2(vertices) < 0) vertices.reverse();
  path(ctx, vertices);
}

function floorShadows(ctx, model, light, project) {
  if (!light.up) return;
  const {sx, sy, rise} = light;
  ctx.beginPath();
  for (const e of model.edges) {
    const x = e.x, y = e.y, bx = x + e.dx, by = y + e.dy;
    const dx = -sx * e.h / rise, dy = -sy * e.h / rise;
    shadowPath(ctx, [project(x, y), project(bx, by), project(bx + dx, by + dy), project(x + dx, y + dy)]);
  }
  ctx.fillStyle = 'rgba(60,76,92,.25)';
  ctx.fill();
}

// Project the portions of caster walls ahead of this receiver back along the sun ray.
// The canvas is in receiver-local (metres along wall, height) coordinates here.
function wallShadows(ctx, model, e, light) {
  const {sx, sy, rise} = light;
  const face = e.nx * sx + e.ny * sy;
  ctx.fillStyle = 'rgba(51,55,73,.28)';
  if (!light.up || face <= 1e-5) {
    ctx.fillRect(0, 0, e.length, e.h);
    return;
  }
  const ux = e.dx / e.length, uy = e.dy / e.length;
  const alongSun = sx * ux + sy * uy;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, e.length, e.h);
  ctx.clip();
  ctx.beginPath();
  for (const c of model.edges) {
    const x = c.x - e.x, y = c.y - e.y;
    let a = (x * e.nx + y * e.ny) / face, b = a + (c.dx * e.nx + c.dy * e.ny) / face;
    if (Math.max(a, b) <= .02 || Math.min(a, b) * rise >= c.h) continue;
    let u = x * ux + y * uy - a * alongSun;
    let v = u + c.dx * ux + c.dy * uy - (b - a) * alongSun;
    if (Math.max(u, v) < 0 || Math.min(u, v) > e.length || Math.abs(u - v) < 1e-8) continue;
    if (a < 0) { u = lerp(u, v, -a / (b - a)); a = 0; }
    if (b < 0) { v = lerp(v, u, -b / (a - b)); b = 0; }
    shadowPath(ctx, [[u, -a * rise], [v, -b * rise], [v, c.h - b * rise], [u, c.h - a * rise]]);
  }
  ctx.fill();
  ctx.restore();
}

function facade(ctx, model, e, light, bands, view) {
  const {project, scale, cx, cy} = view;
  const p = project(e.x, e.y);
  const [base, mortar, trim] = FACADES[e.id % FACADES.length];
  ctx.save();
  ctx.transform((-e.dx * cy + e.dy * cx) * scale / e.length,
    (e.dx * cx + e.dy * cy) * scale * view.tilt / e.length, 0, -scale * view.vertical, ...p);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, e.length, e.h + .02);
  // Simplified façade patterns, deliberately not aligned to any real windows.
  if (scale * e.length > 8 && scale * e.h > 6) {
    const brick = e.id % 2 === 0;
    const rows = Math.min(64, Math.ceil(e.h / (brick ? .48 : .85)));
    const cols = Math.min(32, Math.max(1, Math.round(e.length / (brick ? 1.4 : .95))));
    const row = e.h / rows, col = e.length / cols;
    ctx.beginPath();
    for (let i = 1; i < rows; i++) { ctx.moveTo(0, i * row); ctx.lineTo(e.length, i * row); }
    if (scale >= 2) {
      for (let i = 0; i < rows; i++) {
        for (let j = brick && i % 2 ? .5 : 1; j < cols; j++) {
          ctx.moveTo(j * col, i * row); ctx.lineTo(j * col, (i + 1) * row);
        }
      }
    }
    ctx.lineWidth = Math.min(.06, .55 / scale);
    ctx.strokeStyle = mortar;
    ctx.stroke();
    const floors = Math.min(24, Math.max(1, Math.round(e.h / 3)));
    const bays = Math.min(16, Math.max(1, Math.round(e.length / 3.4)));
    const bay = e.length / bays, story = e.h / floors;
    const ww = Math.min(1.65, bay * .56), wh = Math.min(1.35, story * .5);
    if (wh * scale > 1.4 && ww * scale > 1.2) {
      for (let row = 0; row < floors; row++) {
        for (let col = 0; col < bays; col++) {
          const x = bay * (col + .5) - ww / 2, y = story * (row + .32);
          ctx.fillStyle = '#eee1cb'; ctx.fillRect(x - .13, y - .13, ww + .26, wh + .26);
          ctx.fillStyle = '#52717e'; ctx.fillRect(x, y, ww, wh);
          ctx.fillStyle = '#84a1a8'; ctx.fillRect(x + .09, y + wh * .43, ww * .44, wh * .47);
          if (scale > 2) {
            ctx.fillStyle = '#dedcd0'; ctx.fillRect(x + ww * .5, y, .09, wh);
            ctx.fillStyle = trim; ctx.fillRect(x - .21, y - .16, ww + .42, .13);
          }
        }
      }
    }
  }
  wallShadows(ctx, model, e, light);
  const w = model.wall;
  if (e.id === 0 && e.x === w.edge.x && e.y === w.edge.y) {
    const distance = (x, y) => ((x - e.x) * e.dx + (y - e.y) * e.dy) / e.length;
    const a = distance(w.ax, w.ay), b = distance(w.bx, w.by);
    for (let i = 0; i < w.count;) {
      let end = i + 1;
      while (end < w.count && bands[end] === bands[i]) end++;
      const x = lerp(a, b, i / w.count), next = lerp(a, b, end / w.count);
      ctx.fillStyle = bands[i] ? '#ffc20e' : '#c18d20';
      ctx.fillRect(Math.min(x, next), w.z[0], Math.abs(next - x), w.z[1] - w.z[0]);
      i = end;
    }
    ctx.lineWidth = .9 / scale;
    ctx.strokeStyle = '#725315';
    ctx.strokeRect(Math.min(a, b), w.z[0], Math.abs(b - a), w.z[1] - w.z[0]);
  }
  ctx.restore();
}

function inside(ring, x, y) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [c, d] = ring[j];
    if ((b > y) !== (d > y) && x < a + (c - a) * (y - b) / (d - b)) hit = !hit;
  }
  return hit;
}

function roofRoom(b) {
  const x = b.ring.reduce((sum, p) => sum + p[0], 0) / b.ring.length;
  const y = b.ring.reduce((sum, p) => sum + p[1], 0) / b.ring.length;
  const room = [[x - 1.25, y - 1], [x + 1.25, y - 1], [x + 1.25, y + 1], [x - 1.25, y + 1]];
  return room.every(p => inside(b.ring, ...p)) ? room : null;
}

function roof(ctx, b, view, light) {
  const {project, cx, cy, scale} = view;
  const [, , trim, top] = FACADES[b.id % FACADES.length];
  const warm = light.up ? top : '#c1bfba';
  const at = (ring, height) => ring.map(([x, y]) => project(x, y, height));
  const outline = at(b.ring, b.h);
  fill(ctx, outline, warm);
  // Low parapet on the outline; paint the far inner faces before roof details.
  const parapet = near => {
    for (const e of b.edges) {
      if ((e.nx * cx + e.ny * cy > 0) !== near) continue;
      const ax = e.x, ay = e.y, bx = ax + e.dx, by = ay + e.dy;
      const a = project(ax, ay, b.h + .48), c = project(bx, by, b.h + .48);
      fill(ctx, [project(ax, ay, b.h), project(bx, by, b.h), c, a], near ? trim : '#af9f90');
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...c);
      ctx.lineWidth = clamp(scale * .16, .55, 1.4);
      ctx.strokeStyle = warm; ctx.stroke();
    }
  };
  parapet(false);
  if (b.room && scale >= 1.3) {
    if (light.up) {
      ctx.save(); ctx.beginPath(); path(ctx, outline); ctx.clip();
      const d = 1.55 / light.rise;
      ctx.beginPath();
      for (const e of b.roomEdges) {
        const a = e.x, c = e.y, x = a + e.dx, y = c + e.dy;
        shadowPath(ctx, [project(a, c, b.h), project(x, y, b.h), project(x - light.sx * d, y - light.sy * d, b.h), project(a - light.sx * d, c - light.sy * d, b.h)]);
      }
      ctx.fillStyle = 'rgba(60,76,92,.23)'; ctx.fill(); ctx.restore();
    }
    for (const e of b.roomEdges) {
      if (e.nx * cx + e.ny * cy <= 0) continue;
      const ax = e.x, ay = e.y, bx = ax + e.dx, by = ay + e.dy;
      fill(ctx, [project(ax, ay, b.h), project(bx, by, b.h), project(bx, by, b.h + 1.55), project(ax, ay, b.h + 1.55)], trim);
    }
    fill(ctx, at(b.room, b.h + 1.55), warm);
  }
  parapet(true);
}

// Compare overlapping screen columns on the ground, then paint back to front.
// Comparing centroid depths alone can reverse buildings either side of a narrow alley.
function paintOrder(buildings, cx, cy) {
  const row = buildings.map(b => {
    const p = b.ring.map(([x, y]) => [-x * cy + y * cx, x * cx + y * cy]);
    const xs = p.map(v => v[0]);
    return {b, p, lo: Math.min(...xs), hi: Math.max(...xs), depth: p.reduce((sum, v) => sum + v[1], 0) / p.length, before: new Set()};
  }).sort((a, b) => a.depth - b.depth);
  function nearDepth(p, x) {
    let near = -Infinity;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [a, b] = p[i], [c, d] = p[j];
      if ((a > x) !== (c > x)) near = Math.max(near, lerp(b, d, (x - a) / (c - a)));
    }
    return near;
  }
  for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) {
    const a = row[i], b = row[j], lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
    if (hi - lo < .001) continue;
    const x = (lo + hi) / 2;
    if (nearDepth(a.p, x) > nearDepth(b.p, x)) a.before.add(b);
    else b.before.add(a);
  }
  const pending = new Set(row), ordered = [];
  while (pending.size) {
    // Interlocking/overlapping footprints can form a cycle: use depth as a stable tie-break.
    const next = [...pending].find(a => ![...a.before].some(b => pending.has(b))) || pending.values().next().value;
    pending.delete(next);
    ordered.push(next.b);
  }
  return ordered;
}

// Buildings between the viewer and the marked wall, so they can be drawn faintly.
function screens(model, cx, cy) {
  const {ax, ay, bx, by, nx, ny, z} = model.wall, ids = new Set();
  for (const b of model.buildings) {
    if (!b.id) continue;
    search: for (const t of [.08, .3, .5, .7, .92]) for (const height of [z[0] + .2, z[1] - .2]) {
      if (blocked(b.edges, lerp(ax, bx, t) + .1 * nx, lerp(ay, by, t) + .1 * ny, height, cx, cy, TILT / VERTICAL)) { ids.add(b.id); break search; }
    }
  }
  return ids;
}

function camera(model, angle, width, height) {
  const cx = Math.cos(angle), cy = Math.sin(angle), tilt = TILT, vertical = VERTICAL;
  const xs = [], ys = [];
  // Frame the home and its close neighbours; farther buildings may run off the edge but still cast shadows.
  for (const b of model.buildings) if (!b.id || b.near) for (const [x, y] of b.ring) {
    xs.push(-x * cy + y * cx);
    const base = (x * cx + y * cy) * tilt;
    ys.push(base, base - (Math.min(b.h, model.buildings[0].h + 6) + 1.55) * vertical);
  }
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const scale = Math.min(width * .88 / (right - left), height * .82 / (bottom - top));
  const ox = width / 2 - (left + right) * scale / 2, oy = height / 2 - (top + bottom) * scale / 2;
  const project = (x, y, z = 0) => [ox + scale * (-x * cy + y * cx), oy + scale * ((x * cx + y * cy) * tilt - z * vertical)];
  return {cx, cy, tilt, vertical, scale, project, order: paintOrder(model.buildings, cx, cy), faint: screens(model, cx, cy)};
}

function startAngle(model) {
  const {nx, ny, ax, ay, bx, by, z, count} = model.wall;
  const normal = Math.atan2(ny, nx);
  let best = normal, score = -Infinity;
  for (const offset of [.55, -.55, .25, -.25, .85, -.85, 0, 1.1, -1.1]) {
    const angle = normal + offset;
    const sx = Math.cos(angle), sy = Math.sin(angle), height = (z[0] + z[1]) / 2;
    let visible = 0;
    const samples = Math.min(count, 8);
    for (let i = 0; i < samples; i++) {
      const t = (i + .5) / samples;
      if (!blocked(model.edges, lerp(ax, bx, t) + .1 * nx, lerp(ay, by, t) + .1 * ny, height, sx, sy, TILT / VERTICAL)) visible++;
    }
    const quality = visible / samples - .18 * Math.abs(Math.abs(offset) - .55);
    if (quality > score) { best = angle; score = quality; }
  }
  return best;
}

function compass(ctx, view, width) {
  const x = width - 31, y = 32;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x, y, 23, 0, Math.PI * 2); ctx.fill();
  const a = Math.atan2(view.cy * view.tilt, view.cx);
  ctx.save(); ctx.translate(x, y); ctx.rotate(a);
  fill(ctx, [[-11, 0], [3, -3.3], [0, 0], [3, 3.3]], '#a7b0b8');
  fill(ctx, [[11, 0], [-2, -4], [0, 0], [-2, 4]], '#152840');
  ctx.restore();
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#152840';
  ctx.fillText('N', x + 16 * Math.cos(a), y + 16 * Math.sin(a));
}

function draw(ctx, model, view, light, bands, width, height) {
  ctx.fillStyle = '#e9e9e5'; ctx.fillRect(0, 0, width, height);
  // A quiet paving grid gives the moving shadows a fixed ground reference.
  const {project, scale, order, cx, cy} = view;
  const spacing = Math.max(4, Math.ceil(18 / scale / 4) * 4);
  const extent = spacing * Math.ceil(Math.hypot(width, height) / (scale * view.tilt * spacing));
  ctx.beginPath();
  for (let x = -extent; x <= extent; x += spacing) {
    ctx.moveTo(...project(x, -extent)); ctx.lineTo(...project(x, extent));
    ctx.moveTo(...project(-extent, x)); ctx.lineTo(...project(extent, x));
  }
  ctx.strokeStyle = '#dedfdb'; ctx.lineWidth = .65; ctx.stroke();
  floorShadows(ctx, model, light, project);
  for (const b of order) {
    ctx.globalAlpha = view.faint.has(b.id) ? .14 : 1;
    for (const e of b.edges) if (e.nx * cx + e.ny * cy > 1e-5) facade(ctx, model, e, light, bands, view);
    roof(ctx, b, view, light);
  }
  ctx.globalAlpha = 1;
  compass(ctx, view, width);
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function clock(minute) {
  const h = Math.floor(minute / 60), m = minute % 60;
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}

// All times use the same 10-minute grid, including the strip and initial frame.
function dayFrames(model, day) {
  const frames = [];
  for (let minute = 0; minute < 1440; minute += STEP) {
    const light = lightAt(sunAt(day, minute));
    if (light.alt <= 0) continue;
    const bands = [];
    frames.push({minute, light, bands, share: wallLight(model, light, bands)});
  }
  return frames;
}

const mounts = new WeakMap();

// Call after inserting the host in the page. The returned cleanup is optional.
export function mountSunScene(host, scene) {
  mounts.get(host)?.();
  const doc = host.ownerDocument, win = doc.defaultView;
  const root = element(doc, 'div', 'sun-scene');
  const note = element(doc, 'p', 'sun-scene-note', '건물 겉모습과 창문은 실제 사진이 아니라 그림이에요. 건물 모양은 단순하게 줄였고, 일부 높이는 어림한 값이에요. 우리 집을 가리는 앞 건물은 흐리게 그렸어요.');
  const canvas = element(doc, 'canvas', 'sun-scene-canvas');
  const cleanRoot = () => { root.remove(); mounts.delete(host); };
  host.append(root);
  let ctx;
  if (sceneRow(scene)) {
    try { ctx = canvas.getContext('2d'); } catch { /* Unavailable canvas. */ }
  }
  if (!ctx) {
    root.append(element(doc, 'p', 'sun-scene-note', NO_CANVAS));
    mounts.set(host, cleanRoot);
    return cleanRoot;
  }

  const model = geometry(scene);
  for (const b of model.buildings) {
    b.near = Math.hypot(...[0, 1].map(k => b.ring.reduce((sum, p) => sum + p[k], 0) / b.ring.length)) < 24;
    b.room = roofRoom(b);
    if (b.room) b.roomEdges = ringEdges(b.room);
  }
  const viewport = element(doc, 'div', 'sun-scene-viewport');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '주변 건물과 그림자. 우리 집의 바깥벽은 노란색이고, 나침반의 N은 북쪽이에요.');
  viewport.append(canvas);
  const toolbar = element(doc, 'div', 'sun-scene-toolbar');
  const seasons = element(doc, 'div', 'sun-scene-seasons');
  seasons.setAttribute('role', 'group'); seasons.setAttribute('aria-label', '계절 선택');
  const rotate = element(doc, 'div', 'sun-scene-rotate');
  rotate.setAttribute('role', 'group'); rotate.setAttribute('aria-label', '그림 돌리기');
  toolbar.append(seasons, rotate);
  const label = element(doc, 'label', 'sun-scene-time', '시간 바꾸기');
  const slider = element(doc, 'input');
  slider.type = 'range'; slider.step = STEP;
  label.append(slider);
  const strip = element(doc, 'div', 'sun-scene-strip');
  strip.setAttribute('role', 'img');
  const status = element(doc, 'p', 'sun-scene-status');
  status.setAttribute('role', 'status');
  root.append(viewport, toolbar, label, strip, status, note);

  const listeners = new win.AbortController();
  const on = (node, type, fn) => node.addEventListener(type, fn, {signal: listeners.signal});
  const button = text => {
    const node = element(doc, 'button', '', text);
    node.type = 'button';
    return node;
  };
  const dayCache = new Map();
  let frames, frame, raf = null, view, viewKey, angle = startAngle(model), drag;
  function render() {
    raf = null;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(win.devicePixelRatio || 1, 2);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    const key = `${width}/${height}/${angle}`;
    if (viewKey !== key) { view = camera(model, angle, width, height); viewKey = key; }
    draw(ctx, model, view, frame.light, frame.bands, width, height);
  }
  function schedule() { if (raf === null) raf = win.requestAnimationFrame(render); }
  function update() {
    frame = frames[(Number(slider.value) - frames[0].minute) / STEP];
    const time = clock(frame.minute);
    const text = frame.share === 1 ? '해가 들어요' : frame.share > 0 ? '일부만 들어요' :
      !frame.light.up && frame.minute > 720 ? '해가 지고 있어요' : '그늘이에요';
    slider.setAttribute('aria-valuetext', time);
    status.textContent = `${time}, ${text}`;
    schedule();
  }
  function select(day) {
    if (!dayCache.has(day)) dayCache.set(day, dayFrames(model, day));
    frames = dayCache.get(day);
    seasonButtons.forEach(([key, child]) => child.setAttribute('aria-pressed', String(key === day)));
    slider.min = frames[0].minute; slider.max = frames.at(-1).minute;
    slider.value = frames.find(f => f.share > 0)?.minute ?? 720;
    strip.replaceChildren(...frames.map(f => element(doc, 'span', f.share > 0 ? 'is-lit' : '')));
    const times = [];
    for (let i = 0; i < frames.length; i++) {
      if (!frames[i].share) continue;
      const first = clock(frames[i].minute);
      let end = i;
      while (frames[end + 1]?.share > 0) end++;
      times.push(end === i ? first : `${first}~${clock(frames[end].minute)}`);
      i = end;
    }
    strip.setAttribute('aria-label', times.length ? `해 드는 시간: ${times.join(', ')}` : '해가 드는 시간이 없어요.');
    update();
  }
  const seasonButtons = SEASONS.map(([day, title]) => {
    const node = button(title);
    on(node, 'click', () => select(day));
    seasons.append(node);
    return [day, node];
  });
  function turn(delta) { angle = (angle + delta) % (Math.PI * 2); schedule(); }
  for (const [text, name, delta] of [['↶', '왼쪽으로 돌리기', .26], ['↷', '오른쪽으로 돌리기', -.26]]) {
    const node = button(text);
    node.setAttribute('aria-label', name);
    rotate.append(node);
    on(node, 'click', () => turn(delta));
  }
  on(slider, 'input', update);
  on(canvas, 'pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    drag = {id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false};
    canvas.setPointerCapture(e.pointerId);
  });
  on(canvas, 'pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.horizontal && Math.abs(dx) < Math.max(5, Math.abs(dy))) return;
    drag.horizontal = true;
    drag.x = e.clientX;
    turn(-dx * .011);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, type, e => {
    if (drag?.id === e.pointerId) drag = null;
  });
  const resize = new win.ResizeObserver(schedule);
  resize.observe(viewport);
  const removed = new win.MutationObserver(() => { if (!root.isConnected) cleanup(); });
  removed.observe(doc, {childList: true, subtree: true});
  function cleanup() {
    listeners.abort(); resize.disconnect(); removed.disconnect();
    if (raf !== null) win.cancelAnimationFrame(raf);
    cleanRoot();
  }
  mounts.set(host, cleanup);
  select(SEASONS[0][0]);
  return cleanup;
}
