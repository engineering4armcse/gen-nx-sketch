// Potongan 3D: reads 3D solids from an AutoCAD DXF (R2013+ SAB in ACDSDATA, or R2000-R2010 SAT),
// classifies members, cuts vertical sections and writes the section as DXF in the ARM drawing format.
// Pure logic, no DOM: also runs in Node for tests.
(function (root) {
"use strict";

/* ---------------- DXF reader ---------------- */
function* pairs(text) {
  let i = 0; const n = text.length;
  while (i < n) {
    let j = text.indexOf("\n", i); if (j < 0) j = n;
    const code = parseInt(text.slice(i, j), 10);
    i = j + 1; j = text.indexOf("\n", i); if (j < 0) j = n;
    let v = text.slice(i, j); if (v.endsWith("\r")) v = v.slice(0, -1);
    i = j + 1;
    if (Number.isNaN(code)) continue;
    yield [code, v];
  }
}

const BIN_SIG = "AutoCAD Binary DXF\r\n\x1a\x00";
function inRanges(c, rs) { for (const [a, b] of rs) if (c >= a && c <= b) return true; return false; }
const R_DBL = [[10, 59], [110, 149], [210, 239], [460, 469], [1010, 1059]];
const R_I16 = [[60, 79], [170, 179], [270, 289], [370, 389], [400, 409], [1060, 1070]];
const R_I32 = [[90, 99], [420, 459], [1071, 1071]];
const R_I64 = [[160, 169]];
// Binary DXF (AutoCAD SAVEAS > DXF with the "binary" option): yields the same [code, value] pairs as the text reader.
function* pairsBinary(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = new TextDecoder("latin1").decode(bytes.subarray(22, 1024));
  const vi = head.indexOf("$ACADVER"); let ver = "AC1009";
  if (vi >= 0) { const m = head.slice(vi).match(/AC10\d\d/); if (m) ver = m[0]; }
  const r12 = ver <= "AC1009"; const dec = new TextDecoder(ver >= "AC1021" ? "utf-8" : "windows-1252");
  let i = 22; const n = bytes.length;
  while (i < n) {
    let code = bytes[i];
    if (r12) { if (code === 255) { code = bytes[i + 1] | (bytes[i + 2] << 8); i += 3; } else i += 1; }
    else { code = code | (bytes[i + 1] << 8); i += 2; }
    let v;
    if ((code >= 310 && code <= 319) || code === 1004) { const len = bytes[i++]; let h = ""; for (let k = 0; k < len; k++) h += bytes[i + k].toString(16).padStart(2, "0"); i += len; v = h.toUpperCase(); }
    else if (inRanges(code, R_I16)) { v = dv.getInt16(i, true); i += 2; }
    else if (inRanges(code, R_DBL)) { v = dv.getFloat64(i, true); i += 8; }
    else if (inRanges(code, R_I32)) { v = dv.getInt32(i, true); i += 4; }
    else if (inRanges(code, R_I64)) { v = Number(dv.getBigInt64(i, true)); i += 8; }
    else if (code >= 290 && code <= 299) { v = bytes[i]; i += 1; }
    else { let e = i; while (e < n && bytes[e] !== 0) e++; v = dec.decode(bytes.subarray(i, e)); i = e + 1; }
    yield [code, typeof v === "string" ? v : String(v)];
  }
}
// What kind of file is this? -> {kind: "dxf-text"|"dxf-binary"|"dwg"|"unknown", version}
function sniff(bytes) {
  const s = new TextDecoder("latin1").decode(bytes.subarray(0, 22));
  if (s === BIN_SIG) return { kind: "dxf-binary" };
  if (/^AC10\d\d/.test(s)) return { kind: "dwg", version: s.slice(0, 6) };
  const t = new TextDecoder("latin1").decode(bytes.subarray(0, 8000));
  if (/(^|\n)\s*0\s*\r?\n\s*SECTION/.test(t.replace(/^\uFEFF|^\xEF\xBB\xBF/, "")) || /(^|\n)\s*999\s*\r?\n/.test(t)) return { kind: "dxf-text" };
  return { kind: "unknown" };
}

function readDxf(input) {
  const blocks = {}; const model = []; const acds = {};
  let section = null, cur = null, list = null, block = null, expectName = false;
  let acdsHandle = null, acdsInData = false, acdsHex = [];
  const flushAcds = () => { if (acdsHandle && acdsHex.length) acds[acdsHandle] = acdsHex.join(""); acdsHandle = null; acdsInData = false; acdsHex = []; };
  const pushCur = () => { if (cur && list) list.push(cur); cur = null; };
  const src = typeof input === "string" ? pairs(input) : pairsBinary(input);
  for (const [c, v] of src) {
    if (c === 0) {
      if (v === "SECTION") { pushCur(); expectName = true; continue; }
      if (v === "ENDSEC") { pushCur(); if (section === "ACDSDATA") flushAcds(); section = null; list = null; continue; }
      if (section === "BLOCKS") {
        if (v === "BLOCK") { pushCur(); block = { name: "", base: [0, 0, 0], ents: [] }; cur = null; list = null; continue; }
        if (v === "ENDBLK") { pushCur(); if (block) blocks[block.name] = block; block = null; list = null; cur = { type: "ENDBLK", tags: [] }; list = null; continue; }
        pushCur(); list = block ? block.ents : null; cur = { type: v, tags: [] }; continue;
      }
      if (section === "ENTITIES") { pushCur(); list = model; cur = { type: v, tags: [] }; continue; }
      if (section === "ACDSDATA") { flushAcds(); continue; }
      continue;
    }
    if (expectName && c === 2) { section = v; expectName = false; continue; }
    if (section === "BLOCKS" && block && !list && !cur) {
      if (c === 2) block.name = v; else if (c === 10) block.base[0] = +v; else if (c === 20) block.base[1] = +v; else if (c === 30) block.base[2] = +v;
      continue;
    }
    if (section === "ACDSDATA") {
      if (c === 320) acdsHandle = v.toUpperCase();
      else if (c === 2) acdsInData = v === "ASM_Data";
      else if (c === 310 && acdsInData) acdsHex.push(v);
      continue;
    }
    if (cur) cur.tags.push([c, v]);
  }
  return { blocks, model, acds };
}

const tag = (e, code, def) => { for (const [c, v] of e.tags) if (c === code) return v; return def; };
const tagNum = (e, code, def) => { const v = tag(e, code); return v === undefined ? def : +v; };

/* ---------------- 4x4 matrices (row vectors: p' = p*M, as ezdxf) ---------------- */
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) { const r = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j]; r[i * 4 + j] = s; } return r; }
const xf = (m, p) => [p[0] * m[0] + p[1] * m[4] + p[2] * m[8] + m[12], p[0] * m[1] + p[1] * m[5] + p[2] * m[9] + m[13], p[0] * m[2] + p[1] * m[6] + p[2] * m[10] + m[14]];
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function ocsAxes(n) { // AutoCAD arbitrary axis algorithm
  n = norm(n); const ax = (Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64) ? norm(cross([0, 1, 0], n)) : norm(cross([0, 0, 1], n));
  return [ax, norm(cross(n, ax)), n];
}
function insertMatrix(e, block) {
  const ins = [tagNum(e, 10, 0), tagNum(e, 20, 0), tagNum(e, 30, 0)];
  const sx = tagNum(e, 41, 1), sy = tagNum(e, 42, 1), sz = tagNum(e, 43, 1), rot = tagNum(e, 50, 0) * Math.PI / 180;
  const ex = [tagNum(e, 210, 0), tagNum(e, 220, 0), tagNum(e, 230, 1)];
  const b = block ? block.base : [0, 0, 0];
  const T0 = I4(); T0[12] = -b[0]; T0[13] = -b[1]; T0[14] = -b[2];
  const S = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
  const c = Math.cos(rot), s = Math.sin(rot);
  const R = [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const T1 = I4(); T1[12] = ins[0]; T1[13] = ins[1]; T1[14] = ins[2];
  let m = mul(mul(mul(T0, S), R), T1);
  if (Math.abs(ex[2] - 1) > 1e-9 || ex[0] || ex[1]) {
    const [ux, uy, uz] = ocsAxes(ex);
    m = mul(m, [ux[0], ux[1], ux[2], 0, uy[0], uy[1], uy[2], 0, uz[0], uz[1], uz[2], 0, 0, 0, 0, 1]);
  }
  return m;
}

/* ---------------- ACIS SAB / SAT reader ---------------- */
const T = { INT: 4, DOUBLE: 6, STR: 7, TRUE: 10, FALSE: 11, PTR: 12, ENT: 13, ENTX: 14, SUB0: 15, SUB1: 16, END: 17, LSTR: 18, LOC: 19, DIR: 20, ENUM: 21, X17: 23 };
function hexToBytes(h) { const n = h.length >> 1, b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; }
function parseSab(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder("latin1"); let i = 0;
  const sig = dec.decode(bytes.subarray(0, 15));
  if (sig.startsWith("ACIS BinaryFile")) i = 15; else if (sig.startsWith("ASM BinaryFile4")) i = 15; else throw new Error("not SAB");
  const rInt = () => { const v = dv.getInt32(i, true); i += 4; return v; };
  const rDbl = () => { const v = dv.getFloat64(i, true); i += 8; return v; };
  const rStr = n => { const s = dec.decode(bytes.subarray(i, i + n)); i += n; return s; };
  const version = rInt(); rInt(); rInt(); rInt();
  // header strings + 3 doubles
  for (let k = 0; k < 3; k++) { i++; rStr(bytes[i++]); }
  for (let k = 0; k < 3; k++) { i++; rDbl(); }
  const recs = [];
  while (i < bytes.length) {
    const vals = []; const ex = [];
    let done = false;
    while (i < bytes.length) {
      const t = bytes[i++];
      if (t === T.INT || t === T.PTR || t === T.ENUM) vals.push([t, rInt()]);
      else if (t === T.DOUBLE || t === T.X17) vals.push([t, rDbl()]);
      else if (t === T.STR) vals.push([t, rStr(bytes[i++])]);
      else if (t === T.TRUE || t === T.FALSE) vals.push([t, t === T.TRUE]);
      else if (t === T.LSTR) vals.push([t, rStr(rInt())]);
      else if (t === T.ENTX) ex.push(rStr(bytes[i++]));
      else if (t === T.ENT) { ex.push(rStr(bytes[i++])); vals.push([t, ex.join("-")]); ex.length = 0; }
      else if (t === T.LOC || t === T.DIR) { vals.push([t, [rDbl(), rDbl(), rDbl()]]); }
      else if (t === T.SUB0 || t === T.SUB1) vals.push([t, 0]);
      else if (t === T.END) { done = true; break; }
      else throw new Error("SAB tag " + t);
    }
    if (!vals.length) break;
    recs.push(vals);
    const nm = vals[0][1];
    if (typeof nm === "string" && nm.startsWith("End-of-")) break;
    if (!done) break;
  }
  return { version, recs: recs.map(r => ({ name: r[0][1], data: r.slice(version >= 700 ? 3 : 2) })) };
}
function decodeSat(lines) { // DXF R2000-R2010 3DSOLID: lines of SAT, "encrypted"
  return lines.map(l => { let s = ""; for (const ch of l) { const c = ch.charCodeAt(0); s += c === 32 ? " " : c < 32 ? ch : String.fromCharCode(159 - c); } return s; }).join("\n");
}
function parseSat(text) {
  const lines = text.split("\n");
  const head = lines[0].trim().split(/\s+/).map(Number); const version = head[0];
  let body = lines.slice(3).join(" ");
  const recTexts = body.split("#").map(s => s.trim()).filter(Boolean);
  const recs = [];
  for (const rt of recTexts) {
    const toks = rt.match(/@\d+ [^ ]*|\S+/g) || [];
    if (!toks.length) continue;
    let k = 0; if (/^-\d+$/.test(toks[0])) k = 1; // entity index
    const name = toks[k];
    if (name.startsWith("End-of-")) break;
    const vals = [];
    const rest = toks.slice(k + 1);
    for (let q = 0; q < rest.length; q++) {
      const t = rest[q];
      if (t[0] === "$") vals.push([T.PTR, +t.slice(1)]);
      else if (t === "{" || t === "}") continue;
      else if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) vals.push([T.DOUBLE, +t]);
      else if (t[0] === "@") vals.push([T.STR, t.replace(/^@\d+ /, "")]);
      else vals.push([T.STR, t]);
    }
    recs.push({ name, data: vals.slice(version >= 700 ? 2 : 1), sat: true });
  }
  return { version, recs };
}

