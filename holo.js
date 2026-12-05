/* Holo body renderer — realistic CC0 MakeHuman body drawn as a hologram.
   Holo.create(hostEl, 'body.json') -> api { set(shape), highlight(map), labels(list), face(name), onPick } */
window.Holo = (function () {
  const b64 = (s, T) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new T(u.buffer) };
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix3 = x => x < .5 ? { min: (.5 - x) * 2, average: 1 - (.5 - x) * 2, max: 0 } : { min: 0, average: 1 - (x - .5) * 2, max: (x - .5) * 2 };
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  async function create(host, url, opts = {}) {
    const res = await fetch(url); if (!res.ok) throw new Error('body data ' + res.status);
    const D = await res.json();
    let nb = D.counts.body, nh = D.counts.hair, ne = D.counts.eye, NV = nb + nh + ne;
    let base = b64(D.base, Float32Array), tris = b64(D.tris, Uint16Array), edges = b64(D.edges, Uint16Array);
    let hairTris = b64(D.hairTris, Uint16Array), eyeTris = b64(D.eyeTris, Uint16Array), region = b64(D.region, Uint8Array);
    const REG = D.regions, RI = Object.fromEntries(REG.map((r, i) => [r, i]));
    const TG = {}; for (const k in D.targets) { const t = D.targets[k]; TG[k] = { i: b64(t.i, Uint16Array), d: b64(t.d, Int16Array) } }
    /* ---------- skeleton (19 bones, posed space) for exercise demos ---------- */
    const RIG = D.rig ? { bones: D.rig.bones, parent: D.rig.parent, piv: b64(D.rig.pivot, Float32Array) } : null;
    let WI = RIG ? Uint8Array.from(b64(D.rig.wi, Uint8Array)) : null, WW = RIG ? Float32Array.from(b64(D.rig.ww, Uint8Array), v => v / 255) : null;
    /* ---------- refine the abdomen mesh so the six-pack can be sculpted into real geometry ---------- */
    (function refine(names, levels) {
      for (let lv = 0; lv < levels; lv++) {
        const want = new Set(names.map(n => RI[n]).filter(v => v != null));
        const key = (a, b) => a < b ? a * 65536 + b : b * 65536 + a, mid = new Map(), newV = [];
        const split = t => want.has(region[tris[t]]) || want.has(region[tris[t+1]]) || want.has(region[tris[t+2]]);
        for (let t = 0; t < tris.length; t += 3) if (split(t)) for (const [a, b] of [[tris[t], tris[t+1]], [tris[t+1], tris[t+2]], [tris[t+2], tris[t]]]) { const k = key(a, b); if (!mid.has(k)) { mid.set(k, nb + newV.length); newV.push([a, b]) } }
        const m = newV.length; if (!m || nb + m + nh + ne > 65000) return;
        const sh = i => i >= nb ? i + m : i;
        // positions / regions
        const B = new Float32Array((NV + m) * 3); B.set(base.subarray(0, nb * 3));
        newV.forEach(([a, b], j) => { for (let c = 0; c < 3; c++) B[(nb + j) * 3 + c] = (base[a*3+c] + base[b*3+c]) / 2 });
        B.set(base.subarray(nb * 3), (nb + m) * 3);
        const Rg = new Uint8Array(nb + m); Rg.set(region.subarray(0, nb)); newV.forEach(([a, b], j) => { Rg[nb + j] = want.has(region[a]) ? region[a] : region[b] });
        // triangles (red-green refinement: no cracks at the border)
        const T = [];
        for (let t = 0; t < tris.length; t += 3) { const v = [tris[t], tris[t+1], tris[t+2]], e = [0, 1, 2].map(k => mid.get(key(v[k], v[(k+1)%3])));
          const n = e.filter(x => x != null).length;
          if (!n) T.push(v[0], v[1], v[2]);
          else if (n === 3) T.push(v[0], e[0], e[2], e[0], v[1], e[1], e[2], e[1], v[2], e[0], e[1], e[2]);
          else { // rotate so the first split edge is k
            for (let r = 0; r < 3; r++) { if (e[r] == null) continue; const a = v[r], b = v[(r+1)%3], c = v[(r+2)%3], m0 = e[r], m1 = e[(r+1)%3], m2 = e[(r+2)%3];
              if (n === 1) T.push(a, m0, c, m0, b, c);
              else if (m1 != null) T.push(a, m0, c, m0, b, m1, m0, m1, c);
              else if (m2 != null) continue;
              break } } }
        // the 2-split case where edges r and r+2 are split is handled when the loop reaches r+2 (then m1 is set)
        tris = Uint16Array.from(T);
        hairTris = hairTris.map(sh); eyeTris = eyeTris.map(sh);
        const E = []; for (let k = 0; k < edges.length; k += 2) { const a = edges[k], b = edges[k+1], q = mid.get(key(a, b)); if (q != null) E.push(sh(a), q, q, sh(b)); else E.push(sh(a), sh(b)) }
        edges = Uint16Array.from(E);
        for (const k in TG) { const t = TG[k], has = new Map(); for (let j = 0; j < t.i.length; j++) has.set(t.i[j], j);
          const I = [], Dd = []; for (let j = 0; j < t.i.length; j++) { I.push(sh(t.i[j])); Dd.push(t.d[j*3], t.d[j*3+1], t.d[j*3+2]) }
          newV.forEach(([a, b], j) => { const ja = has.get(a), jb = has.get(b); if (ja == null && jb == null) return; I.push(nb + j);
            for (let c = 0; c < 3; c++) Dd.push(Math.round(((ja != null ? t.d[ja*3+c] : 0) + (jb != null ? t.d[jb*3+c] : 0)) / 2)) });
          TG[k] = { i: Uint16Array.from(I), d: Int16Array.from(Dd) } }
        if (WI) { const wi = new Uint8Array((NV + m) * 3), ww = new Float32Array((NV + m) * 3);
          wi.set(WI.subarray(0, nb * 3)); ww.set(WW.subarray(0, nb * 3)); wi.set(WI.subarray(nb * 3), (nb + m) * 3); ww.set(WW.subarray(nb * 3), (nb + m) * 3);
          newV.forEach(([a, b], j) => { const acc = {}; for (const v of [a, b]) for (let k = 0; k < 3; k++) { const bi = WI[v*3+k], w = WW[v*3+k] / 2; if (w > 0) acc[bi] = (acc[bi] || 0) + w }
            const top = Object.entries(acc).sort((x, y) => y[1] - x[1]).slice(0, 3), sm = top.reduce((q, e) => q + e[1], 0) || 1;
            top.forEach(([bi, w], k) => { wi[(nb + j) * 3 + k] = +bi; ww[(nb + j) * 3 + k] = w / sm }) });
          WI = wi; WW = ww }
        base = B; region = Rg; nb += m; NV += m;
      }
    })(['upper abs', 'middle abs', 'lower abs', 'obliques', 'hip flexors'], 2);

    /* ---------- three setup ---------- */
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); host.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, .05, 50);
    const grp = new THREE.Group(); scene.add(grp);

    /* ---------- shape solving ---------- */
    const cur = new Float32Array(NV * 3), tgt = new Float32Array(NV * 3);
    function solve(p, out) {
      out.set(base);
      const wv = mix3(cl(p.weight, 0, 1)), mv = mix3(cl(p.muscle, 0, 1));
      const add = (k, w) => { if (w < 1e-4 || !TG[k]) return; const t = TG[k], q = D.q * w; for (let j = 0; j < t.i.length; j++) { const v = t.i[j] * 3, o = j * 3; out[v] += t.d[o] * q; out[v + 1] += t.d[o + 1] * q; out[v + 2] += t.d[o + 2] * q } };
      for (const mu of ['min', 'average', 'max']) for (const we of ['min', 'average', 'max']) add(mu + '-' + we, mv[mu] * wv[we]);
      add('male', 1); add('belly', p.belly || 0); add('vshape', p.vshape || 0); add('pecs', p.pecs || 0);
      // extra girth for very high BMI (beyond the heaviest MakeHuman target): widen the trunk and limbs, not the head/hands/feet
      const G = cl(p.girth || 1, 1, 1.45) - 1;
      if (G > 1e-3) { let zc = 0, nz = 0; for (let i = 0; i < nb; i++) if (GV[i] > .97) { zc += out[i*3+2]; nz++ } zc /= nz || 1;
        for (let i = 0; i < NV; i++) { const w = i < nb ? GV[i] : .15, g = 1 + G * w; out[i*3] *= g; out[i*3+2] = zc + (out[i*3+2] - zc) * (1 + G * w * 1.12) } }
      // tape measurements: reshape the trunk and limbs so their circumferences match yours
      if (p.meas) applyMeasures(out, p.meas, cl(p.height || 1, .85, 1.2));
      // real six-pack: sculpt the abdominal wall (rectus blocks, linea alba, tendinous lines, obliques and V-lines) into the mesh
      const A = cl(p.abs != null ? p.abs : (p.def || 0), 0, 1); if (A > .02) sculptAbs(out, A);
      // stand on the floor
      let ymin = 1e9; for (let i = 0; i < nb; i++) ymin = Math.min(ymin, out[i * 3 + 1]);
      for (let i = 0; i < NV; i++) out[i * 3 + 1] -= ymin;
    }
    /* ---------- tape-measure fitting ---------- */
    const GRP = new Uint8Array(nb); // 0 torso, 1 leg, 2 arm, 3 neck, 4 head/hands/feet (fixed)
    { const LEG = ['quads', 'adductors', 'hamstrings', 'shins', 'calves', 'soleus'], ARM = ['biceps', 'triceps', 'inner forearm', 'outer forearm', 'front delts', 'side delts', 'rear delts'];
      for (let i = 0; i < nb; i++) { const r = REG[region[i]]; GRP[i] = r === 'head' || r === 'hands' || r === 'feet' ? 4 : r === 'neck' ? 3 : LEG.includes(r) ? 1 : ARM.includes(r) ? 2 : 0 } }
    function hullPerim(pts) {
      if (pts.length < 3) return 0; pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
      for (const q of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q) }
      for (let i = pts.length - 1; i >= 0; i--) { const q = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q) }
      const h = lo.slice(0, -1).concat(up.slice(0, -1)); let L = 0; for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; L += Math.hypot(a[0] - b[0], a[1] - b[1]) } return L }
    // circumference of the current mesh at height y for the given groups (side: 0 both, 1 left(+x), -1 right)
    function girthAt(out, y, groups, side) { const pts = []; for (let i = 0; i < nb; i++) { if (!groups.includes(GRP[i])) continue; const yy = out[i*3+1]; if (Math.abs(yy - y) > .013) continue; const x = out[i*3]; if (side && Math.sign(x) !== side) continue; pts.push([x, out[i*3+2]]) } return hullPerim(pts) }
    function applyMeasures(out, M, hs) {
      // landmark heights on the standing mesh (metres): measured where a tape normally goes
      let top = 0; for (let i = 0; i < nb; i++) if (out[i*3+1] > top) top = out[i*3+1]; const k = top / 1.668;
      const S = { neck: [1.425, [3], 0], chest: [1.255, [0], 0], waist: [1.0, [0], 0], hips: [.835, [0, 1], 0], thigh: [.70, [1], 1], calf: [.37, [1], 1], arm: [1.20, [2], 1], forearm: [1.02, [2], 1] };
      const r = {}, MW = M.w == null ? 1 : cl(M.w, 0, 1); if (MW < .01) return; for (const key in S) { const v = M[key]; if (!(v > 0)) continue; const [y, g, sd] = S[key]; let c = girthAt(out, y * k, g, sd);
        if (sd) c = (c + girthAt(out, y * k, g, -1)) / 2; if (c > .02) r[key] = 1 + (cl((v * .0254) / (c * hs), .7, 1.6) - 1) * MW }
      if (!Object.keys(r).length) return;
      const lerpK = (y, knots) => { knots = knots.filter(q => q[1] != null).sort((a, b) => a[0] - b[0]); if (!knots.length) return 1; if (y <= knots[0][0]) return knots[0][1]; if (y >= knots.at(-1)[0]) return knots.at(-1)[1];
        for (let i = 1; i < knots.length; i++) if (y <= knots[i][0]) { const [y0, a] = knots[i-1], [y1, b] = knots[i], t = (y - y0) / (y1 - y0); return a + (b - a) * t * t * (3 - 2 * t) } return 1 };
      const g = k2 => r[k2] ?? null, one = (y, v) => [y * k, v];
      const torso = [one(1.40, 1), one(1.255, g('chest') ?? (g('waist') != null ? 1 + (g('waist') - 1) * .35 : null)), one(1.0, g('waist')), one(.835, g('hips') ?? (g('waist') != null ? 1 + (g('waist') - 1) * .6 : null)), one(.72, g('hips'))];
      const leg = [one(.835, g('hips') ?? 1), one(.70, g('thigh')), one(.55, g('thigh') != null && g('calf') != null ? (g('thigh') + g('calf')) / 2 : g('thigh')), one(.37, g('calf')), one(.12, 1)];
      const arm = [one(1.36, 1), one(1.20, g('arm')), one(1.02, g('forearm')), one(.9, 1)];
      const ratio = new Float32Array(nb), cxA = new Float32Array(nb), czA = new Float32Array(nb);
      // axis centres: torso per 2 cm band, limbs per side per band
      const bins = new Map(), key = (gp, sd, b) => gp * 1e6 + (sd + 1) * 1e4 + b;
      for (let i = 0; i < nb; i++) { const gp = GRP[i]; if (gp === 4) continue; const sd = gp === 1 || gp === 2 ? Math.sign(out[i*3]) : 0, b = Math.round(out[i*3+1] / .02), kk = key(gp === 3 ? 0 : gp, sd, b);
        const e = bins.get(kk) || [0, 0, 0]; e[0] += out[i*3]; e[1] += out[i*3+2]; e[2]++; bins.set(kk, e) }
      for (let i = 0; i < nb; i++) { const gp = GRP[i], y = out[i*3+1]; if (gp === 4) { ratio[i] = 1; continue }
        ratio[i] = gp === 0 ? lerpK(y, torso) : gp === 1 ? lerpK(y, leg) : gp === 2 ? lerpK(y, arm) : (g('neck') ?? 1);
        const sd = gp === 1 || gp === 2 ? Math.sign(out[i*3]) : 0, e = bins.get(key(gp === 3 ? 0 : gp, sd, Math.round(y / .02))); cxA[i] = e[0] / e[2]; czA[i] = e[1] / e[2] }
      // smooth the scale field so there are no steps where regions meet
      const tmp = new Float32Array(nb), cnt = new Float32Array(nb);
      // smooth the scale factor AND the scaling axis over the surface, so limbs and trunk blend with no shelves or lumps
      const smooth = (F, iters, fixed) => { for (let it = 0; it < iters; it++) { tmp.set(F); cnt.fill(1); for (let e = 0; e < edges.length; e += 2) { const a = edges[e], b = edges[e+1]; if (a >= nb || b >= nb) continue; tmp[a] += F[b]; tmp[b] += F[a]; cnt[a]++; cnt[b]++ }
        for (let i = 0; i < nb; i++) F[i] = fixed && GRP[i] === 4 ? F[i] : tmp[i] / cnt[i] } };
      for (let i = 0; i < nb; i++) if (GRP[i] === 4) { cxA[i] = out[i*3]; czA[i] = out[i*3+2] }
      smooth(cxA, 40, false); smooth(czA, 40, false); smooth(ratio, 30, false);
      for (let i = 0; i < nb; i++) if (GRP[i] === 4) ratio[i] = 1 + (ratio[i] - 1) * .25;
      for (let i = 0; i < nb; i++) { const f = ratio[i]; if (Math.abs(f - 1) < 1e-4) continue; out[i*3] = cxA[i] + (out[i*3] - cxA[i]) * f; out[i*3+2] = czA[i] + (out[i*3+2] - czA[i]) * f }
    }
    function sculptAbs(out, A) {
      const isAb = r => r === RI['upper abs'] || r === RI['middle abs'] || r === RI['lower abs'];
      let y0 = 1e9, y1 = -1e9, hw = 0, zf = -1e9;
      for (let i = 0; i < nb; i++) if (isAb(region[i])) { const y = out[i*3+1]; if (y < y0) y0 = y; if (y > y1) y1 = y; const ax = Math.abs(out[i*3]); if (ax > hw) hw = ax; if (out[i*3+2] > zf) zf = out[i*3+2] }
      if (!(y1 > y0)) return;
      // normals of the current surface
      const N = new Float32Array(nb * 3);
      for (let k = 0; k < tris.length; k += 3) { const a = tris[k], b = tris[k+1], c = tris[k+2]; if (a >= nb || b >= nb || c >= nb) continue;
        const ux = out[b*3]-out[a*3], uy = out[b*3+1]-out[a*3+1], uz = out[b*3+2]-out[a*3+2], vx = out[c*3]-out[a*3], vy = out[c*3+1]-out[a*3+1], vz = out[c*3+2]-out[a*3+2];
        const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx; for (const v of [a, b, c]) { N[v*3] += nx; N[v*3+1] += ny; N[v*3+2] += nz } }
      const H = y1 - y0, top = y1 + H * .05, bot = y0 - H * .12, cw = hw * .86;
      const sm = (e0, e1, x) => { const t = cl((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t) };
      const g = (x, s) => Math.exp(-(x / s) * (x / s));
      for (let i = 0; i < nb; i++) {
        const y = out[i*3+1], x = out[i*3], ax = Math.abs(x), z = out[i*3+2];
        if (y < bot - .08 || y > top + .02 || ax > hw * 1.6 || z < zf - .16) continue;
        const nx = N[i*3], ny = N[i*3+1], nz = N[i*3+2], nl = Math.hypot(nx, ny, nz) || 1; if (nz / nl < .15) continue;
        const f = (y - y0) / H;                                   // 0 = bottom of abs, 1 = top
        let d = 0;
        // rectus abdominis: two raised columns either side of the midline, rounded at the edges
        const col = sm(.0, cw * .2, ax) * (1 - sm(cw * .78, cw * 1.02, ax)) * sm(-.1, .12, f) * (1 - sm(1.02, 1.12, f));
        // rows: each block bulges between the tendinous intersections
        const rows = [-.05, .3, .55, .78, 1.0]; let blk = 0;
        for (let k = 0; k < rows.length - 1; k++) { const a = rows[k], b = rows[k+1], m = (a + b) / 2, hh = (b - a) / 2; const u = (f - m) / hh; if (u > -1.15 && u < 1.15) blk = Math.max(blk, Math.cos(Math.min(1, Math.abs(u)) * 1.4) ) }
        const xm = Math.abs(ax - cw * .47) / (cw * .53); const dome = Math.cos(Math.min(1, xm) * 1.25);
        d += col * (.007 + .011 * blk * dome);
        // linea alba (centre groove) and tendinous intersections (horizontal grooves, slightly V-shaped)
        d -= .009 * g(ax, .01) * sm(-.15, .05, f) * (1 - sm(1.05, 1.15, f));
        for (const h of [.3, .55, .78]) d -= .0075 * g(f - h + ax * .25, .04) * (1 - sm(cw * .8, cw * 1.0, ax));
        // linea semilunaris: groove where the six-pack meets the obliques
        d -= .0065 * g(ax - cw * (.98 + .06 * Math.sin(f * 2.6)), .014) * sm(-.15, .1, f) * (1 - sm(.95, 1.1, f));
        // obliques bulge outside it, then the V-lines (inguinal) run down and in toward the pelvis
        d += .004 * sm(cw * 1.02, cw * 1.18, ax) * (1 - sm(hw * 1.35, hw * 1.55, ax)) * sm(-.25, 0, f) * (1 - sm(.7, .95, f));
        const vx = cw * 1.05 - (-f) * cw * 1.3; d -= .007 * g(ax - vx, .015) * sm(-.55, -.4, f) * (1 - sm(-.04, .08, f));
        // lower belly just above the V tucks in a little
        d -= .002 * g(f + .12, .1) * (1 - sm(cw * .9, cw * 1.2, ax));
        const k = d * A / nl; out[i*3] += nx * k; out[i*3+1] += ny * k * .3; out[i*3+2] += nz * k;
      }
    }
    const GW = new Float32Array(REG.length).fill(.85);
    for (const [r, w] of Object.entries({ head: .12, hands: .08, feet: .1, neck: .55, 'inner forearm': .45, 'outer forearm': .45, calves: .55, soleus: .55, shins: .45,
      'upper abs': 1, 'middle abs': 1, 'lower abs': 1, obliques: 1, 'lower back': 1, 'glute max': 1, 'glute medius': 1, 'hip flexors': 1, serratus: .95, adductors: .95, 'lower chest': .95 })) if (RI[r] != null) GW[RI[r]] = w;
    // per-vertex girth weights, smoothed across the surface so limbs widen without steps at region borders
    const GV = new Float32Array(nb); for (let i = 0; i < nb; i++) GV[i] = GW[region[i]];
    { const tmp = new Float32Array(nb), cnt = new Float32Array(nb); for (let it = 0; it < 30; it++) { tmp.set(GV); cnt.fill(1);
        for (let e = 0; e < edges.length; e += 2) { const a = edges[e], b = edges[e+1]; if (a >= nb || b >= nb) continue; tmp[a] += GV[b]; tmp[b] += GV[a]; cnt[a]++; cnt[b]++ }
        for (let i = 0; i < nb; i++) GV[i] = tmp[i] / cnt[i] } }
    solve({ weight: .5, muscle: .5 }, cur); tgt.set(cur);

    /* ---------- geometry ---------- */
    const posAttr = new THREE.BufferAttribute(cur, 3);
    const idx = new Uint16Array(tris.length + eyeTris.length); idx.set(tris); idx.set(eyeTris, tris.length);
    const bodyGeo = new THREE.BufferGeometry(); bodyGeo.setAttribute('position', posAttr); bodyGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    const hlArr = new Float32Array(NV * 3); const hlAttr = new THREE.BufferAttribute(hlArr, 3); bodyGeo.setAttribute('hl', hlAttr);
    bodyGeo.computeVertexNormals();

    const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 });
    const depthMesh = new THREE.Mesh(bodyGeo, depthMat); depthMesh.renderOrder = 0; grp.add(depthMesh);

    const shellMat = new THREE.ShaderMaterial({
      uniforms: { uBase: { value: new THREE.Color(0x56d8ff) }, uScan: { value: -1 }, uDim: { value: 0 }, uLit: { value: .4 } },
      vertexShader: `attribute vec3 hl;varying vec3 vN;varying vec3 vV;varying vec3 vH;varying float vY;void main(){vY=position.y;vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);vH=hl;gl_Position=projectionMatrix*mv;}`,
      fragmentShader: `uniform vec3 uBase;uniform float uScan;uniform float uDim;uniform float uLit;varying vec3 vN;varying vec3 vV;varying vec3 vH;varying float vY;void main(){float f=1.-abs(dot(normalize(vN),normalize(vV)));float rim=pow(f,2.4);float h=(vY-uScan)/.045;float sc=exp(-h*h)*.45+exp(-abs(h)*1.6)*.14;float m=clamp((vH.r+vH.g+vH.b)*1.5,0.,1.);float l=max(dot(normalize(vN),normalize(vec3(-.38,.62,.68))),0.);float sh=mix(1.,.45+.9*l*l,uLit);vec3 c=uBase*(.05+rim*1.0+pow(l,6.)*.28*uLit)*sh*(1.-uDim*(1.-m))+vH*(.24+.6*f)+vec3(.3,.72,1.)*sc*1.05;gl_FragColor=vec4(c,1.);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    const shell = new THREE.Mesh(bodyGeo, shellMat); shell.renderOrder = 1; grp.add(shell);

    // wireframe, dimmed where the mesh is dense (face, hands, feet)
    const lineGeo = new THREE.BufferGeometry(); lineGeo.setAttribute('position', posAttr); lineGeo.setIndex(new THREE.BufferAttribute(edges, 1));
    const lineCol = new Float32Array(NV * 3); const lineColAttr = new THREE.BufferAttribute(lineCol, 3); lineGeo.setAttribute('color', lineColAttr);
    const elen = new Float32Array(NV), ecnt = new Float32Array(NV);
    for (let e = 0; e < edges.length; e += 2) { const a = edges[e], b = edges[e + 1]; const d = Math.hypot(cur[a*3]-cur[b*3], cur[a*3+1]-cur[b*3+1], cur[a*3+2]-cur[b*3+2]); elen[a] += d; elen[b] += d; ecnt[a]++; ecnt[b]++ }
    const sorted = Array.from(elen).map((v, i) => ecnt[i] ? v / ecnt[i] : 0).filter(v => v > 0).sort((a, b) => a - b), med = sorted[sorted.length >> 1];
    const dens = new Float32Array(NV); for (let i = 0; i < NV; i++) dens[i] = ecnt[i] ? cl((elen[i] / ecnt[i]) / med, .18, 1) : 0;
    const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .5, depthWrite: false, blending: THREE.AdditiveBlending }));
    lines.renderOrder = 2; grp.add(lines);

    // adjacency for soft glows
    const adj = Array.from({ length: nb }, () => []);
    for (let e = 0; e < edges.length; e += 2) { const a = edges[e], b = edges[e + 1]; if (a < nb && b < nb) { adj[a].push(b); adj[b].push(a) } }

    /* ---------- surface dots (even, area weighted) ---------- */
    function sampler(T, count) {
      const nt = T.length / 3, cum = new Float32Array(nt); let s = 0;
      for (let t = 0; t < nt; t++) { const a = T[t*3]*3, b = T[t*3+1]*3, c = T[t*3+2]*3;
        const ux = cur[b]-cur[a], uy = cur[b+1]-cur[a+1], uz = cur[b+2]-cur[a+2], vx = cur[c]-cur[a], vy = cur[c+1]-cur[a+1], vz = cur[c+2]-cur[a+2];
        s += Math.hypot(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx) / 2; cum[t] = s }
      const tri = new Uint32Array(count), bu = new Float32Array(count), bv = new Float32Array(count);
      for (let k = 0; k < count; k++) { const r = rnd() * s; let lo = 0, hi = nt - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m } tri[k] = lo; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v } bu[k] = u; bv[k] = v }
      return { T, tri, bu, bv, count };
    }
    const ND = 22000, dotS = sampler(tris, ND);
    let headTop = 0; for (let i = 0; i < nb; i++) headTop = Math.max(headTop, cur[i*3+1]);
    const scalp = []; for (let t = 0; t < hairTris.length; t += 3) { const a = hairTris[t]*3, b = hairTris[t+1]*3, c = hairTris[t+2]*3; const y = (cur[a+1]+cur[b+1]+cur[c+1])/3, z = (cur[a+2]+cur[b+2]+cur[c+2])/3; if (y > headTop - .13 - (z < 0 ? .05 : 0)) scalp.push(hairTris[t], hairTris[t+1], hairTris[t+2]) }
    const NH = 3200, hairS = sampler(new Uint16Array(scalp), NH);
    const hairOff = new Float32Array(NH).map(() => rnd()), hairPh = new Float32Array(NH).map(() => rnd());
    const mkPts = (n, size, bright) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(n).map(() => rnd()), 1));
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uSize: { value: size }, uScale: { value: 400 }, uBright: { value: bright }, uScan: { value: -1 }, uLit: { value: .4 } },
        vertexShader: `attribute vec3 color;attribute float phase;uniform float uTime,uSize,uScale,uBright,uScan,uLit;varying vec3 vC;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vec3 n=normalize(normalMatrix*normal);float f=1.-abs(dot(n,normalize(-mv.xyz)));float tw=.55+.45*sin(uTime*1.6+phase*40.);float h=(position.y-uScan)/.05;float l=max(dot(n,normalize(vec3(-.38,.62,.68))),0.);vC=color*uBright*(.32+.95*f*f)*tw*mix(1.,.35+1.05*l*l,uLit)+vec3(.3,.75,1.)*exp(-h*h)*.65;gl_PointSize=uSize*uScale/-mv.z;gl_Position=projectionMatrix*mv;}`,
        fragmentShader: `varying vec3 vC;void main(){vec2 d=gl_PointCoord-.5;float a=smoothstep(.5,.1,length(d));gl_FragColor=vec4(vC*a,1.);}`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
      });
      const p = new THREE.Points(g, m); p.renderOrder = 3; return p;
    };
    const dots = mkPts(ND, .0105, 1), hair = mkPts(NH, .012, 1.15); hair.visible = false; grp.add(dots);
    let hairStyle = 'curly';
    const nrm = () => bodyGeo.attributes.normal.array;
    function placeSamples(S, pts, isHair) {
      const P = pts.geometry.attributes.position.array, Nn = pts.geometry.attributes.normal.array, N = nrm(), T = S.T;
      for (let k = 0; k < S.count; k++) {
        const t = S.tri[k], a = T[t*3]*3, b = T[t*3+1]*3, c = T[t*3+2]*3, u = S.bu[k], v = S.bv[k], w = 1 - u - v;
        let nx, ny, nz;
        if (isHair) { const ux = cur[b]-cur[a], uy = cur[b+1]-cur[a+1], uz = cur[b+2]-cur[a+2], vx = cur[c]-cur[a], vy = cur[c+1]-cur[a+1], vz = cur[c+2]-cur[a+2]; nx = uy*vz-uz*vy; ny = uz*vx-ux*vz; nz = ux*vy-uy*vx }
        else { nx = N[a]*w+N[b]*u+N[c]*v; ny = N[a+1]*w+N[b+1]*u+N[c+1]*v; nz = N[a+2]*w+N[b+2]*u+N[c+2]*v }
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        let x = cur[a]*w+cur[b]*u+cur[c]*v, y = cur[a+1]*w+cur[b+1]*u+cur[c+1]*v, z = cur[a+2]*w+cur[b+2]*u+cur[c+2]*v;
        if (isHair) { const curl = .5 + .5 * Math.sin(x*140) * Math.sin(y*150+1) * Math.sin(z*145+2); const o = hairStyle === 'curly' ? .006 + .03 * (.35*hairOff[k] + .65*curl) : .002 + .006 * hairOff[k]; if (nz < 0 && false) nx = -nx; x += nx*o; y += ny*o; z += nz*o }
        P[k*3] = x; P[k*3+1] = y; P[k*3+2] = z; Nn[k*3] = nx; Nn[k*3+1] = ny; Nn[k*3+2] = nz;
      }
      pts.geometry.attributes.position.needsUpdate = true; pts.geometry.attributes.normal.needsUpdate = true; pts.geometry.computeBoundingSphere();
    }

    /* ---------- colour ---------- */
    const BASE = [.33, .84, 1];
    function paint() {
      const C = dots.geometry.attributes.color.array, T = dotS.T;
      const wt = i => { if (!DIM) return 1; const h = i < nb ? hlArr[i*3] + hlArr[i*3+1] + hlArr[i*3+2] : 0; return 1 - DIM * (1 - Math.min(1, h * 1.5)) };
      for (let i = 0; i < NV; i++) { const d = dens[i] * .55 * wt(i), e = 1 + curv[i] * DEF * 2.2; lineCol[i*3] = BASE[0]*d*.55*e + hlArr[i*3]*d*.9; lineCol[i*3+1] = BASE[1]*d*.55*e + hlArr[i*3+1]*d*.9; lineCol[i*3+2] = BASE[2]*d*.55*e + hlArr[i*3+2]*d*.9 }
      for (let k = 0; k < ND; k++) { const t = dotS.tri[k], a = T[t*3]*3, e = (.85 + curv[a/3] * DEF * 1.6) * wt(a/3); C[k*3] = BASE[0]*e + hlArr[a]*1.3; C[k*3+1] = BASE[1]*e + hlArr[a+1]*1.3; C[k*3+2] = BASE[2]*e + hlArr[a+2]*1.3 }
      const HC = hair.geometry.attributes.color.array; for (let k = 0; k < NH; k++) { HC[k*3] = .45; HC[k*3+1] = .9; HC[k*3+2] = 1 }
      lineColAttr.needsUpdate = true; hlAttr.needsUpdate = true; dots.geometry.attributes.color.needsUpdate = true; hair.geometry.attributes.color.needsUpdate = true;
    }
    const curv = new Float32Array(NV); let DEF = 0;
    function computeCurv() { const N = nrm(); curv.fill(0); if (DEF < .02) return;
      for (let i = 0; i < nb; i++) { const A = adj[i]; if (!A.length) continue; let x = 0, y = 0, z = 0; let L2 = 0; for (const j of A) { x += cur[j*3]; y += cur[j*3+1]; z += cur[j*3+2]; L2 += (cur[j*3]-cur[i*3])**2 + (cur[j*3+1]-cur[i*3+1])**2 + (cur[j*3+2]-cur[i*3+2])**2 } L2 /= A.length; x = x/A.length - cur[i*3]; y = y/A.length - cur[i*3+1]; z = z/A.length - cur[i*3+2];
        const r = REG[region[i]]; if (r === 'head' || r === 'hands' || r === 'feet') continue;
        curv[i] = Math.max(0, (x*N[i*3] + y*N[i*3+1] + z*N[i*3+2]) / (L2 * 4.5 + 1e-7)) }
      // outlines where muscle groups meet
      const skip = new Set([RI.head, RI.hands, RI.feet, RI.neck]);
      
      // six-pack grid
      let y0 = 1e9, y1 = -1e9, hw = 0; for (let i = 0; i < nb; i++) if (region[i] === RI['upper abs'] || region[i] === RI['middle abs'] || region[i] === RI['lower abs']) { const y = cur[i*3+1]; y0 = Math.min(y0, y); y1 = Math.max(y1, y); hw = Math.max(hw, Math.abs(cur[i*3])) }
      const b = new Float32Array(nb); for (let i = 0; i < nb; i++) { let s = curv[i]*2, n = 2; for (const j of adj[i]) { s += curv[j]; n++ } b[i] = Math.min(1, s/n*1.3) } curv.set(b) }
    let HL = {};
    let SMOOTH = 4;
    let DIM = 0;
    function applyHL() {
      const raw = new Float32Array(nb * 3);
      for (let i = 0; i < nb; i++) { const h = HL[REG[region[i]]]; if (h) { raw[i*3] = h[0]*h[3]; raw[i*3+1] = h[1]*h[3]; raw[i*3+2] = h[2]*h[3] } }
      let a = raw, b = new Float32Array(nb * 3);
      for (let it = 0; it < SMOOTH; it++) { for (let i = 0; i < nb; i++) { let x = a[i*3]*2, y = a[i*3+1]*2, z = a[i*3+2]*2, n = 2; for (const j of adj[i]) { x += a[j*3]; y += a[j*3+1]; z += a[j*3+2]; n++ } b[i*3] = x/n; b[i*3+1] = y/n; b[i*3+2] = z/n } [a, b] = [b, a] }
      hlArr.fill(0); hlArr.set(a); paint();
    }

    /* ---------- anatomy lines (abs, pecs, V) drawn on the surface when lean ---------- */
    const defMat = new THREE.LineBasicMaterial({ color: 0xbff4ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const defGrp = new THREE.Group(); defGrp.renderOrder = 4; grp.add(defGrp);
    const rayL = new THREE.Raycaster();
    function buildDef() {
      while (defGrp.children.length) { const c = defGrp.children.pop(); c.geometry.dispose() }
      defMat.opacity = 0; return;
      const st = r => { let y0 = 1e9, y1 = -1e9, hw = 0; for (let i = 0; i < nb; i++) if (r.includes(region[i])) { y0 = Math.min(y0, cur[i*3+1]); y1 = Math.max(y1, cur[i*3+1]); hw = Math.max(hw, Math.abs(cur[i*3])) } return { y0, y1, hw } };
      const A = st([RI['upper abs'], RI['middle abs'], RI['lower abs']]), Ch = st([RI['middle chest'], RI['lower chest']]);
      if (!(A.y1 > A.y0)) return;
      const ry = grp.rotation.y, sc = grp.scale.x; grp.rotation.y = 0; grp.scale.setScalar(1); grp.updateMatrixWorld(true);
      const hit = (x, y) => { rayL.set(new THREE.Vector3(x, y, 1.5), new THREE.Vector3(0, 0, -1)); const h = rayL.intersectObject(depthMesh)[0]; return h ? new THREE.Vector3(h.point.x, h.point.y, h.point.z + .0035) : null };
      const path = (fn, n = 24) => { const pts = []; for (let k = 0; k <= n; k++) { const q = fn(k / n), p = hit(q[0], q[1]); if (p) pts.push(p) } if (pts.length > 2) defGrp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), defMat)) };
      const yt = Ch.y0 + .01, yb = A.y0 + (yt - A.y0) * .3, H = yt - yb, hw = A.hw * .7;
      path(t => [0, yb + H * t]);                                          // centre line
      for (const f of [.3, .55, .78]) path(t => { const x = (t - .5) * 2 * hw * .8; return [x, yb + H * f - Math.abs(x) * .12] }, 16); // ab crossings
      for (const sx of [-1, 1]) {
        path(t => [sx * hw * (.85 + .1 * Math.sin(t * 3.1)), yb + H * (.05 + .95 * t)]);              // outer ab edge
        path(t => [sx * (.015 + t * Ch.hw * .78), yt + .012 + Math.pow(t, 1.6) * .05], 20);      // lower pec line
        path(t => [sx * (hw * 1.15 - t * (hw * 1.15 - .035)), yb + .03 - t * .11], 16);               // V line
      }
      grp.rotation.y = ry; grp.scale.setScalar(sc); grp.updateMatrixWorld(true);
    }

    /* ---------- scenery ---------- */
    const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'), r = g.createRadialGradient(16,16,0,16,16,16); r.addColorStop(0,'rgba(255,255,255,1)'); r.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0,0,32,32); return new THREE.CanvasTexture(c) })();
    const NDust = 260, dustG = new THREE.BufferGeometry(), dustP = new Float32Array(NDust * 3);
    for (let i = 0; i < NDust; i++) { const a = rnd()*6.283, r = .25 + rnd()*1.1; dustP[i*3] = Math.cos(a)*r; dustP[i*3+1] = rnd()*2.3; dustP[i*3+2] = Math.sin(a)*r }
    dustG.setAttribute('position', new THREE.BufferAttribute(dustP, 3));
    const dust = new THREE.Points(dustG, new THREE.PointsMaterial({ size: .012, map: dotTex, color: 0x9fdcff, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending })); scene.add(dust);
    const ped = new THREE.Group(); ped.visible = false;
    const circ = (r, n) => Array.from({ length: n }, (_, k) => new THREE.Vector3(Math.cos(k/(n-1)*6.2832)*r, 0, Math.sin(k/(n-1)*6.2832)*r));
    for (const [r, o] of [[.3, .5], [.4, .35], [.5, .25], [.58, .5]]) ped.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(circ(r, 129)), new THREE.LineBasicMaterial({ color: 0x8fd8ff, transparent: true, opacity: o * .6 })));
    ped.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(circ(.62, 121)), new THREE.PointsMaterial({ color: 0x9fe6ff, size: .014, map: dotTex, transparent: true, opacity: .8, depthWrite: false })));
    const glow = new THREE.Mesh(new THREE.CircleGeometry(.6, 64), new THREE.MeshBasicMaterial({ color: 0x2a6fa8, transparent: true, opacity: .12, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.rotation.x = -Math.PI / 2; ped.add(glow);

    /* ---------- labels overlay ---------- */
    const ov = document.createElement('div'); ov.className = 'holo-ov'; host.appendChild(ov);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'holo-svg'); ov.appendChild(svg);
    let LB = [];
    const anchors = {};
    function computeAnchors() { // for each region, a surface point on its left half and its right half
      const N = nrm();
      for (const side of [-1, 1]) { const sum = {};
        for (let i = 0; i < nb; i++) { const x = cur[i*3]; if (x * side < -.004) continue; const r = region[i]; const s = sum[r] || (sum[r] = [0, 0, 0, 0]); s[0] += x; s[1] += cur[i*3+1]; s[2] += cur[i*3+2]; s[3]++ }
        for (const r in sum) { const s = sum[r], cx = s[0]/s[3], cy = s[1]/s[3], cz = s[2]/s[3]; let best = -1, bd = 1e9;
          for (let i = 0; i < nb; i++) { if (region[i] != r || cur[i*3] * side < -.004) continue; const d = (cur[i*3]-cx)**2 + (cur[i*3+1]-cy)**2 + ((cur[i*3+2]-cz)*.25)**2 - Math.abs(N[i*3+2])*.002; if (d < bd) { bd = d; best = i } }
          (anchors[REG[r]] || (anchors[REG[r]] = {}))[side] = best } }
    }
    function setLabels(list) {
      LB = list.map(l => ({ ...l })); ov.querySelectorAll('.holo-lb').forEach(e => e.remove()); svg.innerHTML = '';
      for (const l of LB) { const d = document.createElement('div'); d.className = 'holo-lb'; d.innerHTML = '<i></i><span></span><b></b>'; d.querySelector('i').style.background = l.color; d.querySelector('span').textContent = l.text; d.querySelector('b').textContent = l.tag || ''; d.querySelector('b').style.color = l.color; if (!l.tag) d.querySelector('b').remove(); d.onclick = ev => { ev.stopPropagation(); if (api.onLabel) api.onLabel(l.region) }; ov.appendChild(d); l.el = d;
        l.line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); l.line.setAttribute('stroke', l.color); svg.appendChild(l.line);
        l.dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); l.dot.setAttribute('r', '3.5'); l.dot.setAttribute('stroke', l.color); svg.appendChild(l.dot) }
    }
    const v3 = new THREE.Vector3(), n3 = new THREE.Vector3();
    function layoutLabels(W, H) {
      if (!LB.length) return;
      const N = nrm(), items = [];
      LB.forEach((l, li) => { const A = anchors[l.region] || {}; let pick = null;
        for (const side of [-1, 1]) { const i = A[side]; if (i == null || i < 0) continue;
          v3.set(cur[i*3], cur[i*3+1], cur[i*3+2]); grp.localToWorld(v3); n3.set(N[i*3], N[i*3+1], N[i*3+2]).transformDirection(grp.matrixWorld);
          const facing = n3.dot(new THREE.Vector3().subVectors(cam.position, v3).normalize()); v3.project(cam);
          const c = { sx: (v3.x * .5 + .5) * W, sy: (-v3.y * .5 + .5) * H, facing };
          if (!pick || (c.facing > .02) !== (pick.facing > .02) ? (!pick || c.facing > pick.facing) : (li % 2 ? c.sx > pick.sx : c.sx < pick.sx)) pick = c }
        if (!pick) { l.el.style.opacity = 0; return }
        const { sx, sy, facing } = pick;
        if (l.hide && facing <= .02) { l.el.style.opacity = 0; l.line.style.opacity = 0; l.dot.style.opacity = 0; return }
        items.push({ l, sx, sy, vis: facing > -.05 }) });
      for (const side of [0, 1]) {
        const g = items.filter(o => (o.sx >= W / 2) == !!side).sort((a, b) => a.sy - b.sy);
        const gap = g.length > 9 ? 26 : 30; let y = 6; for (const o of g) { o.ly = Math.max(o.sy, y); y = o.ly + gap }
        const over = y - (H - 10); if (over > 0) for (const o of g) o.ly -= over;
        for (const o of g) { const e = o.l.el, w = e.offsetWidth; const lx = side ? Math.min(W - w - 6, Math.max(o.sx + 40, W * .62)) : Math.max(6, Math.min(o.sx - 40 - w, W * .38 - w));
          e.style.transform = `translate(${lx}px,${o.ly - 13}px)`; e.style.opacity = 1;
          const ex = side ? lx : lx + w; o.l.line.setAttribute('points', `${ex},${o.ly} ${(ex + o.sx) / 2},${o.ly} ${o.sx},${o.sy}`); o.l.line.style.opacity = .8;
          o.l.dot.setAttribute('cx', o.sx); o.l.dot.setAttribute('cy', o.sy); o.l.dot.style.opacity = 1 }
      }
    }

    /* ---------- interaction ---------- */
    const el = renderer.domElement; el.style.touchAction = 'pan-y';
    let yaw = .35, yawT = .35, yBase = .35, vel = 0, pitch = .08, pitchT = .08, sway = true, drag = null, userAt = -1e9, swayT0 = 0, H = 1.75, camDist = 4, camTY = .9, cDist = 4, cTY = .9, fDist = 0, fTY = 0, focusR = null, camInit = false, offY = 0;
    el.addEventListener('pointerdown', e => { drag = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: performance.now(), moved: false, mouse: e.pointerType === 'mouse' }; vel = 0; try { el.setPointerCapture(e.pointerId) } catch (_) {} });
    el.addEventListener('pointermove', e => { if (!drag) return; const now = performance.now(), dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(8, now - drag.t);
      if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 6) drag.moved = true;
      const d = dx * .011; yawT += d; vel = vel * .5 + (d / dt * 16) * .5;
      if (drag.mouse) pitchT = cl(pitchT + dy * .006, -.25, .55);
      drag.x = e.clientX; drag.y = e.clientY; drag.t = now; userAt = now });
    const end = e => { const d = drag; drag = null; userAt = performance.now(); if (d && performance.now() - d.t > 80) vel = 0; if (e && d && !d.moved && e.type === 'pointerup') pick(e) };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', () => { if (drag) end() });
    const ray = new THREE.Raycaster();
    function pick(e) { const b = el.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1), cam); const h = ray.intersectObject(depthMesh)[0]; if (h && h.face.a < nb && api.onPick) api.onPick(REG[region[h.face.a]]) }
    const ro = new ResizeObserver(() => fit()); ro.observe(host);
    function fit() { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); cam.aspect = w / h;
      const need = opts.demo ? 2.7 : H * 1.26, fov = cam.fov * Math.PI / 180, distH = need / 2 / Math.tan(fov / 2), distW = (opts.demo ? 2.3 : .95) / 2 / Math.tan(fov / 2) / cam.aspect;
      camDist = Math.max(distH, distW); camTY = opts.demo ? 1.12 : H * .54; if (!camInit) { cDist = camDist; cTY = camTY; camInit = true } cam.updateProjectionMatrix(); if (focusR) focusCalc();
      const sc = h / (2 * Math.tan(fov / 2)); dots.material.uniforms.uScale.value = sc * renderer.getPixelRatio(); hair.material.uniforms.uScale.value = sc * renderer.getPixelRatio() }

    /* ---------- loop ---------- */
    let ANIM = null, animT0 = 0;
    let moving = true, hScale = 1, hScaleT = 1;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let topY = 0;
    function refresh() { topY = 0; for (let i = 0; i < nb; i++) if (cur[i*3+1] > topY) topY = cur[i*3+1]; posAttr.needsUpdate = true; bodyGeo.computeVertexNormals(); bodyGeo.computeBoundingSphere(); placeSamples(dotS, dots, false) }
    refresh(); computeAnchors(); paint();
    const t0 = performance.now();
    (function loop() {
      requestAnimationFrame(loop);
      if (!host.isConnected || !host.offsetParent) return;
      const now = performance.now(), t = (now - t0) / 1000;
      if (ANIM && !moving) skinFrame(t);
      if (moving && !ANIM) { let mx = 0; for (let i = 0; i < cur.length; i++) { const d = tgt[i] - cur[i]; cur[i] += d * .14; const a = d < 0 ? -d : d; if (a > mx) mx = a }
        hScale += (hScaleT - hScale) * .14; grp.scale.setScalar(hScale); refresh(); if (mx < .0003 && Math.abs(hScaleT - hScale) < .001) { moving = false; computeAnchors(); computeCurv(); paint(); buildDef() } }
      if (!drag) {
        if (Math.abs(vel) > .0004) { yawT += vel; vel *= .94; yBase = yawT; swayT0 = t }
        else if (now - userAt > 7000) { if (sway && !reduce) yawT = yBase + Math.sin((t - swayT0) * .3) * .35; pitchT += (.08 - pitchT) * .02 }
        else { yBase = yawT; swayT0 = t }
      }
      yaw += (yawT - yaw) * (drag ? .45 : .12); pitch += (pitchT - pitch) * .15;
      grp.rotation.y = yaw;
      { let td = focusR ? fDist : camDist, tt = focusR ? fTY : camTY;
        if (ANIM && ANIM.box && opts.demo) { const b = ANIM.box, s = hScale, tn = Math.tan(cam.fov * Math.PI / 360), hh = (b.y1 - b.y0) * s * 1.22 + .2, ww = (2 * b.r * s) * 1.12 + .15;
          td = Math.max(hh / 2 / tn, ww / 2 / tn / cam.aspect, 2.2); tt = (b.y0 + b.y1) / 2 * s } cDist += (td - cDist) * .075; cTY += (tt - cTY) * .075 }
      { const to = focusR ? -20 : 0; if (Math.abs(to - offY) > .05 || offY) { offY += (to - offY) * .075; const W = host.clientWidth, Hh = host.clientHeight; if (Math.abs(offY) < .05 && !focusR) { offY = 0; cam.clearViewOffset() } else if (W && Hh) cam.setViewOffset(W, Hh, 0, offY, W, Hh) } }
      cam.position.set(0, cTY + Math.sin(pitch) * cDist, Math.cos(pitch) * cDist); cam.lookAt(0, cTY, 0);
      dots.material.uniforms.uTime.value = t; hair.material.uniforms.uTime.value = t;
      { const top = topY || 1.7, sy = reduce ? -1 : top * (.5 - .5 * Math.cos(t * .55)); shellMat.uniforms.uScan.value = sy; dots.material.uniforms.uScan.value = sy }
      if (!reduce) { for (let i = 0; i < NDust; i++) { dustP[i*3+1] += .0016; if (dustP[i*3+1] > 2.3) dustP[i*3+1] = 0 } dustG.attributes.position.needsUpdate = true; ped.rotation.y -= .002 }
      renderer.render(scene, cam);
      layoutLabels(host.clientWidth, host.clientHeight);
    })();

    function focusCalc() {
      const ri = REG.indexOf(focusR); if (ri < 0) { focusR = null; return null }
      const N = nrm(); let n = 0, cy = 0, nx = 0, nz = 0, y0 = 9, y1 = -9, x0 = 9, x1 = -9, z0 = 9, z1 = -9;
      for (let i = 0; i < nb; i++) { if (region[i] !== ri) continue; const x = cur[i*3], y = cur[i*3+1], z = cur[i*3+2]; n++; cy += y; nx += N[i*3]; nz += N[i*3+2];
        if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z }
      if (!n) return null; cy /= n;
      const s = hScale, fov = cam.fov * Math.PI / 180, tn = Math.tan(fov / 2);
      const hh = (y1 - y0) * s, ww = Math.max(x1 - x0, z1 - z0) * s;
      const need = Math.max(hh * 2.1, .75), dH = need / 2 / tn, dW = Math.max(ww * 1.5, .6) / 2 / tn / cam.aspect;
      fDist = Math.min(camDist, Math.max(dH, dW, .9)); fTY = cy * s;
      return Math.abs(nx) + Math.abs(nz) > 1e-3 ? -Math.atan2(nx, nz) : null }
    /* ---------- exercise demos: keyframed skeleton animation ---------- */
    // angles in degrees, applied about each joint in the standing (bind) frame. x+: bend forward for spine/head, thigh/upper-arm -x = swing forward,
    // shin +x = knee bend, forearm -x = elbow bend, foot +x = point toes. z on .L side = out to the side (mirrored for .R automatically).
    const ST = {}; // standing
    const A_ = (o) => o;
    const ANIMS = {
      /* D: segment directions in world space (+x = figure's left, +y up, +z forward), mirrored for the right side.
         L: same but relative to the chest/pelvis (moves with the torso). Directions win over Euler angles. */
      rope: { dur: .5, view: .35, pin: 'feet', prop: 'rope', grip: 'fwd', keys: [
        [0, { D: { uarm: [.16, -1, .1], farm: [.6, -.42, .68], thigh: [.02, -1, .14], shin: [0, -1, -.14], foot: [0, -.28, 1] } }],
        [.5, { D: { uarm: [.16, -1, .1], farm: [.6, -.42, .68], thigh: [.02, -1, .04], shin: [0, -1, -.02], foot: [0, -.9, .45] }, root: { y: .075 } }]] },
      dbbench: { dur: 2.6, view: -1.35, pin: 'hips', prop: ['bench2', 'db'], grip: 'lat', keys: [
        [0, { D: { uarm: [.2, 1, .02], farm: [.1, 1, 0], thigh: [.16, -.22, 1], shin: [.04, -1, .12], foot: [0, -.12, 1] }, root: { r: [-90, 0, 0] } }],
        [.12, { D: { uarm: [.2, 1, .02], farm: [.1, 1, 0], thigh: [.16, -.22, 1], shin: [.04, -1, .12], foot: [0, -.12, 1] }, root: { r: [-90, 0, 0] } }],
        [.5, { D: { uarm: [.82, -.3, .38], farm: [.04, 1, .02], thigh: [.16, -.22, 1], shin: [.04, -1, .12], foot: [0, -.12, 1] }, root: { r: [-90, 0, 0] } }],
        [.6, { D: { uarm: [.82, -.3, .38], farm: [.04, 1, .02], thigh: [.16, -.22, 1], shin: [.04, -1, .12], foot: [0, -.12, 1] }, root: { r: [-90, 0, 0] } }]] },
      curl: { dur: 2.4, view: .6, pin: 'feet', prop: 'db', grip: 'lat', keys: [
        [0, { D: { uarm: [.08, -1, .02], farm: [.12, -1, .12] } }], [.12, { D: { uarm: [.08, -1, .02], farm: [.12, -1, .12] } }],
        [.5, { D: { uarm: [.08, -1, .06], farm: [.06, .6, .8] } }], [.62, { D: { uarm: [.08, -1, .06], farm: [.06, .6, .8] } }]] },
      ohp: { dur: 2.6, view: .45, pin: 'feet', prop: 'db', grip: 'lat', keys: [
        [0, { D: { uarm: [1, -.12, .18], farm: [.04, 1, .06] } }], [.12, { D: { uarm: [1, -.12, .18], farm: [.04, 1, .06] } }],
        [.5, { D: { uarm: [.3, 1, .06], farm: [.1, 1, .02] } }], [.62, { D: { uarm: [.3, 1, .06], farm: [.1, 1, .02] } }]] },
      latr: { dur: 2.4, view: .3, pin: 'feet', prop: 'db', grip: 'fwd', keys: [
        [0, { D: { uarm: [.2, -1, .1], farm: [.26, -1, .16] } }], [.12, { D: { uarm: [.2, -1, .1], farm: [.26, -1, .16] } }],
        [.5, { D: { uarm: [1, .03, .12], farm: [1, .06, .22] } }], [.62, { D: { uarm: [1, .03, .12], farm: [1, .06, .22] } }]] },
      trix: { dur: 2.6, view: -1.1, pin: 'feet', prop: 'db1h', grip: 'along', keys: [
        [0, { L: { uarm: [-.16, 1, .06], farm: [-.12, 1, .04] } }], [.12, { L: { uarm: [-.16, 1, .06], farm: [-.12, 1, .04] } }],
        [.5, { L: { uarm: [-.16, 1, .1], farm: [-.06, -.55, -.82] } }], [.62, { L: { uarm: [-.16, 1, .1], farm: [-.06, -.55, -.82] } }]] },
      facepull: { dur: 2.4, view: .9, pin: 'feet', prop: 'rope2', keys: [
        [0, { D: { uarm: [.18, .3, 1], farm: [.12, .3, 1] } }], [.12, { D: { uarm: [.18, .3, 1], farm: [.12, .3, 1] } }],
        [.5, { D: { uarm: [1, .18, -.25], farm: [-.5, .45, .74] }, spineHi: [-5, 0, 0] }], [.62, { D: { uarm: [1, .18, -.25], farm: [-.5, .45, .74] }, spineHi: [-5, 0, 0] }]] },
      pulldown: { dur: 2.6, view: .6, pin: 'feet', prop: ['latbar', 'seat'], grip: 'lat', keys: [
        [0, { D: { uarm: [.48, 1, .04], farm: [.42, 1, .02], thigh: [.1, -.05, 1], shin: [0, -1, .04], foot: [0, -.15, 1] }, spineLo: [-8, 0, 0] }],
        [.12, { D: { uarm: [.48, 1, .04], farm: [.42, 1, .02], thigh: [.1, -.05, 1], shin: [0, -1, .04], foot: [0, -.15, 1] }, spineLo: [-8, 0, 0] }],
        [.5, { D: { uarm: [.84, -.38, -.22], farm: [.08, 1, .08], thigh: [.1, -.05, 1], shin: [0, -1, .04], foot: [0, -.15, 1] }, spineLo: [-14, 0, 0] }],
        [.62, { D: { uarm: [.84, -.38, -.22], farm: [.08, 1, .08], thigh: [.1, -.05, 1], shin: [0, -1, .04], foot: [0, -.15, 1] }, spineLo: [-14, 0, 0] }]] },
      pullup: { dur: 2.8, view: .55, pin: 'hang', prop: 'pullbar', grip: 'lat', keys: [
        [0, { D: { uarm: [.42, 1, .02], farm: [.36, 1, 0], thigh: [0, -1, .12], shin: [0, -1, -.3], foot: [0, -.6, .8] } }],
        [.12, { D: { uarm: [.42, 1, .02], farm: [.36, 1, 0], thigh: [0, -1, .12], shin: [0, -1, -.3], foot: [0, -.6, .8] } }],
        [.5, { D: { uarm: [.86, -.32, -.12], farm: [.14, 1, .04], thigh: [0, -1, .16], shin: [0, -1, -.32], foot: [0, -.6, .8] } }],
        [.62, { D: { uarm: [.86, -.32, -.12], farm: [.14, 1, .04], thigh: [0, -1, .16], shin: [0, -1, -.32], foot: [0, -.6, .8] } }]] },
      dips: { dur: 2.6, view: -1.2, pin: 'dip', prop: 'dipbars', keys: [
        [0, { D: { uarm: [.22, -1, -.02], farm: [.12, -1, 0], thigh: [0, -1, .14], shin: [0, -.55, -.85], foot: [0, -.3, -1] } }],
        [.12, { D: { uarm: [.22, -1, -.02], farm: [.12, -1, 0], thigh: [0, -1, .14], shin: [0, -.55, -.85], foot: [0, -.3, -1] } }],
        [.5, { D: { uarm: [.16, -.3, -1], farm: [.08, -1, .06], thigh: [0, -1, .3], shin: [0, -.5, -.86], foot: [0, -.3, -1] }, spineLo: [18, 0, 0] }],
        [.62, { D: { uarm: [.16, -.3, -1], farm: [.08, -1, .06], thigh: [0, -1, .3], shin: [0, -.5, -.86], foot: [0, -.3, -1] }, spineLo: [18, 0, 0] }]] },
      row: { dur: 2.6, view: 1.35, pin: 'foot.R', prop: ['dbR', 'benchRow'], grip: 'fwd', keys: [
        [0, { spineLo: [68, 0, 0], spineHi: [12, 0, 0], head: [-38, 0, 0], D: { 'thigh.L': [0, -1, .02], 'shin.L': [0, -.04, -1], 'foot.L': [0, .25, -1], 'thigh.R': [-.18, -1, -.1], 'shin.R': [-.06, -1, .04], 'foot.R': [0, -.15, 1], 'uarm.L': [.04, -1, .06], 'farm.L': [.04, -1, .06], 'uarm.R': [-.05, -1, .08], 'farm.R': [-.03, -1, .05] } }],
        [.12, { spineLo: [68, 0, 0], spineHi: [12, 0, 0], head: [-38, 0, 0], D: { 'thigh.L': [0, -1, .02], 'shin.L': [0, -.04, -1], 'foot.L': [0, .25, -1], 'thigh.R': [-.18, -1, -.1], 'shin.R': [-.06, -1, .04], 'foot.R': [0, -.15, 1], 'uarm.L': [.04, -1, .06], 'farm.L': [.04, -1, .06], 'uarm.R': [-.05, -1, .08], 'farm.R': [-.03, -1, .05] } }],
        [.5, { spineLo: [68, 0, 0], spineHi: [12, 0, 0], head: [-38, 0, 0], D: { 'thigh.L': [0, -1, .02], 'shin.L': [0, -.04, -1], 'foot.L': [0, .25, -1], 'thigh.R': [-.18, -1, -.1], 'shin.R': [-.06, -1, .04], 'foot.R': [0, -.15, 1], 'uarm.L': [.04, -1, .06], 'farm.L': [.04, -1, .06], 'uarm.R': [-.14, .5, -.86], 'farm.R': [0, -1, .02] } }],
        [.62, { spineLo: [68, 0, 0], spineHi: [12, 0, 0], head: [-38, 0, 0], D: { 'thigh.L': [0, -1, .02], 'shin.L': [0, -.04, -1], 'foot.L': [0, .25, -1], 'thigh.R': [-.18, -1, -.1], 'shin.R': [-.06, -1, .04], 'foot.R': [0, -.15, 1], 'uarm.L': [.04, -1, .06], 'farm.L': [.04, -1, .06], 'uarm.R': [-.14, .5, -.86], 'farm.R': [0, -1, .02] } }]] },
      rdelt: { dur: 2.4, view: .9, pin: 'feet', prop: 'db', grip: 'fwd', keys: [
        [0, { spineLo: [55, 0, 0], spineHi: [10, 0, 0], head: [-35, 0, 0], thigh: [-25, 0, 0], shin: [28, 0, 0], D: { uarm: [.08, -1, .06], farm: [.1, -1, .1] } }],
        [.12, { spineLo: [55, 0, 0], spineHi: [10, 0, 0], head: [-35, 0, 0], thigh: [-25, 0, 0], shin: [28, 0, 0], D: { uarm: [.08, -1, .06], farm: [.1, -1, .1] } }],
        [.5, { spineLo: [55, 0, 0], spineHi: [10, 0, 0], head: [-35, 0, 0], thigh: [-25, 0, 0], shin: [28, 0, 0], D: { uarm: [1, -.12, .02], farm: [1, -.08, .14] } }],
        [.62, { spineLo: [55, 0, 0], spineHi: [10, 0, 0], head: [-35, 0, 0], thigh: [-25, 0, 0], shin: [28, 0, 0], D: { uarm: [1, -.12, .02], farm: [1, -.08, .14] } }]] },
      bss: { dur: 3, view: -1.35, pin: 'foot.L', prop: ['db', 'benchFoot'], grip: 'fwd', keys: [
        [0, { D: { uarm: [.12, -1, 0], farm: [.1, -1, .02], 'thigh.L': [.02, -1, .14], 'shin.L': [0, -1, -.04], 'foot.L': [0, -.25, 1], 'thigh.R': [-.02, -.92, -.38], 'shin.R': [0, -.3, -.95], 'foot.R': [0, -.5, -.86] } }],
        [.15, { D: { uarm: [.12, -1, 0], farm: [.1, -1, .02], 'thigh.L': [.02, -1, .14], 'shin.L': [0, -1, -.04], 'foot.L': [0, -.25, 1], 'thigh.R': [-.02, -.92, -.38], 'shin.R': [0, -.3, -.95], 'foot.R': [0, -.5, -.86] } }],
        [.5, { spineLo: [10, 0, 0], D: { uarm: [.12, -1, 0], farm: [.1, -1, .02], 'thigh.L': [.02, -.4, 1], 'shin.L': [0, -1, .2], 'foot.L': [0, -.25, 1], 'thigh.R': [-.02, -1, -.08], 'shin.R': [0, .12, -1], 'foot.R': [0, -.2, -1] } }],
        [.62, { spineLo: [10, 0, 0], D: { uarm: [.12, -1, 0], farm: [.1, -1, .02], 'thigh.L': [.02, -.4, 1], 'shin.L': [0, -1, .2], 'foot.L': [0, -.25, 1], 'thigh.R': [-.02, -1, -.08], 'shin.R': [0, .12, -1], 'foot.R': [0, -.2, -1] } }]] },
      splank: { dur: 3, view: 0, pin: 'farm.R', keys: [
        [0, { root: { r: [0, 0, 70] }, D: { 'uarm.R': [0, -1, 0], 'farm.R': [0, -.02, 1], 'uarm.L': [0, 1, .05], 'farm.L': [0, 1, .05] } }],
        [.5, { root: { r: [0, 0, 73] }, D: { 'uarm.R': [0, -1, 0], 'farm.R': [0, -.02, 1], 'uarm.L': [0, 1, .05], 'farm.L': [0, 1, .05] } }]] },
      lsit: { dur: 3, view: -1.35, pin: 'hands', prop: 'blocks', floorAt: 'hand.L', benchY: .12, keys: [
        [0, { spineLo: [8, 0, 0], D: { uarm: [.06, -1, .02], farm: [.05, -1, .04], thigh: [.03, -.05, 1], shin: [.02, -.04, 1], foot: [0, -.35, 1] } }],
        [.5, { spineLo: [10, 0, 0], D: { uarm: [.06, -1, .02], farm: [.05, -1, .04], thigh: [.03, .04, 1], shin: [.02, .05, 1], foot: [0, -.3, 1] } }]] },
      pushup: { dur: 2.2, view: -1.45, pin: 'hands', keys: [
        [0, { foot: [-60, 0, 0], root: { r: [72, 0, 0] }, D: { uarm: [.16, -1, .02], farm: [.12, -1, .02] } }],
        [.12, { foot: [-60, 0, 0], root: { r: [72, 0, 0] }, D: { uarm: [.16, -1, .02], farm: [.12, -1, .02] } }],
        [.5, { foot: [-60, 0, 0], root: { r: [84, 0, 0] }, D: { uarm: [.38, -.2, -.9], farm: [.06, -1, .12] } }],
        [.62, { foot: [-60, 0, 0], root: { r: [84, 0, 0] }, D: { uarm: [.38, -.2, -.9], farm: [.06, -1, .12] } }]] },
      plank: { dur: 3, view: -1.45, pin: 'hands', keys: [
        [0, { foot: [-65, 0, 0], root: { r: [86, 0, 0] }, D: { uarm: [.06, -1, 0], farm: [.04, -.02, 1] } }],
        [.5, { foot: [-65, 0, 0], spineLo: [-2, 0, 0], root: { r: [87, 0, 0] }, D: { uarm: [.06, -1, 0], farm: [.04, -.02, 1] } }]] },
      squat: { dur: 3, view: -2.35, pin: 'feet', prop: 'bar', keys: [[0, { uarm: [30, 0, 62], farm: [0, 0, 92], thigh: [0, 0, 6] }], [.15, { uarm: [30, 0, 62], farm: [0, 0, 92], thigh: [0, 0, 6] }],
        [.55, { uarm: [30, 0, 62], farm: [0, 0, 92], spineLo: [24, 0, 0], spineHi: [8, 0, 0], head: [-14, 0, 0], thigh: [-98, 0, 14], shin: [112, 0, 0], foot: [-20, 0, 0] }], [.7, { uarm: [30, 0, 62], farm: [0, 0, 92], spineLo: [24, 0, 0], spineHi: [8, 0, 0], head: [-14, 0, 0], thigh: [-98, 0, 14], shin: [112, 0, 0], foot: [-20, 0, 0] }]] },
      trapdl: { dur: 3, view: -1.2, pin: 'feet', prop: 'trap', keys: [[0, { uarm: [0, 0, -6] }], [.12, { uarm: [0, 0, -6] }],
        [.55, { spineLo: [38, 0, 0], spineHi: [10, 0, 0], head: [-25, 0, 0], uarm: [-28, 0, -6], thigh: [-70, 0, 6], shin: [70, 0, 0], foot: [0, 0, 0] }], [.68, { spineLo: [38, 0, 0], spineHi: [10, 0, 0], head: [-25, 0, 0], uarm: [-28, 0, -6], thigh: [-70, 0, 6], shin: [70, 0, 0] }]] },
      rdl: { dur: 3.2, view: -1.4, pin: 'feet', prop: 'bar', keys: [[0, { uarm: [-8, 0, -8] }], [.12, { uarm: [-8, 0, -8] }],
        [.55, { hips: [0, 0, 0], spineLo: [62, 0, 0], spineHi: [12, 0, 0], head: [-35, 0, 0], uarm: [-58, 0, -8], thigh: [-20, 0, 0], shin: [18, 0, 0], foot: [0, 0, 0] }], [.68, { spineLo: [62, 0, 0], spineHi: [12, 0, 0], head: [-35, 0, 0], uarm: [-58, 0, -8], thigh: [-20, 0, 0], shin: [18, 0, 0] }]] },
      stepup: { dur: 3, view: -1.2, pin: 'foot.L', prop: 'box', keys: [[0, { 'thigh.L': [-72, 0, 0], 'shin.L': [78, 0, 0], 'foot.L': [-6, 0, 0], uarm: [0, 0, -4], root: { y: 0 } }], [.15, { 'thigh.L': [-72, 0, 0], 'shin.L': [78, 0, 0], 'foot.L': [-6, 0, 0], uarm: [0, 0, -4] }],
        [.55, { 'thigh.L': [-4, 0, 0], 'shin.L': [4, 0, 0], 'thigh.R': [-50, 0, 0], 'shin.R': [70, 0, 0], uarm: [0, 0, -4], root: { y: .38 } }], [.7, { 'thigh.L': [-4, 0, 0], 'shin.L': [4, 0, 0], 'thigh.R': [-50, 0, 0], 'shin.R': [70, 0, 0], uarm: [0, 0, -4], root: { y: .38 } }]], floorAt: 'foot.R' },
      calf: { dur: 2, view: -1.3, pin: 'feet', prop: 'db1', keys: [[0, { 'thigh.R': [-10, 0, 0], 'shin.R': [70, 0, 0] }], [.4, { 'thigh.R': [-10, 0, 0], 'shin.R': [70, 0, 0], 'foot.L': [34, 0, 0], root: { y: .07 } }], [.6, { 'thigh.R': [-10, 0, 0], 'shin.R': [70, 0, 0], 'foot.L': [34, 0, 0], root: { y: .07 } }]] },
      seatcalf: { dur: 2, view: -1.3, pin: 'feet', prop: 'bench', keys: [[0, { thigh: [-88, 0, 4], shin: [88, 0, 0], uarm: [-35, 0, 0], farm: [-55, 0, 0], root: { y: 0 } }], [.45, { thigh: [-88, 0, 4], shin: [88, 0, 0], foot: [30, 0, 0], uarm: [-35, 0, 0], farm: [-55, 0, 0], root: { y: .06 } }], [.6, { thigh: [-88, 0, 4], shin: [88, 0, 0], foot: [30, 0, 0], uarm: [-35, 0, 0], farm: [-55, 0, 0], root: { y: .06 } }]] },
      box: { dur: 2.4, view: -1.25, pin: 'feet', prop: 'box2', keys: [[0, {}], [.25, { spineLo: [30, 0, 0], thigh: [-60, 0, 0], shin: [72, 0, 0], foot: [-10, 0, 0], uarm: [40, 0, 0] }], [.42, { uarm: [-150, 0, 0], foot: [30, 0, 0], root: { y: .35, z: .18 } }],
        [.55, { thigh: [-80, 0, 0], shin: [90, 0, 0], foot: [0, 0, 0], uarm: [-40, 0, 0], spineLo: [20, 0, 0], root: { y: .5, z: .42 } }], [.75, { root: { y: .5, z: .42 } }], [.92, { root: { y: 0, z: 0 } }]] },
      broad: { dur: 2.4, view: -1.5, pin: 'feet', keys: [[0, {}], [.25, { spineLo: [35, 0, 0], thigh: [-65, 0, 0], shin: [75, 0, 0], foot: [-10, 0, 0], uarm: [45, 0, 0] }], [.42, { spineLo: [20, 0, 0], uarm: [-140, 0, 0], foot: [35, 0, 0], root: { y: .28, z: .35 } }],
        [.55, { thigh: [-75, 0, 0], shin: [85, 0, 0], uarm: [-70, 0, 0], spineLo: [25, 0, 0], root: { y: 0, z: .8 } }], [.75, { root: { z: .8 } }], [.95, { root: { z: 0 } }]] },
      pogo: { dur: .6, view: -1.3, pin: 'feet', keys: [[0, { shin: [10, 0, 0], thigh: [-6, 0, 0], foot: [-5, 0, 0], uarm: [0, 0, 8] }], [.5, { foot: [30, 0, 0], uarm: [0, 0, 8], root: { y: .16 } }]] },
      run: { dur: .7, view: -1.5, run: 1, keys: [[0, { spineLo: [8, 0, 0], 'thigh.L': [-55, 0, 0], 'shin.L': [40, 0, 0], 'thigh.R': [20, 0, 0], 'shin.R': [95, 0, 0], 'uarm.L': [30, 0, 6], 'farm.L': [-80, 0, 0], 'uarm.R': [-40, 0, 6], 'farm.R': [-85, 0, 0], root: { y: .05 } }],
        [.5, { spineLo: [8, 0, 0], 'thigh.R': [-55, 0, 0], 'shin.R': [40, 0, 0], 'thigh.L': [20, 0, 0], 'shin.L': [95, 0, 0], 'uarm.R': [30, 0, 6], 'farm.R': [-80, 0, 0], 'uarm.L': [-40, 0, 6], 'farm.L': [-85, 0, 0], root: { y: .05 } }]] },
      walk: { dur: 1.1, view: -1.5, run: 1, keys: [[0, { 'thigh.L': [-25, 0, 0], 'shin.L': [5, 0, 0], 'thigh.R': [15, 0, 0], 'shin.R': [20, 0, 0], 'uarm.L': [18, 0, 0], 'uarm.R': [-18, 0, 0], farm: [-15, 0, 0] }],
        [.5, { 'thigh.R': [-25, 0, 0], 'shin.R': [5, 0, 0], 'thigh.L': [15, 0, 0], 'shin.L': [20, 0, 0], 'uarm.R': [18, 0, 0], 'uarm.L': [-18, 0, 0], farm: [-15, 0, 0] }]] },
      hlr: { dur: 2.8, view: -1.2, pin: 'hang', prop: 'pullbar', keys: [[0, { uarm: [-10, 0, 162], farm: [-5, 0, 0] }], [.12, { uarm: [-10, 0, 162], farm: [-5, 0, 0] }], [.5, { uarm: [-10, 0, 162], farm: [-5, 0, 0], spineLo: [-6, 0, 0], thigh: [-95, 0, 0], shin: [0, 0, 0], foot: [20, 0, 0] }], [.62, { uarm: [-10, 0, 162], farm: [-5, 0, 0], spineLo: [-6, 0, 0], thigh: [-95, 0, 0], foot: [20, 0, 0] }]] },
      deadbug: { dur: 3, view: -1.35, pin: 'hips', keys: [[0, { uarm: [-90, 0, 4], thigh: [-90, 0, 4], shin: [88, 0, 0], root: { r: [-90, 0, 0] } }], [.25, { 'uarm.L': [-170, 0, 4], 'uarm.R': [-90, 0, 4], 'thigh.R': [-10, 0, 4], 'shin.R': [5, 0, 0], 'thigh.L': [-90, 0, 4], 'shin.L': [88, 0, 0], root: { r: [-90, 0, 0] } }],
        [.5, { uarm: [-90, 0, 4], thigh: [-90, 0, 4], shin: [88, 0, 0], root: { r: [-90, 0, 0] } }], [.75, { 'uarm.R': [-170, 0, 4], 'uarm.L': [-90, 0, 4], 'thigh.L': [-10, 0, 4], 'shin.L': [5, 0, 0], 'thigh.R': [-90, 0, 4], 'shin.R': [88, 0, 0], root: { r: [-90, 0, 0] } }]] },
      pike: { dur: 2.6, view: -1.45, pin: 'hands', keys: [[0, { uarm: [-170, 0, 8], farm: [0, 0, 0], thigh: [-100, 0, 0], foot: [-10, 0, 0], head: [10, 0, 0], root: { r: [130, 0, 0] } }], [.12, { uarm: [-170, 0, 8], thigh: [-100, 0, 0], foot: [-10, 0, 0], root: { r: [130, 0, 0] } }],
        [.5, { uarm: [-125, 0, 30], farm: [-85, 0, 0], thigh: [-100, 0, 0], foot: [-10, 0, 0], head: [-10, 0, 0], root: { r: [140, 0, 0] } }], [.62, { uarm: [-125, 0, 30], farm: [-85, 0, 0], thigh: [-100, 0, 0], foot: [-10, 0, 0], root: { r: [140, 0, 0] } }]] },
      hs: { dur: 3, view: -1.45, pin: 'hands', prop: 'wall', keys: [[0, { uarm: [-172, 0, 10], farm: [0, 0, 0], foot: [20, 0, 0], root: { r: [178, 0, 0] } }], [.5, { uarm: [-172, 0, 10], foot: [20, 0, 0], root: { r: [176, 0, 0] } }]] },
      nordic: { dur: 3.4, view: -1.45, pin: 'knees', keys: [[0, { thigh: [0, 0, 0], shin: [90, 0, 0], foot: [40, 0, 0], uarm: [-30, 0, 10], farm: [-90, 0, 0] }], [.15, { shin: [90, 0, 0], foot: [40, 0, 0], uarm: [-30, 0, 10], farm: [-90, 0, 0] }],
        [.6, { thigh: [-55, 0, 0], shin: [145, 0, 0], foot: [40, 0, 0], uarm: [-85, 0, 12], farm: [-30, 0, 0], head: [-15, 0, 0] }], [.8, { thigh: [-55, 0, 0], shin: [145, 0, 0], foot: [40, 0, 0], uarm: [-85, 0, 12], farm: [-30, 0, 0] }]] }
    };

    // add arm directions + equipment to kept animations
    { const addD = (n, D, extra) => { const A = ANIMS[n]; if (!A) return; Object.assign(A, extra || {}); A.keys.forEach(k => { k[1].D = Object.assign({}, D, k[1].D) }) };
      const addL = (n, L) => { const A = ANIMS[n]; if (!A) return; A.keys.forEach(k => { k[1].L = Object.assign({}, L, k[1].L) }) };
      addL('squat', { uarm: [.8, -.5, -.35], farm: [.1, .9, -.25], hand: [.1, .25, -.96] }); ANIMS.squat.bar = 'back'; ANIMS.squat.grip = 'lat';
      addD('rdl', { uarm: [.1, -1, .02], farm: [.08, -1, .03] }, { grip: 'lat' });
      addD('trapdl', { uarm: [.13, -1, 0], farm: [.1, -1, 0] }, { grip: 'fwd' });
      addD('stepup', { uarm: [.12, -1, 0], farm: [.1, -1, .02] }, { prop: ['box', 'db'], grip: 'fwd' });
      addD('calf', { 'uarm.L': [.12, -1, 0], 'farm.L': [.1, -1, .02] }, { prop: 'db1', grip: 'fwd' });
      addD('hlr', { uarm: [.4, 1, 0], farm: [.36, 1, 0] }, { grip: 'lat' });
      addD('hs', { uarm: [.16, -1, .02], farm: [.12, -1, .02] }); }
    // variants for alternative exercises
    { const clone = (src, ch) => { const A = JSON.parse(JSON.stringify(ANIMS[src])); return Object.assign(A, ch || {}) };
      const setL = (A, L) => { A.keys.forEach(k => { k[1].L = Object.assign({}, L); delete k[1].D }) ; return A };
      ANIMS.goblet = setL(clone('squat', { prop: 'db1h', grip: 'up', bar: null, view: -1.2 }), { uarm: [.32, -.55, .78], farm: [-.6, .72, .3] });
      ANIMS.bwsquat = setL(clone('squat', { prop: null, bar: null, view: -1.2 }), { uarm: [.14, .02, 1], farm: [.1, .02, 1] });
      ANIMS.dbrdl = clone('rdl', { prop: 'db', grip: 'lat' });
      ANIMS.bbbench = clone('dbbench', { prop: ['bench2', 'bar'], grip: 'lat' });
      ANIMS.pushdown = { dur: 2.4, view: .9, pin: 'feet', prop: 'latbar', grip: 'lat', keys: [
        [0, { D: { uarm: [.1, -1, .14], farm: [.08, -.05, 1] } }], [.12, { D: { uarm: [.1, -1, .14], farm: [.08, -.05, 1] } }],
        [.5, { D: { uarm: [.1, -1, .1], farm: [.1, -1, .12] } }], [.62, { D: { uarm: [.1, -1, .1], farm: [.1, -1, .12] } }]] } }
    const BN = RIG ? RIG.bones : [], BIx = Object.fromEntries(BN.map((b, i) => [b, i]));
    const BM = BN.map(() => new THREE.Matrix4()), _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _e = new THREE.Euler(), _v = new THREE.Vector3();
    const animRest = new Float32Array(NV * 3), DEGR = Math.PI / 180;
    const expand = pose => { const o = {}; for (const k in pose) { if (k === 'root' || k === 'D' || k === 'L') continue; const v = pose[k]; if (BIx[k] != null) o[k] = v; else { o[k + '.L'] = v; o[k + '.R'] = [v[0], -v[1], -v[2]] } } return o };
    const expandD = D => { const o = {}; if (!D) return o; for (const k in D) { const v = D[k], n = Math.hypot(v[0], v[1], v[2]) || 1, u = [v[0] / n, v[1] / n, v[2] / n];
        if (BIx[k] != null) o[k] = u; else { o[k + '.L'] = u; o[k + '.R'] = [-u[0], u[1], u[2]] } } return o };
    // rest direction of each limb segment (bind pose)
    const D0 = {}; { const pv = n => new THREE.Vector3(RIG ? RIG.piv[BIx[n]*3] : 0, RIG ? RIG.piv[BIx[n]*3+1] : 0, RIG ? RIG.piv[BIx[n]*3+2] : 0);
      if (RIG) for (const sd of ['L', 'R']) { const d = (a, b) => pv(b + '.' + sd).sub(pv(a + '.' + sd)).normalize();
        D0['uarm.' + sd] = d('uarm', 'farm'); D0['farm.' + sd] = d('farm', 'hand'); D0['hand.' + sd] = d('farm', 'hand');
        D0['thigh.' + sd] = d('thigh', 'shin'); D0['shin.' + sd] = d('shin', 'foot'); D0['foot.' + sd] = new THREE.Vector3(0, -.45, 1).normalize() } }
    const LIMBROOT = { 'uarm.L': 1, 'uarm.R': 1, 'thigh.L': 1, 'thigh.R': 1 };
    const LA = BN.map(() => new THREE.Matrix4()), _q = new THREE.Quaternion(), _m3 = new THREE.Matrix4(), _t = new THREE.Vector3();
    const sstep = x => x * x * (3 - 2 * x);
    function poseAt(u) {
      const K = ANIM.K; let a = K.length - 1; for (let k = 0; k < K.length; k++) if (K[k].ph <= u) a = k;
      const b = (a + 1) % K.length, pa = K[a].ph, pb = b === 0 ? 1 + K[0].ph : K[b].ph, uu = u < pa ? u + 1 : u, e = sstep(cl((uu - pa) / ((pb - pa) || 1), 0, 1));
      const L = (x, y) => [0, 1, 2].map(i => (x ? x[i] : 0) * (1 - e) + (y ? y[i] : 0) * e);
      const rA = K[a].r, rB = K[b].r, root = { r: L(rA.r, rB.r), y: (rA.y || 0) * (1 - e) + (rB.y || 0) * e, z: (rA.z || 0) * (1 - e) + (rB.z || 0) * e };
      const P = RIG.piv, hp = [P[0], P[1], P[2]];
      for (let i = 0; i < BN.length; i++) {
        const nm = BN[i], px = P[i*3], py = P[i*3+1], pz = P[i*3+2], pi = RIG.parent[i];
        const dA = K[a].d[nm] || K[a].l[nm], dB = K[b].d[nm] || K[b].l[nm], world = !!(K[a].d[nm] || K[b].d[nm]);
        if (dA && dB && D0[nm]) {
          _t.set(dA[0] * (1 - e) + dB[0] * e, dA[1] * (1 - e) + dB[1] * e, dA[2] * (1 - e) + dB[2] * e).normalize();
          // bring the target into this bone's parent frame (world parent for D, limb parent for L)
          if (world) { if (pi >= 0) { _m3.extractRotation(BM[pi]); _t.applyMatrix4(_m3.invert()) } }
          else if (!LIMBROOT[nm] && pi >= 0) { _m3.extractRotation(LA[pi]); _t.applyMatrix4(_m3.invert()) }
          _q.setFromUnitVectors(D0[nm], _t); _r.makeRotationFromQuaternion(_q) }
        else { const r = L(K[a].b[nm], K[b].b[nm]); _e.set(r[0] * DEGR, r[1] * DEGR, r[2] * DEGR, 'XYZ'); _r.makeRotationFromEuler(_e) }
        if (LIMBROOT[nm] || pi < 0 || !D0[nm]) LA[i].copy(_r); else LA[i].multiplyMatrices(LA[pi], _r);
        _m.makeTranslation(px, py, pz).multiply(_r).multiply(_r.makeTranslation(-px, -py, -pz));
        if (RIG.parent[i] < 0) { _e.set(root.r[0] * DEGR, root.r[1] * DEGR, root.r[2] * DEGR, 'XYZ'); const RR = new THREE.Matrix4().makeRotationFromEuler(_e);
          BM[i].makeTranslation(hp[0], hp[1], hp[2]).multiply(RR).multiply(new THREE.Matrix4().makeTranslation(-hp[0], -hp[1], -hp[2])).multiply(_m) }
        else BM[i].multiplyMatrices(BM[RIG.parent[i]], _m) }
      return root }
    const pivW = (name) => { const i = BIx[name]; _v.set(RIG.piv[i*3], RIG.piv[i*3+1], RIG.piv[i*3+2]).applyMatrix4(BM[i]); return _v.clone() };
    const pivB = (name) => { const i = BIx[name]; return new THREE.Vector3(RIG.piv[i*3], RIG.piv[i*3+1], RIG.piv[i*3+2]) };
    function skinFrame(t) {
      const u = ANIM.fixU != null ? ANIM.fixU : ((t - animT0) / ANIM.dur) % 1;
      frameAt(u);
      const c = ANIM.ctr || [0, 0]; if (c[0] || c[1]) for (let v = 0; v < NV; v++) { cur[v*3] -= c[0]; cur[v*3+2] -= c[1] }
      propGrp.position.set(-c[0], 0, -c[1]); updateProps(u); refresh() }
    // frame the whole movement: sample the loop once, centre it on the turntable and size the camera to it
    function measureAnim() {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; const pts = [];
      for (const u of [0, .15, .3, .45, .6, .75, .9]) { frameAt(u); for (let v = 0; v < nb; v += 5) { const x = cur[v*3], y = cur[v*3+1], z = cur[v*3+2]; pts.push(x, z); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z } }
      for (const P of Object.values(PROPS)) { const b = new THREE.Box3().setFromObject(P); if (isFinite(b.min.y)) { y0 = Math.min(y0, b.min.y / hScale); y1 = Math.max(y1, b.max.y / hScale) } }
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2; let r = 0; for (let k = 0; k < pts.length; k += 2) r = Math.max(r, Math.hypot(pts[k] - cx, pts[k+1] - cz));
      ANIM.ctr = [cx, cz]; ANIM.box = { y0, y1, r } }
    function frameAt(u) {
      const root = poseAt(u), E = BM.map(m => m.elements);
      const src = animRest;
      for (let v = 0; v < NV; v++) { const x = src[v*3], y = src[v*3+1], z = src[v*3+2]; let ox = 0, oy = 0, oz = 0;
        for (let k = 0; k < 3; k++) { const w = WW[v*3+k]; if (!w) continue; const m = E[WI[v*3+k]]; ox += w * (m[0]*x + m[4]*y + m[8]*z + m[12]); oy += w * (m[1]*x + m[5]*y + m[9]*z + m[13]); oz += w * (m[2]*x + m[6]*y + m[10]*z + m[14]) }
        cur[v*3] = ox; cur[v*3+1] = oy; cur[v*3+2] = oz }
      // keep the planted part still, then sit the body on the floor (or hang it from the bar)
      let dx = 0, dy = 0, dz = 0; const pin = ANIM.pin;
      const avg = (a, b) => a.add(b).multiplyScalar(.5);
      if (pin === 'feet' || pin === 'hands' || pin === 'hips' || pin === 'knees' || pin === 'foot.L' || pin === 'foot.R' || pin === 'farm.R') {
        const nm = { feet: ['foot.L', 'foot.R'], hands: ['hand.L', 'hand.R'], hips: ['hips', 'hips'], knees: ['shin.L', 'shin.R'], 'foot.L': ['foot.L', 'foot.L'], 'foot.R': ['foot.R', 'foot.R'], 'farm.R': ['farm.R', 'hand.R'] }[pin];
        const w = avg(pivW(nm[0]), pivW(nm[1])), b = ANIM.pin0 || (ANIM.pin0 = w.clone()); dx = b.x - w.x; dz = b.z - w.z }
      if (pin === 'hang' || pin === 'dip') { const w = avg(pivW('hand.L'), pivW('hand.R')), b = ANIM.pin0 || (ANIM.pin0 = w.clone()); dx = b.x - w.x; dz = b.z - w.z; dy = (pin === 'hang' ? 2.12 : 1.05) - w.y }
      else { let ymin = 1e9; const lim = ANIM.floorAt ? null : nb;
        if (ANIM.floorAt) { const i0 = BIx[ANIM.floorAt]; for (let v = 0; v < nb; v++) if (WI[v*3] === i0 && WW[v*3] > .6) ymin = Math.min(ymin, cur[v*3+1]) }
        else for (let v = 0; v < lim; v++) ymin = Math.min(ymin, cur[v*3+1]);
        dy = (ANIM.benchY || 0) - ymin + (ANIM.floorAt ? 0 : root.y) }
      if (ANIM.run) dz = 0;
      dz += root.z; if (ANIM.floorAt) dy += 0;
      for (let v = 0; v < NV; v++) { cur[v*3] += dx; cur[v*3+1] += dy; cur[v*3+2] += dz }
      ANIM.off = [dx, dy, dz] }
    /* simple hologram props */
    const propMat = new THREE.LineBasicMaterial({ color: 0x8fdcff, transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending });
    const propGrp = new THREE.Group(); grp.add(propGrp);
    const boxLines = (w, h, d, x, y, z) => { const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)); const l = new THREE.LineSegments(g, propMat); l.position.set(x, y, z); return l };
    const pcirc = (r, n = 28) => { const g = new THREE.BufferGeometry().setFromPoints(Array.from({ length: n }, (_, k) => new THREE.Vector3(0, Math.cos(k / n * 6.2832) * r, Math.sin(k / n * 6.2832) * r))); return new THREE.LineLoop(g, propMat) };
    const seg = (a, b) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]), propMat);
    // dumbbell along local x: handle + two round plates
    const dbell = () => { const g = new THREE.Group(); g.add(seg([-.1, 0, 0], [.1, 0, 0])); for (const sx of [-1, 1]) { for (const dx of [0, .03]) { const c = pcirc(.055, 18); c.position.x = sx * (.075 + dx); g.add(c) } } return g };
    // barbell along local x with 45-lb plates
    const bbell = (plates = true) => { const g = new THREE.Group(); g.add(seg([-1.05, 0, 0], [1.05, 0, 0])); if (plates) for (const sx of [-1, 1]) { for (const dx of [0, .05]) { const c = pcirc(.225, 32); c.position.x = sx * (.72 + dx); g.add(c) } const k = pcirc(.03, 10); k.position.x = sx * .66; g.add(k) } return g };
    const trapbar = () => { const g = new THREE.Group(), r = .34, h = [];
      for (let k = 0; k <= 6; k++) { const a = k / 6 * 6.2832 + .5236; h.push(new THREE.Vector3(Math.cos(a) * r * 1.15, 0, Math.sin(a) * r * .8)) }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(h), propMat)); g.add(seg([-.39, 0, 0], [-.7, 0, 0])); g.add(seg([.39, 0, 0], [.7, 0, 0]));
      for (const sx of [-1, 1]) { g.add(seg([sx * .26, 0, -.12], [sx * .26, 0, .12])); for (const dx of [0, .05]) { const c = pcirc(.225, 32); c.position.x = sx * (.6 + dx); g.add(c) } } return g };
    let PROPS = {};
    function buildProps(kind) {
      while (propGrp.children.length) propGrp.remove(propGrp.children[0]); PROPS = {}; if (!kind) return;
      const K = Array.isArray(kind) ? kind : [kind], has = k => K.includes(k), foot = pivB('foot.L'), add = (k, o) => { PROPS[k] = o; propGrp.add(o) };
      if (has('db')) { add('dl', dbell()); add('dr', dbell()) }
      if (has('db1')) add('dl', dbell());
      if (has('dbR')) add('dr', dbell());
      if (has('db1h')) add('dm', dbell());
      if (has('bar')) add('bar', bbell());
      if (has('latbar')) { const g = new THREE.Group(); g.add(seg([-.62, 0, 0], [-.5, .06, 0]), seg([-.5, .06, 0], [.5, .06, 0]), seg([.5, .06, 0], [.62, 0, 0])); add('bar', g); add('cable', seg([0, 0, 0], [0, 1, 0])) }
      if (has('seat')) { add('fixedSeat', boxLines(.42, .42, .42, 0, .21, -.05)); add('pad', boxLines(.46, .06, .14, 0, 0, 0)) }
      if (has('trap')) add('bar', trapbar());
      if (has('pullbar')) add('fixed', seg([-.7, 2.12, 0], [.7, 2.12, 0]));
      if (has('dipbars')) { const g = new THREE.Group(); for (const sx of [-1, 1]) g.add(seg([sx * .28, 1.05, -.45], [sx * .28, 1.05, .45]), seg([sx * .28, 1.05, -.4], [sx * .28, 0, -.4]), seg([sx * .28, 1.05, .4], [sx * .28, 0, .4])); add('fixed', g) }
      if (has('box')) add('fixed', boxLines(.5, .38, .45, foot.x * .5, .19, .35));
      if (has('box2')) add('fixed', boxLines(.6, .5, .5, 0, .25, .62));
      if (has('bench')) add('fixed', boxLines(.5, .45, .4, 0, .225, -.2));
      if (has('bench2')) add('fixed', boxLines(.32, .42, 1.25, 0, .21, -.25));
      if (has('benchRow') || has('benchFoot')) add('benchDyn', new THREE.Group());
      if (has('wall')) add('fixed', boxLines(1.2, 2.2, .02, 0, 1.1, -.55));
      if (has('blocks')) { const g = new THREE.Group(); g.add(boxLines(.12, .12, .2, 0, 0, 0)); g.add(boxLines(.12, .12, .2, 0, 0, 0)); add('blocks', g) }
      if (has('rope')) add('rope', new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 41 }, () => new THREE.Vector3())), propMat));
      if (has('rope2')) add('rope', new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]), propMat));
    }
    const _X = new THREE.Vector3(1, 0, 0);
    const axW = (bone, x, y, z) => { _m3.extractRotation(BM[BIx[bone]]); return new THREE.Vector3(x, y, z).applyMatrix4(_m3).normalize() };
    function gripAxis(kind, f) {
      const perp = v => { const w = v.clone().sub(f.clone().multiplyScalar(v.dot(f))); return w.lengthSq() < 1e-4 ? null : w.normalize() };
      const lat = axW('spineHi', 1, 0, 0), fwd = axW('spineHi', 0, 0, 1), up = new THREE.Vector3(0, 1, 0);
      if (kind === 'along') return f.clone();
      if (kind === 'fwd') return perp(fwd) || perp(up) || lat;
      if (kind === 'up') return perp(up) || perp(fwd) || lat;
      return perp(lat) || perp(fwd) || lat }
    function updateProps(u) {
      if (!ANIM) return; const o = new THREE.Vector3(...ANIM.off), P = n => pivW(n).add(o);
      const hl = P('hand.L'), hr = P('hand.R'), fl = hl.clone().sub(P('farm.L')).normalize(), fr = hr.clone().sub(P('farm.R')).normalize();
      const gl = hl.clone().add(fl.clone().multiplyScalar(.075)), gr = hr.clone().add(fr.clone().multiplyScalar(.075)), g = ANIM.grip || 'lat';
      const orient = (obj, ax) => obj.quaternion.setFromUnitVectors(_X, ax);
      if (PROPS.dl) { PROPS.dl.position.copy(gl); orient(PROPS.dl, gripAxis(g, fl)) }
      if (PROPS.dr) { PROPS.dr.position.copy(gr); orient(PROPS.dr, gripAxis(g, fr)) }
      if (PROPS.dm) { const m = gl.clone().add(gr).multiplyScalar(.5), f = fl.clone().add(fr).normalize(); PROPS.dm.position.copy(m.add(f.clone().multiplyScalar(.06))); orient(PROPS.dm, f) }
      if (PROPS.bar) { const lat = axW('spineHi', 1, 0, 0); PROPS.bar.position.copy(ANIM.bar === 'back' ? hl.clone().add(hr).multiplyScalar(.5) : gl.clone().add(gr).multiplyScalar(.5)); orient(PROPS.bar, lat) }
      if (PROPS.cable) { const b = PROPS.bar.position, top = 2.7; const a = PROPS.cable.geometry.attributes.position; a.setXYZ(0, b.x, b.y + .06, b.z); a.setXYZ(1, b.x, top, b.z); a.needsUpdate = true }
      if (PROPS.pad) { const k = P('shin.L').add(P('shin.R')).multiplyScalar(.5); PROPS.pad.position.set(k.x, k.y + .1, k.z - .12) }
      if (PROPS.blocks) { PROPS.blocks.children[0].position.set(hl.x, ANIM.benchY / 2, hl.z); PROPS.blocks.children[1].position.set(hr.x, ANIM.benchY / 2, hr.z); PROPS.blocks.children.forEach(c => c.scale.y = ANIM.benchY / .12) }
      if (PROPS.benchDyn && !PROPS.benchDyn.children.length && ANIM.benchSpot) { const b = ANIM.benchSpot; PROPS.benchDyn.add(boxLines(b.w, b.h, b.d, b.x, b.h / 2, b.z)) }
      if (PROPS.rope) { const pts = PROPS.rope.geometry.attributes.position, n = pts.count;
        if (n === 4) { const anc = new THREE.Vector3((gl.x + gr.x) / 2, 1.62, Math.max(gl.z, gr.z) + 1.4); pts.setXYZ(0, gl.x, gl.y, gl.z); pts.setXYZ(1, anc.x, anc.y, anc.z); pts.setXYZ(2, anc.x, anc.y, anc.z); pts.setXYZ(3, gr.x, gr.y, gr.z) }
        else { const ph = (u == null ? 0 : u) * 6.2832, mid = gl.clone().add(gr).multiplyScalar(.5), R = 1.06, cy = 1.0;
          const apex = new THREE.Vector3(mid.x, cy + Math.cos(ph) * R, mid.z + Math.sin(ph) * .62);
          for (let k = 0; k < n; k++) { const t = k / (n - 1), w = Math.pow(Math.sin(t * Math.PI), .75), b = gl.clone().lerp(gr, t), p = b.add(apex.clone().sub(mid).multiplyScalar(w));
            pts.setXYZ(k, p.x, Math.max(.008, p.y), p.z) } }
        pts.needsUpdate = true }
    }
    function play(name) {
      if (!RIG) return false; const A = ANIMS[name]; if (!A) return false;
      if (!ANIM) animRest.set(tgt);
      ANIM = Object.assign({ name }, A, { K: A.keys.map(([ph, pose]) => { const { D, L: Ld, ...rest } = pose; return { ph, b: expand(rest), d: expandD(D), l: expandD(Ld), r: pose.root || {} } }), pin0: null });
      moving = false; hScale = hScaleT; grp.scale.setScalar(hScale);
      animT0 = (performance.now() - t0) / 1000; buildProps(A.prop);
      { const P = A.prop, K = Array.isArray(P) ? P : [P];
        if (K.includes('benchRow')) { frameAt(0); const o = new THREE.Vector3(...ANIM.off), kn = pivW('shin.L').add(o), hd = pivW('hand.L').add(o), ft = pivW('foot.L').add(o);
          const z0 = Math.min(kn.z, hd.z, ft.z) - .12, z1 = Math.max(kn.z, hd.z, ft.z) + .12, top = Math.min(kn.y, hd.y) - .06; ANIM.benchSpot = { w: .34, h: Math.max(.2, top), d: z1 - z0, x: (kn.x + hd.x) / 2, z: (z0 + z1) / 2 } }
        if (K.includes('benchFoot')) { frameAt(0); const o = new THREE.Vector3(...ANIM.off), ft = pivW('foot.R').add(o); ANIM.benchSpot = { w: .34, h: Math.max(.2, ft.y - .05), d: .5, x: ft.x, z: ft.z - .08 } } }
      measureAnim();
      if (A.view != null) { const k = Math.round((yaw - A.view) / 6.2832); yBase = yawT = A.view + k * 6.2832; vel = 0; sway = false }
      return true }
    function stopAnim() { if (!ANIM) return; ANIM = null; buildProps(null); cur.set(animRest); refresh() }
    const FACE = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2, three: .45, threeBack: Math.PI - .55 };
    const api = {
      regions: REG,
      set(p) { solve(p, tgt); if (ANIM) { animRest.set(tgt); hScale = hScaleT = cl(p.height || 1, .85, 1.2); grp.scale.setScalar(hScale) } DEF = cl(p.def || 0, 0, 1); { const L = .35 + .65 * DEF; shellMat.uniforms.uLit.value = L; dots.material.uniforms.uLit.value = L } hScaleT = cl(p.height || 1, .85, 1.2); hair.visible = false; moving = true },
      highlight(map, opt) { HL = map || {}; SMOOTH = opt && opt.smooth != null ? opt.smooth : 4; DIM = opt && opt.dim || 0; shellMat.uniforms.uDim.value = DIM; applyHL() },
      labels(list) { setLabels(list || []) },
      face(name, swayOn = true) { if (FACE[name] == null || drag) return; let target = FACE[name]; const k = Math.round((yaw - target) / 6.2832); yBase = yawT = target + k * 6.2832; vel = 0; swayT0 = (performance.now() - t0) / 1000; sway = swayOn; userAt = performance.now() - 7000 },
      focus(name) { focusR = name || null;
        if (focusR) { const y = focusCalc(); if (y != null) { const k = Math.round((yaw - y) / 6.2832); yBase = yawT = y + k * 6.2832 } vel = 0; sway = false; pitchT = .04 }
        else { sway = true; swayT0 = (performance.now() - t0) / 1000; userAt = performance.now() - 7000 } },
      play(name) { return play(name) }, phase(u) { if (ANIM) ANIM.fixU = u }, stop() { stopAnim() }, get anims() { return Object.keys(ANIMS) }, get hasRig() { return !!RIG },
      onPick: null, onLabel: null
    };
    H = D.height || 1.67; fit();
    return api;
  }
  return { create };
})();
