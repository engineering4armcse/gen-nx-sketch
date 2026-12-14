/* Potongan 3D: UI (three.js viewer, cut lines, ID table, preview, DXF export). Logic is in core.js. */
(function () {
"use strict";
const $ = id => document.getElementById(id);
const P = window.P3D;
const COLORS = { K: 0x3f6fb0, W: 0x6a7f99, G: 0x9a948a, B: 0xb9b2a6, FG: 0x7d776e, FB: 0x9e978c, RB: 0xa8865a, S: 0xd7d2c8, FS: 0xc9c3b7, P: 0x5d8f5d, TP: 0x4f7a4f, TG: 0xc6a76b, ST: 0x8a6fa8 };
const S = { model: null, items: [], cuts: [], levels: [], active: -1, over: {}, center: [0, 0, 0], bmin: null, bmax: null, mode: null, pending: null };

/* ---------- three.js ---------- */
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setClearColor(0xf6f4ef);
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 0.55); sun.position.set(1, 2, 1.4); scene.add(sun);
const persp = new THREE.PerspectiveCamera(40, 1, 50, 2e6);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
let camera = persp;
let controls = new THREE.OrbitControls(camera, renderer.domElement);
const modelGroup = new THREE.Group(), cutGroup = new THREE.Group(), tmpGroup = new THREE.Group();
scene.add(modelGroup, cutGroup, tmpGroup);
const meshes = [];
const toV = p => new THREE.Vector3(p[0] - S.center[0], p[2] - S.center[2], -(p[1] - S.center[1]));
const fromV = v => [v.x + S.center[0], -v.z + S.center[1], v.y + S.center[2]];

function resize() {
  const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false);
  persp.aspect = w / h; persp.updateProjectionMatrix();
  const s = ortho.userData.size || 20000; ortho.left = -s * w / h / 2; ortho.right = s * w / h / 2; ortho.top = s / 2; ortho.bottom = -s / 2; ortho.updateProjectionMatrix();
}
window.addEventListener("resize", () => { resize(); drawPreview(); });
(function loop() { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();
resize();

function setCamera(top) {
  const target = controls.target.clone(); controls.dispose();
  camera = top ? ortho : persp;
  controls = new THREE.OrbitControls(camera, renderer.domElement); controls.target.copy(target);
  if (top) { controls.enableRotate = false; controls.screenSpacePanning = true; controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }; }
  $("v3d").classList.toggle("on", !top); $("vTop").classList.toggle("on", top);
  fit();
}
function fit() {
  if (!S.bmin) return;
  const size = [0, 1, 2].map(k => S.bmax[k] - S.bmin[k]); const r = Math.max(...size);
  controls.target.set(0, 0, 0);
  if (camera === ortho) {
    ortho.position.set(0, r * 2, 0); ortho.up.set(0, 0, -1); ortho.lookAt(0, 0, 0);
    ortho.userData.size = Math.max(size[1], size[0] * view.clientHeight / view.clientWidth) * 1.15; ortho.zoom = 1; resize();
  } else { persp.up.set(0, 1, 0); persp.position.set(r * 1.5, r * 1.0, r * 1.8); persp.lookAt(0, 0, 0); }
  controls.update();
}
$("v3d").onclick = () => setCamera(false);
$("vTop").onclick = () => setCamera(true);
$("vFit").onclick = fit;
$("xray").onchange = e => { for (const m of meshes) { m.material.transparent = e.target.checked; m.material.opacity = e.target.checked ? 0.35 : 1; m.material.depthWrite = !e.target.checked; } };

function buildScene() {
  modelGroup.clear(); meshes.length = 0;
  const mats = {};
  for (const it of S.items) {
    const pos = [];
    for (const f of it.polys) {
      if (f.length < 3) continue;
      const v = f.map(toV);
      const n = new THREE.Vector3(); for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      const pr = ax >= ay && ax >= az ? p => new THREE.Vector2(p.y, p.z) : ay >= az ? p => new THREE.Vector2(p.z, p.x) : p => new THREE.Vector2(p.x, p.y);
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(v.map(pr), []); } catch (e) { tris = []; }
      if (!tris.length) for (let i = 1; i + 1 < v.length; i++) tris.push([0, i, i + 1]);
      for (const t of tris) for (const k of t) pos.push(v[k].x, v[k].y, v[k].z);
    }
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const col = COLORS[it.type] ?? 0x999999;
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    m.userData.it = it; modelGroup.add(m); meshes.push(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), mats.edge || (mats.edge = new THREE.LineBasicMaterial({ color: 0x4a463f, transparent: true, opacity: 0.45 })));
    modelGroup.add(e);
  }
}

