import * as THREE from 'three';

/* ============================================================================
   Helpers
   ========================================================================== */
const $ = (s, root = document) => root.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

function cleanSeq(raw) {
  return raw.split(/\r?\n/).filter((l) => !l.trim().startsWith('>')).join('').replace(/[^A-Za-z]/g, '').toUpperCase();
}
function guessType(s) {
  if (!s) return '–';
  let n = 0; for (const c of s) if ('ACGTUN'.includes(c)) n++;
  if (n / s.length >= 0.9) return s.includes('U') && !s.includes('T') ? 'RNA' : 'DNA';
  return 'Protein';
}

/* Colours */
const NUC = { A: 0x4ade80, T: 0xf87171, U: 0xf472b6, G: 0xfbbf24, C: 0x60a5fa, N: 0x94a3b8 };
const COMP = { A: 'T', T: 'A', U: 'A', G: 'C', C: 'G', N: 'N' };
const aaColor = (c) => ('AVILMFWC'.includes(c) ? 0xfb923c : 'KRH'.includes(c) ? 0x60a5fa : 'DE'.includes(c) ? 0xf87171 : 0x2dd4bf);
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

/* ============================================================================
   3D scene
   ========================================================================== */
const canvas = $('#bg');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x060914, 0.022);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
camera.position.set(0, 0, 18);

scene.add(new THREE.AmbientLight(0xaab8ff, 0.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(5, 8, 10); scene.add(sun);
const glow = new THREE.PointLight(0x22d3ee, 40, 40); glow.position.set(-6, 0, 6); scene.add(glow);
const glow2 = new THREE.PointLight(0xf472b6, 30, 40); glow2.position.set(6, 4, 4); scene.add(glow2);

/* Drifting particles */
const P = 900;
const pPos = new Float32Array(P * 3);
for (let i = 0; i < P; i++) { pPos[i * 3] = (Math.random() - 0.5) * 80; pPos[i * 3 + 1] = (Math.random() - 0.5) * 50; pPos[i * 3 + 2] = (Math.random() - 0.5) * 50 - 5; }
const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.09, color: 0x8ea2ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
scene.add(particles);

/* Helix rig. Axis is vertical; a window of N bases slides along the sequence. */
const N = 56, RISE = 0.28, TURN = Math.PI / 5, R0 = 1.5;
const rig = new THREE.Group(); scene.add(rig);

const beadGeo = new THREE.SphereGeometry(0.2, 20, 14);
const rungGeo = new THREE.BoxGeometry(1, 0.07, 0.07); rungGeo.translate(0.5, 0, 0); // spans x: 0..1
const mat = () => new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.15 });
const mk = (geo) => { const m = new THREE.InstancedMesh(geo, mat(), N); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; rig.add(m); return m; };
const beadsA = mk(beadGeo), beadsB = mk(beadGeo), rungsA = mk(rungGeo), rungsB = mk(rungGeo);

const lineA = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x8ea2ff, transparent: true, opacity: 0.35 }));
const lineB = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x8ea2ff, transparent: true, opacity: 0.35 }));
lineA.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
lineB.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
lineA.frustumCulled = lineB.frustumCulled = false;
rig.add(lineA, lineB);

/* State shared by UI + animation */
const S = {
  seq: '', type: 'DNA', isProt: false, isOrf: new Uint8Array(0),
  off: 0, lastBase: -1, spin: 0, pulse: 0, energy: 0, hold: 0,
  mouse: { x: 0, y: 0, tx: 0, ty: 0 }, scrollY: 0, scrollV: 0,
};
const DEMO = 'ATGGCGACGTTAGCCGGATCCTAGGCTAATGCGTACCGATTGACGGCTAACGTTAGCATGGCCATCGGATTAC';

function setHelixSequence(seq, type) {
  S.seq = seq && seq.length ? seq : DEMO;
  S.type = seq && seq.length ? type : 'DNA';
  S.isProt = S.type === 'Protein';
  S.isOrf = new Uint8Array(S.seq.length);
  S.lastBase = -1;
  S.pulse = Math.max(S.pulse, 0.7);
}
function markOrfs(orfs) {
  S.isOrf = new Uint8Array(S.seq.length);
  for (const o of orfs) for (let p = o.start - 1; p < o.end && p < S.isOrf.length; p++) S.isOrf[p] = 1;
  S.lastBase = -1;
}