function bodiesFromAcis(acis) {
  const { version, recs } = acis; const pat = version >= 700 ? 1 : 0;
  const R = k => (k >= 0 && k < recs.length ? recs[k] : null);
  const ptrs = r => r.data.filter(t => t[0] === T.PTR).map(t => t[1]);
  const vecs = r => {
    if (!r.sat) return r.data.filter(t => t[0] === T.LOC || t[0] === T.DIR).map(t => t[1]);
    const nums = r.data.filter(t => t[0] === T.DOUBLE).map(t => t[1]); const out = []; for (let q = 0; q + 2 < nums.length; q += 3) out.push([nums[q], nums[q + 1], nums[q + 2]]); return out;
  };
  const bools = r => r.data.filter(t => t[0] === T.TRUE || t[0] === T.FALSE || (r.sat && t[0] === T.STR)).map(t => t[0] === T.TRUE || t[1] === "reversed");
  const pointCache = new Map();
  const vertexPoint = vk => { if (pointCache.has(vk)) return pointCache.get(vk); const v = R(vk); const pp = v ? R(ptrs(v)[pat + 1]) : null; const loc = pp ? vecs(pp)[0] : null; pointCache.set(vk, loc); return loc; };
  const out = [];
  recs.forEach((r, bi) => {
    if (r.name !== "body") return;
    const bp = ptrs(r); let lumpK = bp[pat]; const trK = bp[pat + 2];
    let M = null; const tr = R(trK);
    if (tr && tr.name === "transform") {
      const s = tr.data.find(t => t[0] === T.LSTR || t[0] === T.STR);
      let nums = s ? s[1].trim().split(/\s+/).slice(0, 12).map(Number) : tr.data.filter(t => t[0] === T.DOUBLE).slice(0, 12).map(t => t[1]);
      if (nums.length === 12) M = [nums[0], nums[1], nums[2], 0, nums[3], nums[4], nums[5], 0, nums[6], nums[7], nums[8], 0, nums[9], nums[10], nums[11], 1];
    }
    const faces = []; let curved = false; const pts = [];
    let guard = 0;
    while (lumpK >= 0 && R(lumpK) && guard++ < 1e5) {
      const lump = R(lumpK); const lp = ptrs(lump);
      let shellK = lp[pat + 1];
      while (shellK >= 0 && R(shellK) && guard++ < 1e5) {
        const shell = R(shellK); const sp = ptrs(shell);
        let faceK = sp[pat + 2];
        while (faceK >= 0 && R(faceK) && guard++ < 1e6) {
          const face = R(faceK); const fp = ptrs(face);
          const surf = R(fp[pat + 4]); const planar = surf && surf.name.endsWith("plane-surface");
          if (!planar) curved = true;
          let loopK = fp[pat + 1];
          while (loopK >= 0 && R(loopK) && guard++ < 1e6) {
            const loop = R(loopK); const lpp = ptrs(loop); const first = lpp[pat + 1];
            let ck = first; const poly = []; let ok = true; let n = 0;
            while (ck >= 0 && R(ck) && n++ < 10000) {
              const ce = R(ck); const cp = ptrs(ce); const edge = R(cp[pat + 3]); const sense = bools(ce)[0];
              if (!edge) { ok = false; break; }
              const ep = ptrs(edge); const curve = R(ep[pat + 3]);
              const vS = vertexPoint(ep[pat]), vE = vertexPoint(ep[pat + 1]);
              if (curve && curve.name.endsWith("ellipse-curve")) {
                curved = true; const v = vecs(curve); const ratio = (curve.data.filter(t => t[0] === T.DOUBLE)[curve.sat ? 9 : 0] || [0, 1])[1] || 1;
                if (v.length >= 3) { const [c0, nn, maj] = v; const minr = cross(norm(nn), maj).map(x => x * ratio); for (let a = 0; a < 24; a++) { const t = a / 24 * 2 * Math.PI; pts.push([c0[0] + Math.cos(t) * maj[0] + Math.sin(t) * minr[0], c0[1] + Math.cos(t) * maj[1] + Math.sin(t) * minr[1], c0[2] + Math.cos(t) * maj[2] + Math.sin(t) * minr[2]]); } }
              } else if (curve && !curve.name.endsWith("straight-curve")) curved = true;
              const p = sense ? vE : vS; if (!p) { ok = false; break; }
              poly.push(p); if (vS) pts.push(vS); if (vE) pts.push(vE);
              ck = cp[pat]; if (ck === first) break;
            }
            if (ok && planar && poly.length >= 3) faces.push(poly);
            loopK = lpp[pat];
          }
          faceK = fp[pat];
        }
        shellK = sp[pat];
      }
      lumpK = lp[pat];
    }
    let polys = faces;
    if (curved && pts.length >= 4) polys = hull3(pts);
    if (M) polys = polys.map(f => f.map(p => xf(M, p)));
    if (polys.length) out.push(polys);
  });
  return out;
}