/* ---------- cuts ---------- */
const NAMES = "ABCDEFGHJKLMNPQRSTUVWXYZ";
function nextName() { for (const c of NAMES) if (!S.cuts.some(k => k.name === c)) return c; return "Z" + S.cuts.length; }
function addCut(mode, a, b) {
  const c = { name: nextName(), mode, depth: 3000, flip: false };
  const mid = [(S.bmin[0] + S.bmax[0]) / 2, (S.bmin[1] + S.bmax[1]) / 2];
  if (mode === "x") { c.pos = Math.round(mid[1]); c.from = Math.floor(S.bmin[0] - 500); c.to = Math.ceil(S.bmax[0] + 500); }
  else if (mode === "y") { c.pos = Math.round(mid[0]); c.from = Math.ceil(S.bmax[1] + 500); c.to = Math.floor(S.bmin[1] - 500); }
  else { c.a = a; c.b = b; }
  S.cuts.push(c); S.active = S.cuts.length - 1; renderCuts(); drawCuts(); drawPreview();
}
function ends(c) {
  if (c.mode === "x") return [[c.from, c.pos], [c.to, c.pos]];
  if (c.mode === "y") return [[c.pos, c.from], [c.pos, c.to]];
  return [c.a, c.b];
}
const cutSpec = c => { const [a, b] = ends(c); return { name: c.name, a, b, depth: +c.depth || 0, flip: c.flip }; };
function num(label, val, on, step = 100) {
  const l = document.createElement("label"); l.textContent = label;
  const i = document.createElement("input"); i.type = "number"; i.step = step; i.value = Math.round(val); i.oninput = () => { on(+i.value); drawCuts(); schedulePreview(); };
  return [l, i];
}
function renderCuts() {
  const box = $("cuts"); box.innerHTML = "";
  S.cuts.forEach((c, k) => {
    const d = document.createElement("div"); d.className = "cut" + (k === S.active ? " active" : "");
    d.onclick = () => { if (S.active !== k) { S.active = k; renderCuts(); drawCuts(); drawPreview(); } };
    const head = document.createElement("div"); head.className = "head";
    const nm = document.createElement("input"); nm.value = c.name; nm.setAttribute("aria-label", "Nama potongan"); nm.oninput = () => { c.name = nm.value; drawPreview(); };
    const info = document.createElement("span"); info.className = "grow"; info.textContent = c.mode === "x" ? "sejajar sumbu X" : c.mode === "y" ? "sejajar sumbu Y" : "garis bebas";
    const flip = document.createElement("button"); flip.textContent = "⇄ Arah"; flip.title = "Balik arah pandang"; flip.onclick = e => { e.stopPropagation(); c.flip = !c.flip; drawCuts(); drawPreview(); };
    const del = document.createElement("button"); del.textContent = "Hapus"; del.onclick = e => { e.stopPropagation(); S.cuts.splice(k, 1); S.active = Math.min(S.active, S.cuts.length - 1); renderCuts(); drawCuts(); drawPreview(); };
    head.append(nm, info, flip, del); d.append(head);
    const r1 = document.createElement("div"); r1.className = "row";
    if (c.mode === "x") r1.append(...num("Y (mm)", c.pos, v => c.pos = v));
    else if (c.mode === "y") r1.append(...num("X (mm)", c.pos, v => c.pos = v));
    else { r1.append(...num("A x", c.a[0], v => c.a[0] = v), ...num("y", c.a[1], v => c.a[1] = v)); }
    const r2 = document.createElement("div"); r2.className = "row";
    if (c.mode !== "free") r2.append(...num("Dari", c.from, v => c.from = v), ...num("s/d", c.to, v => c.to = v));
    else r2.append(...num("B x", c.b[0], v => c.b[0] = v), ...num("y", c.b[1], v => c.b[1] = v));
    const r3 = document.createElement("div"); r3.className = "row"; r3.append(...num("Kedalaman", c.depth, v => c.depth = v));
    const hint = document.createElement("span"); hint.style.color = "var(--mute)"; hint.textContent = "mm di belakang garis"; r3.append(hint);
    d.append(r1, r2, r3); box.append(d);
  });
  $("export").disabled = !S.cuts.length;
}
function drawCuts() {
  cutGroup.clear(); if (!S.bmin) return;
  const z0 = S.bmin[2] - 300, z1 = S.bmax[2] + 300;
  S.cuts.forEach((c, k) => {
    const sp = cutSpec(c); const F = P.frame(sp); const act = k === S.active;
    const A = toV([sp.a[0], sp.a[1], z0]), B = toV([sp.b[0], sp.b[1], z0]), B1 = toV([sp.b[0], sp.b[1], z1]), A1 = toV([sp.a[0], sp.a[1], z1]);
    const g = new THREE.BufferGeometry().setFromPoints([A, B, B1, A, B1, A1]);
    cutGroup.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: act ? 0xb33a2e : 0x8a8478, transparent: true, opacity: act ? 0.18 : 0.08, side: THREE.DoubleSide, depthWrite: false })));
    const off = p => [p[0] + F.n[0] * sp.depth, p[1] + F.n[1] * sp.depth];
    const a2 = off(sp.a), b2 = off(sp.b), zt = S.bmax[2] + 300;
    const box = [[sp.a, sp.b], [sp.b, b2], [b2, a2], [a2, sp.a]].flatMap(([p, q]) => [toV([p[0], p[1], zt]), toV([q[0], q[1], zt])]);
    cutGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(box), new THREE.LineDashedMaterial({ color: act ? 0xb33a2e : 0x77716a })));
    cutGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([toV([sp.a[0], sp.a[1], zt]), toV([sp.b[0], sp.b[1], zt])]), new THREE.LineBasicMaterial({ color: act ? 0xb33a2e : 0x55514b })));
    // arrows (view direction) and label
    for (const p of [sp.a, sp.b]) {
      const dir = new THREE.Vector3(F.n[0], 0, -F.n[1]).normalize();
      cutGroup.add(new THREE.ArrowHelper(dir, toV([p[0], p[1], zt]), 900, act ? 0xb33a2e : 0x55514b, 400, 260));
    }
    const spr = label(c.name, act); spr.position.copy(toV([sp.a[0] - F.d[0] * 700, sp.a[1] - F.d[1] * 700, zt])); cutGroup.add(spr);
  });
}
function label(t, act) {
  const cv = document.createElement("canvas"); cv.width = 128; cv.height = 128; const x = cv.getContext("2d");
  x.fillStyle = act ? "#b33a2e" : "#55514b"; x.beginPath(); x.arc(64, 64, 58, 0, 7); x.fill();
  x.fillStyle = "#fff"; x.font = "600 64px Geist, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(t, 64, 68);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false })); s.scale.set(900, 900, 1); return s;
}
$("addX").onclick = () => S.items.length && addCut("x");
$("addY").onclick = () => S.items.length && addCut("y");
$("addFree").onclick = () => {
  if (!S.items.length) return;
  S.mode = "pick"; S.pending = null; setCamera(true); $("addFree").classList.add("on");
  $("hint").textContent = "Klik titik awal garis potong di denah (Esc batal)";
};
window.addEventListener("keydown", e => { if (e.key === "Escape" && S.mode) { S.mode = null; tmpGroup.clear(); $("addFree").classList.remove("on"); $("hint").textContent = ""; } });