const _c = new THREE.Color(), _w = new THREE.Color(0xffffff);
function recolor(base) {
  const L = S.seq.length;
  for (let i = 0; i < N; i++) {
    const g = (base + i) % L, ch = S.seq[g];
    const ca = S.isProt ? aaColor(ch) : (NUC[ch] ?? NUC.N);
    const cb = S.isProt ? ca : (NUC[COMP[ch] ?? 'N'] ?? NUC.N);
    const orf = S.isOrf[g] ? 0.4 : 0;
    _c.setHex(ca).lerp(_w, orf); beadsA.setColorAt(i, _c); rungsA.setColorAt(i, _c);
    _c.setHex(cb).lerp(_w, orf); beadsB.setColorAt(i, _c); rungsB.setColorAt(i, _c);
  }
  for (const m of [beadsA, beadsB, rungsA, rungsB]) m.instanceColor.needsUpdate = true;
}

const dummy = new THREE.Object3D();
function updateHelix(t, dt) {
  const L = S.seq.length;
  if (!L) return;
  const speed = calm ? 0.5 : 3 + S.energy * 9 + S.scrollV * 0.02 + S.hold * 6;
  S.off += dt * speed;
  S.spin += dt * (calm ? 0.1 : 0.45 + S.energy * 1.6 + S.hold * 1.5);
  const base = Math.floor(S.off), frac = S.off - base;
  if (base !== S.lastBase) { S.lastBase = base; recolor(base); }

  const pa = lineA.geometry.attributes.position, pb = lineB.geometry.attributes.position;
  for (let i = 0; i < N; i++) {
    const g = base + i, theta = g * TURN + S.spin;
    const y = (i - N / 2 - frac) * RISE;
    const wave = calm ? 0 : S.pulse * Math.sin(i * 0.4 - t * 5);
    const r = R0 * (1 + 0.2 * wave);
    const env = smooth(i - frac, 0, 7) * smooth(N - 1 - i + frac, 0, 7);
    const orf = S.isOrf[g % L] ? 1.5 : 1;
    const s = env * orf * (1 + 0.25 * wave);

    const ax = r * Math.cos(theta), az = r * Math.sin(theta);
    const bx = -ax, bz = -az;

    dummy.rotation.set(0, 0, 0);
    dummy.position.set(ax, y, az); dummy.scale.setScalar(s); dummy.updateMatrix(); beadsA.setMatrixAt(i, dummy.matrix);
    pa.setXYZ(i, ax, y, az);
    if (S.isProt) { dummy.scale.setScalar(0); } else { dummy.position.set(bx, y, bz); }
    dummy.updateMatrix(); beadsB.setMatrixAt(i, dummy.matrix);
    pb.setXYZ(i, bx, S.isProt ? 1e4 : y, bz);

    // rungs: half-rungs from the axis out to each strand
    dummy.position.set(0, y, 0);
    dummy.rotation.set(0, -theta, 0);
    const len = S.isProt ? r * 0.55 : r;
    dummy.scale.set(len * env, env, env); dummy.updateMatrix(); rungsA.setMatrixAt(i, dummy.matrix);
    dummy.rotation.set(0, -(theta + Math.PI), 0);
    dummy.scale.set(S.isProt ? 0 : len * env, env, env); dummy.updateMatrix(); rungsB.setMatrixAt(i, dummy.matrix);
  }
  for (const m of [beadsA, beadsB, rungsA, rungsB]) m.instanceMatrix.needsUpdate = true;
  pa.needsUpdate = pb.needsUpdate = true;
  lineB.visible = !S.isProt;
}

/* Layout: helix sits in the empty left column on desktop, centred and dim on mobile */
function layout() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const visH = 2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360), visW = visH * camera.aspect;
  if (w > 900) {
    const copy = $('.hero-copy');
    const left = copy ? copy.getBoundingClientRect().left : w * 0.4;
    const px = Math.max(left / 2, 80);
    rig.position.x = ((px / w) * 2 - 1) * (visW / 2);
    rig.scale.setScalar(Math.min(1, (visH * 0.92) / (N * RISE)));
  } else {
    rig.position.x = 0;
    rig.scale.setScalar(Math.min(1, (visH * 0.92) / (N * RISE)));
  }
}
addEventListener('resize', layout);
document.fonts?.ready.then(layout);