/* 3D convex hull (incremental), for bodies with curved faces such as round piles */
function hull3(P) {
  const uniq = []; const seen = new Set();
  for (const p of P) { const k = p.map(x => Math.round(x * 10)).join(","); if (!seen.has(k)) { seen.add(k); uniq.push(p); } }
  P = uniq; if (P.length < 4) return [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1;
  for (let i = 1; i < P.length; i++) if (Math.hypot(...sub(P[i], P[i0])) > 1e-6) { i1 = i; break; }
  if (i1 < 0) return [];
  for (let i = 1; i < P.length; i++) { const c = cross(sub(P[i1], P[i0]), sub(P[i], P[i0])); if (Math.hypot(...c) > 1e-6) { i2 = i; break; } }
  if (i2 < 0) return [];
  const n0 = cross(sub(P[i1], P[i0]), sub(P[i2], P[i0]));
  for (let i = 1; i < P.length; i++) if (Math.abs(dot(n0, sub(P[i], P[i0]))) > 1e-6 * Math.hypot(...n0)) { i3 = i; break; }
  if (i3 < 0) return [];
  let faces = [];
  const mk = (a, b, c) => { const n = cross(sub(P[b], P[a]), sub(P[c], P[a])); return { v: [a, b, c], n, d: dot(n, P[a]) }; };
  const cen = [0, 1, 2].map(k => (P[i0][k] + P[i1][k] + P[i2][k] + P[i3][k]) / 4);
  const add = (a, b, c) => { let f = mk(a, b, c); if (dot(f.n, cen) - f.d > 0) f = mk(a, c, b); faces.push(f); };
  add(i0, i1, i2); add(i0, i1, i3); add(i0, i2, i3); add(i1, i2, i3);
  for (let i = 0; i < P.length; i++) {
    if (i === i0 || i === i1 || i === i2 || i === i3) continue;
    const vis = faces.filter(f => dot(f.n, P[i]) - f.d > 1e-6 * Math.hypot(...f.n));
    if (!vis.length) continue;
    const edges = new Map();
    for (const f of vis) for (let k = 0; k < 3; k++) { const a = f.v[k], b = f.v[(k + 1) % 3]; const key = b + "," + a; if (edges.has(key)) edges.delete(key); else edges.set(a + "," + b, [a, b]); }
    faces = faces.filter(f => !vis.includes(f));
    for (const [a, b] of edges.values()) { faces.push(mk(a, b, i)); }
  }
  return faces.map(f => f.v.map(k => P[k]));
}

/* ---------------- load model ---------------- */
function loadModel(input) {
  const dx = readDxf(input);
  const items = []; const warn = { sat: 0, fail: 0, noData: 0 };
  const visit = (ents, M, top, depth) => {
    if (depth > 12) return;
    for (const e of ents) {
      const layer = tag(e, 8, "0");
      if (e.type === "3DSOLID" || e.type === "BODY" || e.type === "REGION") {
        if (e.type === "REGION") continue;
        let acis = null;
        try {
          const h = (tag(e, 5, "") || "").toUpperCase();
          if (dx.acds[h]) acis = parseSab(hexToBytes(dx.acds[h]));
          else {
            const sat = e.tags.filter(([c]) => c === 1 || c === 3).map(t => t[1]);
            if (sat.length > 2) { acis = parseSat(decodeSat(sat)); warn.sat++; }
          }
          if (!acis) { warn.noData++; continue; }
          for (const polys of bodiesFromAcis(acis)) {
            const P = M ? polys.map(f => f.map(p => xf(M, p))) : polys;
            items.push({ layer: layer === "0" && top ? top.layer : layer, block: top ? top.name : null, insH: top ? top.h : null, polys: P });
          }
        } catch (err) { warn.fail++; }
      } else if (e.type === "INSERT") {
        const name = tag(e, 2, ""); const b = dx.blocks[name];
        if (!b || /^A\$CSECTION/i.test(name) || name.startsWith("*")) continue;
        const m = insertMatrix(e, b); const M2 = M ? mul(m, M) : m;
        visit(b.ents, M2, top || { name, layer, h: tag(e, 5, "") }, depth + 1);
      }
    }
  };
  visit(dx.model, null, null, 0);
  items.forEach((it, k) => { it.idx = k; bbox(it); });
  return { items, warn };
}
function bbox(it) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const f of it.polys) for (const p of f) for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
  it.mn = mn; it.mx = mx;
}