/* ---------- picking ---------- */
const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2(); let downAt = null;
function groundPoint(ev) {
  const r = renderer.domElement.getBoundingClientRect(); mouse.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(mouse, camera); const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); const v = new THREE.Vector3();
  return ray.ray.intersectPlane(pl, v) ? fromV(v) : null;
}
renderer.domElement.addEventListener("pointerdown", e => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointermove", e => {
  if (S.mode === "pick" && S.pending) {
    const p = groundPoint(e); if (!p) return; tmpGroup.clear();
    tmpGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([toV([S.pending[0], S.pending[1], S.bmax[2] + 300]), toV([p[0], p[1], S.bmax[2] + 300])]), new THREE.LineBasicMaterial({ color: 0xb33a2e })));
  }
});
renderer.domElement.addEventListener("pointerup", e => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  if (S.mode === "pick") {
    let p = groundPoint(e); if (!p) return; p = [Math.round(p[0] / 50) * 50, Math.round(p[1] / 50) * 50];
    if (!S.pending) { S.pending = p; $("hint").textContent = "Klik titik akhir garis potong"; return; }
    if (e.shiftKey || Math.abs(p[0] - S.pending[0]) < 200 || Math.abs(p[1] - S.pending[1]) < 200) { if (Math.abs(p[0] - S.pending[0]) > Math.abs(p[1] - S.pending[1])) p[1] = S.pending[1]; else p[0] = S.pending[0]; }
    const a = S.pending; S.mode = null; S.pending = null; tmpGroup.clear(); $("addFree").classList.remove("on"); $("hint").textContent = "";
    addCut("free", a, p); return;
  }
  const r = renderer.domElement.getBoundingClientRect(); mouse.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(mouse, camera); const hit = ray.intersectObjects(meshes)[0];
  const tip = $("tip");
  for (const m of meshes) m.material.emissive && m.material.emissive.setHex(0);
  if (!hit) { tip.style.display = "none"; return; }
  const it = hit.object.userData.it; hit.object.material.emissive.setHex(0x552010);
  tip.innerHTML = `<b>${it.id || "(tanpa ID)"}</b> · ${(P.TYPE_INFO[it.type] || {}).name || it.type} · ${it.sec.replace(/x/g, "×")} · layer ${it.layer}`;
  tip.style.left = (e.clientX - r.left + 12) + "px"; tip.style.top = (e.clientY - r.top + 12) + "px"; tip.style.display = "block";
});