/* Reactivity: mouse, scroll, clicks */
let lastMX = 0, lastMY = 0;
addEventListener('pointermove', (e) => {
  S.mouse.tx = (e.clientX / innerWidth) * 2 - 1;
  S.mouse.ty = (e.clientY / innerHeight) * 2 - 1;
  const speed = Math.hypot(e.clientX - lastMX, e.clientY - lastMY);
  lastMX = e.clientX; lastMY = e.clientY;
  S.energy = clamp(S.energy + speed * 0.0035);
});
addEventListener('pointerdown', () => { S.pulse = Math.max(S.pulse, 0.9); });
let lastScroll = 0;
addEventListener('scroll', () => { S.scrollV += (scrollY - lastScroll); lastScroll = scrollY; S.scrollY = scrollY; }, { passive: true });

const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  if (document.hidden) { clock.getDelta(); return; }
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;

  S.energy *= Math.exp(-dt * 1.4);
  S.pulse *= Math.exp(-dt * 0.9);
  S.scrollV *= Math.exp(-dt * 4);
  S.mouse.x += (S.mouse.tx - S.mouse.x) * 0.06;
  S.mouse.y += (S.mouse.ty - S.mouse.y) * 0.06;

  const sc = clamp(S.scrollY / innerHeight, 0, 3);
  rig.rotation.y = S.mouse.x * 0.6 + sc * 0.4;
  rig.rotation.x = S.mouse.y * 0.22;
  rig.rotation.z = -0.12 + S.mouse.x * 0.1;
  rig.position.y = sc * 3.2;
  camera.position.x = S.mouse.x * 0.8;
  camera.position.y = -S.mouse.y * 0.5;
  camera.lookAt(0, 0, 0);

  particles.rotation.y = t * 0.012 + S.mouse.x * 0.05;
  particles.rotation.x = S.mouse.y * 0.03;
  glow.position.x = -6 + Math.sin(t * 0.6) * 4 + S.mouse.x * 5;
  glow.position.y = Math.cos(t * 0.5) * 4 - S.mouse.y * 4;
  glow2.intensity = 30 + S.pulse * 60;

  updateHelix(t, dt);
  renderer.render(scene, camera);
}

/* Legend */
$('#legend').innerHTML = [['A', NUC.A], ['T/U', NUC.T], ['G', NUC.G], ['C', NUC.C]]
  .map(([l, c]) => `<li><i style="background:${hex(c)}"></i>${l}</li>`).join('');

/* ============================================================================
   UI
   ========================================================================== */
const ta = $('#seq'), typeSel = $('#type-sel'), minOrf = $('#min-orf');
const goBtn = $('#go'), errBox = $('#err'), pill = $('#live-pill');
let analysis = null, blastTimer = null;

const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
const observeReveals = () => document.querySelectorAll('.reveal:not(.in)').forEach((n) => io.observe(n));

function showErr(msg) { errBox.textContent = msg || ''; errBox.hidden = !msg; }

let typingTimer;
function onInput() {
  const seq = cleanSeq(ta.value);
  const type = typeSel.value || guessType(seq);
  $('#live-type').textContent = seq ? type : '–';
  $('#live-len').textContent = fmt(seq.length);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => setHelixSequence(seq, type), 120);
  S.pulse = Math.max(S.pulse, 0.5);
}
ta.addEventListener('input', onInput);
typeSel.addEventListener('change', onInput);

let SAMPLES = null;
async function loadSample(kind) {
  if (kind === 'clear') { ta.value = ''; onInput(); return; }
  try {
    SAMPLES ??= await (await fetch('/api/samples')).json();
    ta.value = SAMPLES[kind]; typeSel.value = ''; onInput();
  } catch { showErr('Could not load the sample.'); }
}
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('; ') : `Request failed (${res.status})`);
  }
  return data;
}