/* ---------------- classification + IDs (ARM naming: G23 = girder 200x300, S12 = slab 120) ---------------- */
const r5 = x => Math.round(x / 5) * 5;
const code = x => { x = r5(x); return x % 100 === 0 ? String(x / 100) : String(Math.round(x / 10)); };
const TYPE_INFO = {
  K: { name: "Kolom", layer: "SS00G5", text: "TEXT KOLOM" }, W: { name: "Dinding", layer: "WALL", text: "TEXT KOLOM" },
  G: { name: "Balok induk", layer: "SS00G3", text: "TEXT GIRDER" }, B: { name: "Balok anak", layer: "SS00G3", text: "TEXT BEAM" },
  FG: { name: "Sloof induk", layer: "SS00G3", text: "TEXT GIRDER" }, FB: { name: "Sloof anak", layer: "SS00G3", text: "TEXT BEAM" },
  RB: { name: "Balok atap", layer: "SS00G3", text: "TEXT BEAM" },
  S: { name: "Pelat", layer: "SLAB", text: "TEXT" }, FS: { name: "Pelat lantai dasar", layer: "SLAB", text: "TEXT" },
  P: { name: "Pilecap", layer: "Pilecap", text: "TEXT PILECAP" }, TP: { name: "Tiang", layer: "Pilecap", text: "TEXT PILECAP" },
  TG: { name: "Tangga", layer: "2", text: "TEXT" }, ST: { name: "Baja / lain", layer: "6", text: "TEXT" },
};
function classify(model, opt = {}) {
  const items = model.items; const ground = opt.ground ?? 0;
  const cols = [];
  for (const it of items) {
    const dx = it.mx[0] - it.mn[0], dy = it.mx[1] - it.mn[1], dz = it.mx[2] - it.mn[2];
    const L = (it.layer || "").toUpperCase(); const b = Math.min(dx, dy), h = Math.max(dx, dy);
    let t, sec;
    if (/PIL(E|ING)$|^PILING|TIANG/.test(L) && !/CAP/.test(L)) { t = "TP"; sec = `D${r5(b)}`; }
    else if (/PILECAP|PILE CAP|PONDASI|FOOT/.test(L)) { t = "P"; sec = `${r5(dx)}x${r5(dy)}x${r5(dz)}`; }
    else if (/WALL|DINDING|SW/.test(L)) { t = "W"; sec = `${r5(b)}`; }
    else if (/^(2|STAIR|TANGGA)/.test(L)) { t = "TG"; sec = "-"; }
    else if (/^(5|6)$|STEEL|BAJA|ROOF|ATAP|GORDING/.test(L)) { t = "ST"; sec = `${r5(b)}x${r5(dz)}`; }
    else if (/SLAB|PELAT/.test(L) || (dz <= 200 && b > 500)) { t = it.mx[2] <= ground + 300 ? "FS" : "S"; sec = `${r5(dz)}`; }
    else if (dz > 1.5 * h) { t = "K"; sec = `${r5(b)}x${r5(h)}`; }
    else { t = it.mx[2] <= ground + 100 ? "FB" : "B"; sec = `${r5(b)}x${r5(dz)}`; }
    it.type = t; it.sec = sec;
    if (t === "K" || t === "W") cols.push(it);
  }
  // girder = a beam whose end sits on a column or wall; roof beams = on the highest slab level
  const topZ = Math.max(...items.filter(i => i.type === "S").map(i => i.mx[2]), -Infinity);
  const touch = (a, p, tol) => p[0] >= a.mn[0] - tol && p[0] <= a.mx[0] + tol && p[1] >= a.mn[1] - tol && p[1] <= a.mx[1] + tol && p[2] >= a.mn[2] - tol && p[2] <= a.mx[2] + tol;
  for (const it of items) {
    if (it.type !== "B" && it.type !== "FB") continue;
    const alongX = it.mx[0] - it.mn[0] >= it.mx[1] - it.mn[1];
    const cy = (it.mn[1] + it.mx[1]) / 2, cx = (it.mn[0] + it.mx[0]) / 2, z = (it.mn[2] + it.mx[2]) / 2;
    const ends = alongX ? [[it.mn[0], cy, z], [it.mx[0], cy, z]] : [[cx, it.mn[1], z], [cx, it.mx[1], z]];
    const onCol = ends.some(p => cols.some(c => touch(c, p, 60)));
    if (onCol) it.type = it.type === "FB" ? "FG" : "G";
    if (it.type === "B" && Math.abs(it.mx[2] - topZ) < 200 && topZ > 0) it.type = "RB";
    if (it.type === "G" && Math.abs(it.mx[2] - topZ) < 200 && topZ > 0) it.type = "RB";
  }
  for (const it of items) it.id = autoId(it);
  return items;
}
function autoId(it) {
  const t = it.type;
  if (t === "P") { const b = (it.block || "").replace(/-3D$/i, ""); return b && !/^A\$|^\*/.test(b) ? b : "P"; }
  if (t === "S" || t === "FS") return t + code(+it.sec);
  if (t === "W") return "W" + Math.round(+it.sec / 10);
  if (t === "TP" || t === "TG" || t === "ST") return "";
  const [b, h] = it.sec.split("x").map(Number);
  return t + code(b) + code(h);
}