/* ---------- ID + level tables ---------- */
const gkey = it => it.type + "|" + it.sec;
function applyIds() { for (const it of S.items) { const o = S.over[gkey(it)]; it.id = o !== undefined ? o : P.autoId(it); } }
function renderIds() {
  const g = new Map();
  for (const it of S.items) { if (["TP", "TG", "ST"].includes(it.type)) continue; const k = it.type === "P" ? "P|" + it.id + "|" + it.sec : gkey(it); if (!g.has(k)) g.set(k, { t: it.type, sec: it.sec, n: 0, it }); g.get(k).n++; }
  const order = ["K", "W", "G", "B", "RB", "FG", "FB", "S", "FS", "P"];
  const rows = [...g.values()].sort((a, b) => order.indexOf(a.t) - order.indexOf(b.t) || b.n - a.n);
  let h = "<table><tr><th>Tipe</th><th>Ukuran (mm)</th><th>Jml</th><th>ID</th></tr>";
  rows.forEach((r, k) => { h += `<tr><td><span class="sw" style="background:#${(COLORS[r.t] || 0x999999).toString(16).padStart(6, "0")}"></span>${P.TYPE_INFO[r.t].name}</td><td class="n">${r.t === "S" || r.t === "FS" || r.t === "W" ? "t=" + r.sec : r.sec.replace(/x/g, "×")}</td><td class="n">${r.n}</td><td><input data-k="${k}" value="${r.it.id}"></td></tr>`; });
  $("ids").innerHTML = h + "</table>";
  $("ids").querySelectorAll("input").forEach(inp => inp.oninput = () => {
    const r = rows[+inp.dataset.k];
    if (r.t === "P") { for (const it of S.items) if (it.type === "P" && it.sec === r.sec && it.block === r.it.block) it.id = inp.value; }
    else { S.over[gkey(r.it)] = inp.value; applyIds(); }
    schedulePreview();
  });
}
function renderLevels() {
  let h = "<table><tr><th>Nama</th><th>Elevasi (mm)</th><th></th></tr>";
  S.levels.forEach((l, k) => { h += `<tr><td><input data-k="${k}" data-f="name" value="${l.name}" style="width:110px"></td><td><input type="number" data-k="${k}" data-f="z" value="${l.z}"></td><td><button data-del="${k}">×</button></td></tr>`; });
  $("levels").innerHTML = h + "</table>";
  $("levels").querySelectorAll("input").forEach(inp => inp.oninput = () => { const l = S.levels[+inp.dataset.k]; l[inp.dataset.f] = inp.dataset.f === "z" ? +inp.value : inp.value; schedulePreview(); });
  $("levels").querySelectorAll("button").forEach(b => b.onclick = () => { S.levels.splice(+b.dataset.del, 1); renderLevels(); schedulePreview(); });
}
$("addLv").onclick = () => { S.levels.push({ name: "LEVEL", z: 0 }); S.levels.sort((a, b) => a.z - b.z); renderLevels(); };
for (const [b, p] of [["tabCut", "pCut"], ["tabId", "pId"], ["tabLv", "pLv"]]) $(b).onclick = () => {
  for (const [b2, p2] of [["tabCut", "pCut"], ["tabId", "pId"], ["tabLv", "pLv"]]) { $(b2).classList.toggle("on", b2 === b); $(b2).setAttribute("aria-selected", b2 === b); $(p2).classList.toggle("hidden", p2 !== p); }
};