/* ---------- Analyze ---------- */
goBtn.addEventListener('click', analyze);
async function analyze() {
  showErr('');
  if (!cleanSeq(ta.value)) { showErr('Paste a sequence first, or try one of the samples.'); return; }
  goBtn.disabled = true; goBtn.textContent = 'Analyzing…'; S.hold = 1;
  try {
    const data = await api('/api/analyze', { sequence: ta.value, seq_type: typeSel.value || null, min_orf: Number(minOrf.value) || 100 });
    analysis = data;
    setHelixSequence(cleanSeq(ta.value), data.qc.seq_type === 'Unknown' ? guessType(cleanSeq(ta.value)) : data.qc.seq_type);
    markOrfs(data.orfs);
    S.pulse = 1.6;
    renderResults(data);
    $('#results').hidden = false;
    observeReveals();
    $('#results').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  } catch (e) { showErr(e.message); }
  finally { goBtn.disabled = false; goBtn.textContent = 'Analyze'; S.hold = 0; }
}

function statCard(k, v, unit = '', cls = '', extra = '') {
  const d = el('div', `card stat reveal ${cls}`, `${extra}<div class="k">${k}</div><div class="v">${v}${unit ? `<small>${unit}</small>` : ''}</div>`);
  return d;
}
function countUp(node, to, dec = 0, ms = 900) {
  const t0 = performance.now();
  const step = (now) => {
    const p = clamp((now - t0) / ms), e = 1 - Math.pow(1 - p, 3);
    node.firstChild.nodeValue = (to * e).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderResults(d) {
  const qc = d.qc, unit = qc.seq_type === 'Protein' ? 'aa' : 'bp';
  const stats = $('#stats'); stats.innerHTML = '';

  stats.append(statCard('Status', qc.is_valid ? 'Valid' : 'Failed QC', '', qc.is_valid ? 'ok' : 'bad'));
  stats.append(statCard('Type', esc(qc.seq_type)));
  const len = statCard('Length', '0', unit); stats.append(len);
  if (qc.gc_content != null) {
    const C = 2 * Math.PI * 30, off = C * (1 - qc.gc_content / 100);
    const gauge = `<svg class="gauge" viewBox="0 0 74 74"><defs><linearGradient id="g"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs>
      <circle class="t" cx="37" cy="37" r="30"/><circle class="f" cx="37" cy="37" r="30" transform="rotate(-90 37 37)" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-to="${off}"/></svg>`;
    const gc = statCard('GC content', '0', '%', '', gauge); stats.append(gc);
    requestAnimationFrame(() => setTimeout(() => { const f = gc.querySelector('.f'); if (f) f.style.strokeDashoffset = f.dataset.to; }, 250));
    gc.querySelector('.v').firstChild.nodeValue = '0';
    setTimeout(() => countUp(gc.querySelector('.v').firstChild, qc.gc_content, 1), 150);
  }
  const mw = statCard('Mol. weight', '0', 'Da'); stats.append(mw);
  stats.append(statCard('Ambiguous', fmt(qc.ambiguous_count)));
  if (qc.seq_type === 'DNA' || qc.seq_type === 'RNA') stats.append(statCard('ORFs found', fmt(d.orf_count)));
  len.querySelector('.v').firstChild.nodeValue = '0';
  setTimeout(() => { countUp(len.querySelector('.v').firstChild, qc.length); if (qc.molecular_weight) countUp(mw.querySelector('.v').firstChild, qc.molecular_weight, 0, 1100); else mw.querySelector('.v').firstChild.nodeValue = '–'; }, 150);

  // composition
  const comp = $('#comp'); comp.innerHTML = '';
  const total = Object.values(qc.composition).reduce((a, b) => a + b, 0) || 1;
  const rows = Object.entries(qc.composition).sort((a, b) => b[1] - a[1]).slice(0, 12);
  for (const [k, v] of rows) {
    const color = hex(qc.seq_type === 'Protein' ? aaColor(k) : (NUC[k] ?? NUC.N));
    const row = el('div', 'bar-row', `<span>${esc(k)}</span><div class="bar"><i style="background:${color}"></i></div><span>${(v / total * 100).toFixed(1)}%</span>`);
    comp.append(row);
    setTimeout(() => { row.querySelector('i').style.width = `${(v / total) * 100 / (rows[0][1] / total) * 0.95}%`; }, 200);
  }

  // issues
  const iss = $('#issues'); iss.innerHTML = '';
  if (!qc.issues.length) iss.append(el('li', 'good', 'No quality issues detected.'));
  qc.issues.forEach((m) => iss.append(el('li', '', esc(m))));
  $('#reco').textContent = d.recommendation;

  renderOrfs(d);
  // reset BLAST panel
  clearInterval(blastTimer);
  $('#blast-status').hidden = true; $('#blast-out').innerHTML = '';
  const bb = $('#blast-btn'); bb.disabled = !qc.is_valid; bb.textContent = 'Search NCBI BLAST';
  pill.textContent = 'analysis ready'; pill.classList.remove('busy');
}

/* ---------- ORF map ---------- */
function renderOrfs(d) {
  const card = $('#orf-card'), isNuc = ['DNA', 'RNA'].includes(d.qc.seq_type);
  card.hidden = !isNuc; if (!isNuc) return;
  $('#orf-count').textContent = d.orf_count ? `${fmt(d.orf_count)} found${d.orf_count > d.orfs.length ? ` · showing top ${d.orfs.length}` : ''}` : '';
  const L = d.qc.length, W = 1000;
  const sx = (p) => (p / L) * W;
  let svg = `<svg viewBox="0 0 ${W} 96" preserveAspectRatio="none">
    <line x1="0" x2="${W}" y1="48" y2="48" stroke="rgba(255,255,255,.18)" stroke-dasharray="4 6"/>
    <text x="4" y="12" fill="#8e9ac0" font-size="10" font-family="monospace">+ strand</text>
    <text x="4" y="92" fill="#8e9ac0" font-size="10" font-family="monospace">− strand</text>`;
  d.orfs.forEach((o, i) => {
    const y = o.strand === 1 ? 16 + (i % 2) * 13 : 54 + (i % 2) * 13;
    const color = o.strand === 1 ? '#22d3ee' : '#f472b6';
    svg += `<rect class="orf" data-i="${i}" x="${sx(o.start - 1).toFixed(1)}" y="${y}" width="${Math.max(2, sx(o.end - o.start + 1)).toFixed(1)}" height="10" rx="3" fill="${color}" style="color:${color}"><title>ORF ${i + 1}: ${o.start}–${o.end} (${o.length} nt)</title></rect>`;
  });
  $('#orf-map').innerHTML = svg + '</svg>';

  const tbl = $('#orf-table');
  tbl.innerHTML = '<thead><tr><th>#</th><th>Strand</th><th>Frame</th><th>Start</th><th>End</th><th>Length (nt)</th><th>Protein (aa)</th></tr></thead>';
  const tb = el('tbody');
  d.orfs.forEach((o, i) => tb.append(el('tr', '', `<td>${i + 1}</td><td>${o.strand === 1 ? '+' : '−'}</td><td>${o.frame}</td><td>${fmt(o.start)}</td><td>${fmt(o.end)}</td><td>${fmt(o.length)}</td><td>${fmt(o.protein_length)}</td>`)));
  tbl.append(tb);

  const select = (i) => {
    const o = d.orfs[i]; if (!o) return;
    document.querySelectorAll('#orf-map rect.orf').forEach((r) => r.classList.toggle('sel', Number(r.dataset.i) === i));
    $('#orf-detail').innerHTML = `<b>ORF ${i + 1}</b> · ${o.strand === 1 ? '+' : '−'} strand · frame ${o.frame} · ${fmt(o.start)}–${fmt(o.end)} · ${fmt(o.protein_length)} aa${o.protein_truncated ? ' (preview truncated)' : ''}<span class="prot">${esc(o.protein)}</span>`;
    S.off = Math.max(0, o.start - N / 2); S.lastBase = -1; S.pulse = 1.2; // fly the helix to this ORF
  };
  $('#orf-map').onclick = (e) => { const r = e.target.closest('rect.orf'); if (r) select(Number(r.dataset.i)); };
  tb.onclick = (e) => { const tr = e.target.closest('tr'); if (tr) select([...tb.children].indexOf(tr)); };
  if (d.orfs.length) select(0);
  else $('#orf-detail').textContent = 'No ORFs at this minimum length. Try lowering "Min ORF".';
}

/* ---------- BLAST ---------- */
$('#blast-btn').addEventListener('click', startBlast);
async function startBlast() {
  if (!analysis) return;
  const btn = $('#blast-btn'), box = $('#blast-status'), out = $('#blast-out');
  out.innerHTML = ''; box.hidden = false; box.className = 'blast-status run'; box.textContent = 'Submitting to NCBI…';
  btn.disabled = true; btn.textContent = 'Searching…';
  pill.textContent = 'BLAST running'; pill.classList.add('busy'); S.hold = 0.6;
  try {
    const { job_id } = await api('/api/blast', { sequence: ta.value, seq_type: analysis.qc.seq_type });
    clearInterval(blastTimer);
    const poll = async () => {
      try {
        const j = await api(`/api/blast/${job_id}`);
        if (j.status === 'done') { finishBlast(j.result); }
        else if (j.status === 'error') { failBlast(j.error); }
        else { box.textContent = `${j.status === 'queued' ? 'Queued' : 'Waiting for NCBI'} · ${Math.round(j.elapsed)}s elapsed`; }
      } catch (e) { failBlast(e.message); }
    };
    blastTimer = setInterval(poll, 4000); poll();
  } catch (e) { failBlast(e.message); }
}
function failBlast(msg) {
  clearInterval(blastTimer); S.hold = 0; pill.textContent = 'live helix'; pill.classList.remove('busy');
  const box = $('#blast-status'); box.hidden = false; box.className = 'blast-status fail'; box.textContent = `BLAST failed: ${msg}`;
  const btn = $('#blast-btn'); btn.disabled = false; btn.textContent = 'Retry BLAST';
}
function finishBlast(r) {
  clearInterval(blastTimer); S.hold = 0; S.pulse = 1.8;
  pill.textContent = 'analysis ready'; pill.classList.remove('busy');
  $('#blast-status').hidden = true;
  const btn = $('#blast-btn'); btn.disabled = false; btn.textContent = 'Run again';
  const out = $('#blast-out');
  let html = r.is_novel
    ? `<div class="verdict novel"><b>Novel or divergent.</b> ${r.blast_hits.length ? `Best match is only ${r.blast_hits[0].identity.toFixed(1)}% identical.` : 'No BLAST hits found.'} ${esc(r.recommendation)}</div>`
    : `<div class="verdict known"><b>Found in the database.</b> ${esc(r.recommendation)}</div>`;

  if (r.blast_hits.length) {
    html += '<div class="table-wrap"><table><thead><tr><th>Accession</th><th>Description</th><th>Species</th><th>Identity</th><th>E-value</th><th>Bits</th></tr></thead><tbody>';
    for (const h of r.blast_hits) {
      html += `<tr><td><code>${esc(h.accession)}</code></td><td class="wrapc">${esc(h.definition)}</td><td>${esc(h.species)}</td>
        <td><span class="mini"><i style="width:${clamp(h.identity, 0, 100)}%"></i></span>${h.identity.toFixed(1)}%</td><td>${h.e_value.toExponential(1)}</td><td>${h.bit_score.toFixed(0)}</td></tr>`;
    }
    html += '</tbody></table></div>';
  }
  const a = r.best_annotation;
  if (a) {
    html += `<div class="anno"><div><b>${esc(a.organism)}</b> · <code>${esc(a.accession)}</code> · ${fmt(a.sequence_length)} residues</div><div>${esc(a.description)}</div>`;
    for (const f of a.features.slice(0, 6)) {
      const q = f.qualifiers || {}, name = q.gene || q.product || q.note || '';
      html += `<div class="feat">${esc(f.type)} ${esc(f.location)} ${name ? '· ' + esc(Array.isArray(name) ? name[0] : name) : ''}</div>`;
    }
    for (const ref of a.references.slice(0, 2)) html += `<div class="feat">ref: ${esc(ref.title || '')} (${esc(ref.journal || '')})</div>`;
    html += '</div>';
  }
  out.innerHTML = html;
}

/* ============================================================================
   Boot
   ========================================================================== */
setHelixSequence('', 'DNA');
layout();
observeReveals();
requestAnimationFrame(frame);