/* ---------------- levels ---------------- */
function detectLevels(items) {
  const zs = items.filter(i => i.type === "S" || i.type === "FS").map(i => i.mx[2]).sort((a, b) => a - b);
  const area = new Map();
  for (const i of items) if (i.type === "S" || i.type === "FS") { const z = Math.round(i.mx[2] / 10) * 10; area.set(z, (area.get(z) || 0) + (i.mx[0] - i.mn[0]) * (i.mx[1] - i.mn[1])); }
  const tot = [...area.values()].reduce((a, b) => a + b, 0);
  let cl = [];
  for (const [z, a] of [...area.entries()].sort((a, b) => a[0] - b[0])) {
    const last = cl[cl.length - 1];
    if (last && z - last.zmax <= 700) { last.zmax = z; last.a += a; if (a > last.best) { last.best = a; last.z = z; } }
    else cl.push({ z, zmax: z, a, best: a });
  }
  cl = cl.filter(c => c.a > tot * 0.015);
  const lv = cl.map((c, k) => ({ z: c.z, name: k === cl.length - 1 && cl.length > 1 ? "DAK ATAP" : `LANTAI ${k + 1}` }));
  const lowest = Math.min(...items.filter(i => i.type === "P").map(i => i.mn[2]), Infinity);
  const topP = Math.max(...items.filter(i => i.type === "P").map(i => i.mx[2]), -Infinity);
  if (isFinite(topP) && (!lv.length || topP < lv[0].z - 300)) lv.unshift({ z: topP, name: "ToP" });
  return lv;
}

/* ---------------- section cutting ---------------- */
// cut = {a:[x,y], b:[x,y], depth, flip}. u along a->b, w = depth behind the cut (view direction), z up.
function frame(cut) {
  const d = norm([cut.b[0] - cut.a[0], cut.b[1] - cut.a[1], 0]); let n = [-d[1], d[0], 0]; if (cut.flip) n = [-n[0], -n[1], 0];
  const L = Math.hypot(cut.b[0] - cut.a[0], cut.b[1] - cut.a[1]);
  return { d, n, L, U: p => (p[0] - cut.a[0]) * d[0] + (p[1] - cut.a[1]) * d[1], W: p => (p[0] - cut.a[0]) * n[0] + (p[1] - cut.a[1]) * n[1] };
}
function uwRange(it, F) {
  const c = [[it.mn[0], it.mn[1]], [it.mx[0], it.mn[1]], [it.mx[0], it.mx[1]], [it.mn[0], it.mx[1]]];
  const us = c.map(p => F.U(p)), ws = c.map(p => F.W(p));
  return [Math.min(...us), Math.max(...us), Math.min(...ws), Math.max(...ws)];
}
function chain(segs) {
  const key = p => Math.round(p[0] * 2) + "," + Math.round(p[1] * 2);
  const adj = new Map(); segs.forEach((s, k) => { for (const e of [0, 1]) { const q = key(s[e]); if (!adj.has(q)) adj.set(q, []); adj.get(q).push(k); } });
  const used = new Array(segs.length).fill(false); const loops = [];
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue; used[s0] = true; const loop = [segs[s0][0], segs[s0][1]];
    for (let g = 0; g < 10000; g++) {
      const end = key(loop[loop.length - 1]); const nx = (adj.get(end) || []).find(k => !used[k]);
      if (nx === undefined) break; used[nx] = true; const s = segs[nx];
      loop.push(key(s[0]) === end ? s[1] : s[0]);
      if (key(loop[loop.length - 1]) === key(loop[0])) break;
    }
    if (loop.length >= 4 && key(loop[loop.length - 1]) === key(loop[0])) { loop.pop(); loops.push(simplify(loop)); }
  }
  return loops.filter(l => l.length >= 3 && Math.abs(area2(l)) > 100);
}
function area2(l) { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function simplify(l) { // drop collinear points
  const out = [];
  for (let i = 0; i < l.length; i++) { const p = l[(i - 1 + l.length) % l.length], c = l[i], n = l[(i + 1) % l.length]; const cr = (c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0]); if (Math.abs(cr) > 1e-3 * (Math.hypot(c[0] - p[0], c[1] - p[1]) * Math.hypot(n[0] - c[0], n[1] - c[1]) + 1e-9)) out.push(c); }
  return out;
}
function hull2(P) {
  P = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop(); return lo.concat(up);
}
function inPoly(p, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function clipSegment(p, q, polys) { // parts of segment p-q outside all polys
  const ts = [0, 1];
  for (const poly of polys) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const r = [q[0] - p[0], q[1] - p[1]], s = [b[0] - a[0], b[1] - a[1]]; const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - p[0]) * s[1] - (a[1] - p[1]) * s[0]) / den, u = ((a[0] - p[0]) * r[1] - (a[1] - p[1]) * r[0]) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
  }
  ts.sort((a, b) => a - b); const out = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i], t1 = ts[i + 1]; if (t1 - t0 < 1e-6) continue; const tm = (t0 + t1) / 2;
    const m = [p[0] + (q[0] - p[0]) * tm, p[1] + (q[1] - p[1]) * tm];
    if (polys.some(pl => inPoly(m, pl))) continue;
    const A = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0], B = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
    const last = out[out.length - 1]; if (last && Math.hypot(last[1][0] - A[0], last[1][1] - A[1]) < 1e-6) last[1] = B; else out.push([A, B]);
  }
  return out;
}
function section(items, cut) {
  const F = frame(cut); const cutParts = [], beyondParts = [];
  for (const it of items) {
    const [u0, u1, w0, w1] = uwRange(it, F);
    if (u1 < -1 || u0 > F.L + 1) continue;
    if (w0 < 0 && w1 > 0) {
      const segs = [];
      for (const f of it.polys) {
        const pts = [];
        for (let k = 0; k < f.length; k++) {
          const a = f[k], b = f[(k + 1) % f.length]; const da = F.W(a), db = F.W(b);
          if (Math.abs(da) < 1e-7) pts.push(a);
          if ((da < -1e-7 && db > 1e-7) || (db < -1e-7 && da > 1e-7)) { const t = da / (da - db); pts.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])]); }
        }
        if (pts.length >= 2) { const q = pts.map(p => [F.U(p), p[2]]); for (let k = 0; k + 1 < q.length; k += 1) if (q[k][0] !== q[k + 1][0] || q[k][1] !== q[k + 1][1]) segs.push([q[k], q[k + 1]]); }
      }
      const loops = chain(segs);
      if (loops.length) { cutParts.push({ it, loops }); continue; }
    }
    if (w0 >= -1 && w0 <= cut.depth) {
      const P = []; for (const f of it.polys) for (const p of f) P.push([F.U(p), p[2]]);
      const h = hull2(P); if (h.length >= 3) beyondParts.push({ it, hull: h, w: w0 });
    }
  }
  // clip beyond outlines: hidden behind the cut faces and behind nearer members
  const cutPolys = cutParts.flatMap(c => c.loops);
  beyondParts.sort((a, b) => a.w - b.w);
  const nearer = [];
  for (const bp of beyondParts) {
    const blockers = cutPolys.concat(nearer.filter(n => n.w < bp.w - 1).map(n => n.hull));
    const segs = [];
    for (let i = 0; i < bp.hull.length; i++) segs.push(...clipSegment(bp.hull[i], bp.hull[(i + 1) % bp.hull.length], blockers.filter(pl => overlaps(pl, bp.hull))));
    bp.segs = segs; nearer.push(bp);
  }
  return { F, cut, cutParts, beyondParts };
}
function overlaps(a, b) {
  const bb = p => [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))];
  const A = bb(a), B = bb(b); return A[0] < B[2] && B[0] < A[2] && A[1] < B[3] && B[1] < A[3];
}