/* ---------- preview (SVG) ---------- */
let pvTimer = 0; const schedulePreview = () => { clearTimeout(pvTimer); pvTimer = setTimeout(drawPreview, 120); };
const PV = { K: "#6fa0e0", W: "#8ea6c4", G: "#e9e4da", B: "#e6d36a", FG: "#e9e4da", FB: "#e6d36a", RB: "#e6d36a", S: "#8fd18f", FS: "#8fd18f", P: "#7fcf7f", TP: "#7fcf7f", TG: "#d8b878", ST: "#c49be0" };
function drawPreview() {
  const box = $("prev"); box.querySelector("svg")?.remove();
  const c = S.cuts[S.active]; if (!c || !S.items.length) { $("prevCap").textContent = "Pratinjau potongan"; return; }
  const sec = P.section(S.items, cutSpec(c));
  const pts = [...sec.cutParts.flatMap(p => p.loops.flat()), ...sec.beyondParts.filter(b => b.it.type !== "TP").flatMap(b => b.hull)];
  $("prevCap").textContent = `Potongan ${c.name}: ${sec.cutParts.length} elemen terpotong, ${sec.beyondParts.length} terlihat di belakang`;
  if (!pts.length) return;
  const x0 = Math.min(...pts.map(p => p[0])) - 2600, x1 = Math.max(...pts.map(p => p[0])) + 1200, y0 = Math.min(...pts.map(p => p[1])) - 600, y1 = Math.max(...pts.map(p => p[1])) + 800;
  const ns = "http://www.w3.org/2000/svg"; const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `${x0} ${-y1} ${x1 - x0} ${y1 - y0}`); svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const el = (n, a) => { const e = document.createElementNS(ns, n); for (const k in a) e.setAttribute(k, a[k]); svg.appendChild(e); return e; };
  const sw = Math.max((x1 - x0) / 1100, (y1 - y0) / 420);
  for (const l of S.levels) if (l.z > y0 && l.z < y1) {
    el("line", { x1: x0 + 200, x2: x1, y1: -l.z, y2: -l.z, stroke: "#6d685f", "stroke-width": sw, "stroke-dasharray": `${sw * 8} ${sw * 4}` });
    const t = el("text", { x: x0 + 2300, y: -l.z - sw * 4, fill: "#7fdc7f", "font-size": sw * 10, "text-anchor": "end" }); t.textContent = `${l.name}  SFL ${(l.z >= 0 ? "+" : "")}${(l.z / 1000).toFixed(3)}`;
  }
  for (const b of sec.beyondParts) for (const [p, q] of b.segs) el("line", { x1: p[0], y1: -p[1], x2: q[0], y2: -q[1], stroke: PV[b.it.type] || "#aaa", "stroke-width": sw * 0.7, opacity: 0.75 });
  for (const p of sec.cutParts) for (const l of p.loops) el("polygon", { points: l.map(q => `${q[0]},${-q[1]}`).join(" "), fill: PV[p.it.type] || "#aaa", "fill-opacity": 0.35, stroke: PV[p.it.type] || "#aaa", "stroke-width": sw });
  const seen = [];
  for (const p of sec.cutParts) {
    const it = p.it; if (!it.id) continue; const q = p.loops.flat();
    const cx = (Math.min(...q.map(v => v[0])) + Math.max(...q.map(v => v[0]))) / 2, ylo = Math.min(...q.map(v => v[1])), yhi = Math.max(...q.map(v => v[1]));
    const slab = it.type === "S" || it.type === "FS"; const y = slab ? yhi + sw * 4 : ylo - sw * 12;
    if (seen.some(s => Math.abs(s[0] - cx) < sw * 40 && Math.abs(s[1] - y) < sw * 12)) continue; seen.push([cx, y]);
    const t = el("text", { x: cx, y: -y, fill: PV[it.type] || "#ddd", "font-size": sw * 10, "text-anchor": "middle" }); t.textContent = it.id;
  }
  box.appendChild(svg);
}