/* ---------------- DXF writer (ARM format) ---------------- */
class DxfOut {
  constructor(tpl) { this.tpl = tpl; this.h = parseInt(tpl.handseed, 16); this.out = []; }
  nh() { return (this.h++).toString(16).toUpperCase(); }
  ent(type, layer, sub, body, extra) {
    const h = this.nh(); const t = [0, type, 5, h, 330, this.tpl.msp, 100, "AcDbEntity", 8, layer]; if (extra) t.push(...extra);
    if (sub) t.push(100, sub); t.push(...body); this.out.push(t); return h;
  }
  line(layer, p, q, extra) { this.ent("LINE", layer, "AcDbLine", [10, p[0], 20, p[1], 30, 0, 11, q[0], 21, q[1], 31, 0], extra); }
  pline(layer, pts, closed, extra, width) {
    const b = [90, pts.length, 70, closed ? 1 : 0]; if (width) b.push(43, width); for (const p of pts) b.push(10, p[0], 20, p[1]);
    this.ent("LWPOLYLINE", layer, "AcDbPolyline", b, extra);
  }
  text(layer, s, p, h, style, halign = 0, valign = 0) {
    const b = [10, p[0], 20, p[1], 30, 0, 40, h, 1, s, 41, 0.8, 7, style, 72, halign]; if (halign || valign) b.push(11, p[0], 21, p[1], 31, 0);
    b.push(100, "AcDbText", 73, valign); this.ent("TEXT", layer, "AcDbText", b);
  }
  mtext(layer, s, p, h, style, attach, reactor) {
    const h0 = this.nh(); const t = [0, "MTEXT", 5, h0]; if (reactor) t.push(102, "{ACAD_REACTORS", 330, reactor, 102, "}");
    t.push(330, this.tpl.msp, 100, "AcDbEntity", 8, layer, 100, "AcDbMText", 10, p[0], 20, p[1], 30, 0, 40, h, 41, 0, 46, 0, 71, attach, 72, 1, 1, s, 7, style, 73, 1, 44, 1);
    this.out.push(t); return h0;
  }
  leader(layer, pts, label, attach) { // leader with dot arrow and linked MTEXT, as in the office example
    const lh = this.nh(); const end = pts[pts.length - 1]; const dir = attach === 9 ? -1 : 1;
    const mh = this.mtext(layer, "\\A1;" + label, [end[0] + dir * 100, end[1] + 100], 180, "DIM 100", attach, lh);
    const t = [0, "LEADER", 5, lh, 330, this.tpl.msp, 100, "AcDbEntity", 8, layer, 100, "AcDbLeader", 3, "A3.1-100", 71, 1, 72, 0, 73, 0, 74, dir > 0 ? 1 : 0, 75, 0, 40, 180, 41, label.length * 180 * 0.75, 76, pts.length];
    for (const p of pts) t.push(10, p[0], 20, p[1], 30, 0);
    t.push(340, mh, 1001, "ACAD", 1000, "DSTYLE", 1002, "{", 1070, 341, 1005, this.tpl.dot, 1002, "}");
    this.out.push(t);
  }
  hatch(layer, loops, pattern, scale, color) {
    const P = HATCH_PATTERNS[pattern];
    const b = [10, 0, 20, 0, 30, 0, 210, 0, 220, 0, 230, 1, 2, pattern, 70, pattern === "SOLID" ? 1 : 0, 71, 0, 91, loops.length];
    for (const l of loops) { b.push(92, 3, 72, 0, 73, 1, 93, l.length); for (const p of l) b.push(10, p[0], 20, p[1]); b.push(97, 0); }
    b.push(75, 0, 76, 1);
    if (pattern !== "SOLID") { b.push(52, 0, 41, scale, 77, 0, 78, P.length); for (const pl of P) { b.push(53, pl[0], 43, pl[1] * scale, 44, pl[2] * scale, 45, pl[3] * scale, 46, pl[4] * scale, 79, pl[5].length); for (const d of pl[5]) b.push(49, d * scale); } }
    b.push(98, 0);
    this.ent("HATCH", layer, "AcDbHatch", b, color != null ? [62, color] : null);
  }
  insert(layer, name, p, attribs, scale = 1) {
    const ih = this.nh(); const t = [0, "INSERT", 5, ih, 330, this.tpl.msp, 100, "AcDbEntity", 8, layer, 100, "AcDbBlockReference"];
    if (attribs && attribs.length) t.push(66, 1); t.push(2, name, 10, p[0], 20, p[1], 30, 0); if (scale !== 1) t.push(41, scale, 42, scale, 43, scale);
    this.out.push(t);
    if (attribs && attribs.length) {
      for (const a of attribs) {
        const ap = [p[0] + a.dx * scale, p[1] + a.dy * scale];
        this.out.push([0, "ATTRIB", 5, this.nh(), 330, ih, 100, "AcDbEntity", 8, "0", 100, "AcDbText", 10, ap[0], 20, ap[1], 30, 0, 40, a.h * scale, 1, a.text, 7, "DIM 100", 41, 0.8, 72, 1, 11, ap[0], 21, ap[1], 31, 0, 100, "AcDbAttribute", 280, 0, 2, a.tag, 70, 0]);
      }
      this.out.push([0, "SEQEND", 5, this.nh(), 330, ih, 100, "AcDbEntity", 8, layer]);
    }
  }
  toString() {
    const fmt = v => typeof v === "number" ? (Number.isInteger(v) ? String(v) : (Math.round(v * 1e6) / 1e6).toString()) : v;
    const lines = [];
    for (const t of this.out) for (let i = 0; i < t.length; i += 2) { lines.push(String(t[i]).padStart(3, " "), fmt(t[i + 1])); }
    let s = this.tpl.text;
    const marker = "ENTITIES\r\n"; let at = s.indexOf("\n  2\nENTITIES\n"); const nl = "\n";
    at = s.indexOf("\n  0\nENDSEC", at + 1);
    s = s.slice(0, at + 1) + lines.join(nl) + nl + s.slice(at + 1);
    s = s.replace(/(\$HANDSEED\n\s*5\n)([0-9A-Fa-f]+)/, (m, a) => a + this.h.toString(16).toUpperCase());
    return s;
  }
}
// pattern lines: [angle, baseX, baseY, offX, offY, dashes] at scale 1 (from the office example)
const HATCH_PATTERNS = {
  ANSI31: [[45, 0, 0, -2.245064030267288, 2.245064030267288, []]],
  CONCRETE1: null, // filled from the template
};

function layoutSections(items, cuts, levels, opt = {}) {
  const res = []; let ox = 0; const gap = 9000;
  for (const cut of cuts) {
    const S = section(items, cut);
    const P = [...S.cutParts.flatMap(c => c.loops.flat()), ...S.beyondParts.flatMap(b => b.hull)];
    if (!P.length) { res.push({ S, ox, empty: true }); continue; }
    const umin = Math.min(...P.map(p => p[0])), umax = Math.max(...P.map(p => p[0]));
    const x0 = ox + 4600 - umin; // room for level marks at the left
    res.push({ S, ox: x0, umin, umax });
    ox = x0 + umax + gap;
  }
  return res;
}

function writeSectionsDxf(items, cuts, levels, tpl, opt = {}) {
  HATCH_PATTERNS.CONCRETE1 = tpl.concrete1;
  const D = new DxfOut(tpl); const lay = layoutSections(items, cuts, levels, opt);
  const zmin = Math.min(...items.map(i => i.mn[2])), zmax = Math.max(...items.map(i => i.mx[2]));
  for (const L of lay) {
    if (L.empty) continue;
    const { S, ox } = L; const X = p => [p[0] + ox, p[1]]; const cut = S.cut;
    const parts = S.cutParts; const um = L.umin, uM = L.umax;
    const zLo = Math.min(...parts.flatMap(c => c.loops.flat().map(p => p[1])), ...S.beyondParts.flatMap(b => b.hull.map(p => p[1])));
    const zHi = Math.max(...parts.flatMap(c => c.loops.flat().map(p => p[1])), ...S.beyondParts.flatMap(b => b.hull.map(p => p[1])));
    const texts = []; // placed label boxes for overlap checks
    const free = (x0, y0, x1, y1) => !texts.some(b => x0 < b[2] && b[0] < x1 && y0 < b[3] && b[1] < y1);
    // beyond (lines)
    for (const b of S.beyondParts) {
      const info = TYPE_INFO[b.it.type] || TYPE_INFO.ST;
      for (const [p, q] of b.segs) if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 5) D.line(info.layer, X(p), X(q));
    }
    // cut faces
    for (const c of parts) {
      const t = c.it.type; const info = TYPE_INFO[t] || TYPE_INFO.ST;
      for (const l of c.loops) {
        const pts = l.map(X); D.pline(info.layer, pts, true);
        if (t === "S" || t === "FS") D.hatch("SLAB", [pts], "CONCRETE1", 5, 8);
        else if (t === "W") D.hatch("WALL", [pts], "ANSI31", 10);
        else if (t === "K") D.hatch("WALL", [pts], "ANSI31", 10);
        else if (t === "P") D.hatch("Pilecap", [pts], "CONCRETE1", 10, 8);
        else if (["G", "B", "FG", "FB", "RB"].includes(t)) {
          const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); const w = Math.max(...xs) - Math.min(...xs);
          if (w < 1200) { D.line(info.layer, [Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]); D.line(info.layer, [Math.min(...xs), Math.max(...ys)], [Math.max(...xs), Math.min(...ys)]); }
        }
      }
    }
    // levels: dashed lines + marks at the left
    const xl = ox + um - 1639, xr = ox + uM + 1300;
    const lvs = levels.filter(l => l.z >= zLo - 300 && l.z <= zHi + 300);
    for (const l of lvs) {
      D.line("SS00GG", [xl, l.z], [xr, l.z]);
      D.line("STR-TXT_FL", [xl, l.z], [xl - 2544, l.z]); D.line("STR-TXT_FL", [xl - 543, l.z], [xl - 543, l.z + 169]);
      const tri = [[xl - 543, l.z], [xl - 543 - 105, l.z + 105], [xl - 543 + 105, l.z + 105]]; D.pline("STR-TXT_FL", tri, true); D.hatch("STR-ARSIR (HT)", [[tri[0], tri[2], [xl - 543, l.z + 105]]], "SOLID");
      D.text("TK", l.name, [xl - 2540, l.z + 67], 200, "DIM 150");
      D.text("TK", "SFL " + (l.z >= 0 ? "+" : "") + (l.z / 1000).toFixed(3), [xl - 2540, l.z - 267], 200, "DIM 150");
    }
    for (let k = 0; k + 1 < lvs.length; k++) dimV(D, xl + 500, lvs[k].z, lvs[k + 1].z);
    // grid lines from columns (cut or seen), merged within 400 mm
    const colU = [...parts, ...S.beyondParts.map(b => ({ it: b.it, w: b.w }))].filter(c => c.it.type === "K" && Math.min(c.it.mx[0] - c.it.mn[0], c.it.mx[1] - c.it.mn[1]) >= 150).map(c => { const pts = c.loops ? c.loops.flat() : S.beyondParts.find(b => b.it === c.it).hull; return (Math.min(...pts.map(p => p[0])) + Math.max(...pts.map(p => p[0]))) / 2; }).sort((a, b) => a - b);
    const grids = []; for (const u of colU) { const g = grids[grids.length - 1]; if (g && u - g.u1 < 600) { g.u1 = u; g.n++; g.s += u; } else grids.push({ u0: u, u1: u, n: 1, s: u }); }
    let gu = grids.map(g => g.s / g.n); if (cut.grids && cut.grids.length) gu = cut.grids.slice(); gu = gu.filter((u, k) => k === 0 || u - gu[k - 1] >= 900); S.gridU = gu;
    const yb = zLo - 2200; const names = cut.gridNames || [];
    gu.forEach((u, k) => {
      const x = ox + u; D.line("SS00GG", [x, yb + 420], [x, zHi + 600]);
      D.insert("SS00TB", "A$C67582C67", [x, yb], null, 1);
      D.text("GRID BULLET", names[k] || gridName(cut, k, gu.length), [x, yb - 150], 300, "JUDUL 100", 1);
    });
    for (let k = 0; k + 1 < gu.length; k++) dimH(D, ox + gu[k], ox + gu[k + 1], yb + 800);
    // labels
    const beamT = ["G", "B", "FG", "FB", "RB"];
    const labelled = new Set();
    for (const c of parts.slice().sort((a, b) => a.loops[0][0][0] - b.loops[0][0][0])) {
      const it = c.it, t = it.type, info = TYPE_INFO[t]; if (!it.id || !info) continue;
      const pts = c.loops.flat().map(X); const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
      const cx = (x0 + x1) / 2, w = it.id.length * 180 * 0.8 + 200;
      if (beamT.includes(t)) {
        if (x1 - x0 >= 1200) { // seen lengthwise: name inside the beam depth
          if (y1 - y0 >= 250) { D.mtext(info.text, it.id, [cx, (y0 + y1) / 2 - (y1 - y0) * 0.15], 180, "DIM 100", 5); texts.push([cx - w / 2, y0, cx + w / 2, y1]); }
          continue;
        }
        let placed = false;
        for (const drop of [300, 600, 900, 1200, 1500]) for (const dir of [1, -1]) {
          if (placed) break; const ey = y0 - drop; const ex = cx + dir * 150;
          const bx0 = dir > 0 ? ex : ex - w, bx1 = dir > 0 ? ex + w : ex;
          if (free(bx0, ey, bx1, ey + 330)) { D.leader(info.text, [[cx, y0], [cx, ey], [ex, ey]], it.id, dir > 0 ? 7 : 9); texts.push([bx0, ey, bx1, ey + 330]); placed = true; }
        }
      } else if (t === "S" || t === "FS") {
        if (x1 - x0 < 700) continue; const key = it.id + "@" + Math.round(y1 / 100); const lx = cx;
        if ([...labelled].some(k => k.startsWith(key + "|") && Math.abs(+k.split("|")[1] - lx) < 2500)) continue;
        labelled.add(key + "|" + lx);
        if (free(lx - 400, y1, lx + 400, y1 + 450)) { D.insert("TEXT", "TRIANGLE ELEV", [lx, y1], [{ tag: "EL", text: it.id, dx: 0, dy: 159, h: 200 }]); texts.push([lx - 400, y1, lx + 400, y1 + 450]); }
      } else if (t === "P") {
        const ex = x1 + 250, ey = y0 + 150; D.leader(info.text, [[x1, y0 + 300], [x1, ey], [ex, ey]], it.id, 7); texts.push([ex, ey, ex + w, ey + 330]);
      } else if (t === "W" || t === "K") {
        const ym = (y0 + y1) / 2; const ex = x1 + 300;
        if (free(ex, ym, ex + w, ym + 330)) { D.leader(info.text, [[x1, ym], [ex, ym]], it.id, 7); texts.push([ex, ym, ex + w, ym + 330]); }
      }
    }
    // columns seen behind the cut: label once per storey near the column, magenta
    const seenCols = S.beyondParts.filter(b => b.it.type === "K" && b.segs.length);
    for (const b of seenCols) {
      const it = b.it; if (!it.id) continue; const xs = b.hull.map(p => p[0] + ox), ys = b.hull.map(p => p[1]);
      const x1 = Math.max(...xs), ym = (Math.min(...ys) + Math.max(...ys)) / 2, w = it.id.length * 180 * 0.8 + 200;
      for (const dy of [0, -400, 400, -800, 800]) { const y = ym + dy; if (free(x1 + 150, y, x1 + 150 + w, y + 330)) { D.leader("TEXT KOLOM", [[x1, y], [x1 + 150, y]], it.id, 7); texts.push([x1 + 150, y, x1 + 150 + w, y + 330]); break; } }
    }
    // title
    const tx = ox + (um + uM) / 2;
    D.text("TEXT JUDUL", "%%UPOTONGAN " + (cut.name || ""), [tx, yb - 1300], 300, "JUDUL 100", 1);
    D.text("TEXT SKALA", "SKALA  1 : " + (opt.scale || 100), [tx, yb - 1750], 200, "DIM 100", 1);
  }
  return D.toString();
}
function gridName(cut, k, n) {
  const d = norm([cut.b[0] - cut.a[0], cut.b[1] - cut.a[1], 0]);
  if (Math.abs(d[0]) >= Math.abs(d[1])) return String(k + 1);
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ"; return L[k] || "G" + (k + 1);
}
function dimV(D, x, za, zb) {
  D.line("DIMENSION", [x, za], [x, zb], [62, 1]);
  D.insert("DIMENSION", "_Dot", [x, za], null, 70); D.insert("DIMENSION", "_Dot", [x, zb], null, 70);
  const t = String(Math.round(zb - za)); const m = (za + zb) / 2;
  D.ent("TEXT", "DIMENSION", "AcDbText", [10, x - 100, 20, m, 30, 0, 40, 200, 1, t, 41, 0.8, 50, 90, 7, "DIM 100", 72, 1, 11, x - 100, 21, m, 31, 0, 100, "AcDbText", 73, 0], [62, 7]);
}
function dimH(D, xa, xb, y) {
  D.line("DIMENSION", [xa, y], [xb, y], [62, 1]);
  D.insert("DIMENSION", "_Dot", [xa, y], null, 70); D.insert("DIMENSION", "_Dot", [xb, y], null, 70);
  D.ent("TEXT", "DIMENSION", "AcDbText", [10, (xa + xb) / 2, 20, y + 100, 30, 0, 40, 200, 1, String(Math.round(xb - xa)), 41, 0.8, 7, "DIM 100", 72, 1, 11, (xa + xb) / 2, 21, y + 100, 31, 0, 100, "AcDbText", 73, 0], [62, 7]);
}

const API = { sniff, readDxf, loadModel, classify, detectLevels, section, frame, writeSectionsDxf, TYPE_INFO, autoId, parseSab, bodiesFromAcis, hull3 };
if (typeof module !== "undefined" && module.exports) module.exports = API; else root.P3D = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