/* ---------- load ---------- */
function status(t, err) { $("status").textContent = t; $("status").classList.toggle("err", !!err); }
async function openFile(f) {
  if (!f) return; status(`Membaca ${f.name} (${(f.size / 1e6).toFixed(1)} MB)…`);
  await new Promise(r => setTimeout(r, 30));
  try {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const kind = P.sniff(bytes);
    if (kind.kind === "dwg") throw new Error(`Ini file DWG (${kind.version}), belum bisa dibaca langsung. Di AutoCAD: SAVEAS → pilih "AutoCAD 2018 DXF" (teks atau biner), lalu buka DXF-nya di sini.`);
    if (kind.kind === "unknown") throw new Error("File ini tidak dikenali sebagai DXF. Di AutoCAD: SAVEAS → AutoCAD 2018 DXF.");
    const txt = kind.kind === "dxf-binary" ? bytes : new TextDecoder("utf-8").decode(bytes);
    const m = P.loadModel(txt);
    if (!m.items.length) throw new Error(m.warn.noData ? "Solid 3D ditemukan tapi datanya kosong. Simpan ulang sebagai DXF 2013 atau lebih baru." : "Tidak ada solid 3D di file ini.");
    P.classify(m); S.model = m; S.items = m.items; S.over = {};
    S.bmin = [0, 1, 2].map(k => Math.min(...S.items.map(i => i.mn[k]))); S.bmax = [0, 1, 2].map(k => Math.max(...S.items.map(i => i.mx[k])));
    S.center = [(S.bmin[0] + S.bmax[0]) / 2, (S.bmin[1] + S.bmax[1]) / 2, 0];
    S.levels = P.detectLevels(S.items);
    buildScene(); $("empty").classList.add("hidden");
    S.cuts = []; addCut("x"); addCut("y"); S.active = 0; renderCuts(); drawCuts();
    renderIds(); renderLevels(); setCamera(false); drawPreview();
    const n = {}; for (const i of S.items) n[i.type] = (n[i.type] || 0) + 1;
    status(`${f.name}: ${S.items.length} elemen (${n.K || 0} kolom, ${(n.G || 0) + (n.B || 0) + (n.RB || 0)} balok, ${(n.FG || 0) + (n.FB || 0)} sloof, ${(n.S || 0) + (n.FS || 0)} pelat, ${n.P || 0} pilecap).` + (m.warn.fail ? ` ${m.warn.fail} solid gagal dibaca.` : ""));
    S.fileName = f.name.replace(/\.dxf$/i, "");
  } catch (e) { console.error(e); status(e.message || String(e), true); }
}
const drop = $("drop");
drop.onclick = () => $("file").click(); drop.onkeydown = e => { if (e.key === "Enter" || e.key === " ") $("file").click(); };
$("file").onchange = e => openFile(e.target.files[0]);
for (const t of [drop, document.body]) {
  t.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("hot"); });
  t.addEventListener("dragleave", () => drop.classList.remove("hot"));
  t.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("hot"); openFile(e.dataTransfer.files[0]); });
}

/* ---------- export ---------- */
$("export").onclick = () => {
  try {
    const dxf = P.writeSectionsDxf(S.items, S.cuts.map(cutSpec), S.levels, window.P3D_TEMPLATE, {});
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([dxf], { type: "application/dxf" }));
    a.download = `${S.fileName || "Model"}_Potongan_${S.cuts.map(c => c.name).join("")}.dxf`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    status(`DXF potongan ${S.cuts.map(c => c.name + "-" + c.name).join(", ")} diunduh.`);
  } catch (e) { console.error(e); status("Gagal membuat DXF: " + e.message, true); }
};
window.P3D_APP = { S, openFile };
})();
