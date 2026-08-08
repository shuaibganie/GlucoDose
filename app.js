/* GlucoDose — bolus calculator logic
   All dosing math runs on values the user enters in Settings (from their
   prescribed plan). This app performs arithmetic only — it never invents
   or adjusts a ratio, and always shows its working. */

const STORE_KEY = 'glucodose.settings.v1';
const LOG_KEY = 'glucodose.log.v1';

const defaultSettings = {
  basalDose: '', basalName: '',
  icr: '', isf: '', target: '', dia: 4, rapidName: ''
};

let settings = loadSettings();
let entries = loadLog();

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? { ...defaultSettings, ...JSON.parse(raw) } : { ...defaultSettings };
  } catch { return { ...defaultSettings }; }
}
function saveSettings() { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); }

function loadLog() {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
function saveLog() { localStorage.setItem(LOG_KEY, JSON.stringify(entries)); }

/* ---------------- navigation ---------------- */
const screens = {
  calc: { title: 'Bolus', sub: 'Calculate your mealtime dose' },
  history: { title: 'History', sub: 'Boluses, carbs & glucose log' },
  settings: { title: 'Settings', sub: 'Ratios, targets & basal' }
};

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => switchScreen(btn.dataset.screen));
});

function switchScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-' + name).classList.add('active');
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.screen === name));
  document.getElementById('navTitle').textContent = screens[name].title;
  document.getElementById('navSub').textContent = screens[name].sub;
  if (name === 'history') renderHistory();
  if (name === 'settings') fillSettingsForm();
}

/* ---------------- IOB (insulin on board) ---------------- */
// Simplified linear decay model over the configured DIA window.
// This is an estimate, not a clinical IOB curve — used to flag stacking risk.
function currentIOB() {
  const dia = parseFloat(settings.dia) || 4;
  const now = Date.now();
  let iob = 0;
  for (const e of entries) {
    if (e.type !== 'bolus' || !e.units) continue;
    const hoursAgo = (now - e.ts) / 3600000;
    if (hoursAgo >= 0 && hoursAgo < dia) {
      iob += e.units * (1 - hoursAgo / dia);
    }
  }
  return iob;
}

/* ---------------- calculator ---------------- */
const bgInput = document.getElementById('bgInput');
const carbInput = document.getElementById('carbInput');
const doseValue = document.getElementById('doseValue');
const chipCarb = document.getElementById('chipCarb');
const chipCorr = document.getElementById('chipCorr');
const chipIob = document.getElementById('chipIob');
const doseNote = document.getElementById('doseNote');
const ringCarb = document.getElementById('ringCarb');
const ringCorr = document.getElementById('ringCorr');
const iobBanner = document.getElementById('iobBanner');

const CIRC = 2 * Math.PI * 94; // 590.6

function roundToHalf(n) { return Math.round(n * 2) / 2; }

function computeDose() {
  const bg = parseFloat(bgInput.value);
  const carbs = parseFloat(carbInput.value);
  const icr = parseFloat(settings.icr);
  const isf = parseFloat(settings.isf);
  const target = parseFloat(settings.target);
  const iob = currentIOB();

  const hasRatios = icr > 0 && isf > 0 && !isNaN(target);
  let carbDose = 0, corrDose = 0, note = '', noteClass = '';

  if (!hasRatios) {
    note = 'Set your carb ratio, correction factor and target BG in Settings first.';
  } else {
    carbDose = (carbs > 0) ? carbs / icr : 0;

    if (!isNaN(bg)) {
      if (bg < 4.0) {
        noteClass = 'danger';
        note = 'This reading is in hypo range. Treat the low first (fast-acting carbs, recheck in 15 min) before considering any bolus.';
      } else if (bg < target) {
        noteClass = 'low';
        corrDose = 0;
        note = 'Below your target — no correction added.';
      } else if (bg > target) {
        corrDose = (bg - target) / isf;
      }
    }
  }

  let total = Math.max(0, carbDose + corrDose - iob);
  total = roundToHalf(total);

  doseValue.textContent = total.toFixed(1);
  chipCarb.textContent = carbDose.toFixed(1) + 'u';
  chipCorr.textContent = Math.max(0, corrDose).toFixed(1) + 'u';
  chipIob.textContent = iob.toFixed(1) + 'u';

  // ring segments proportional to carb vs correction (of pre-IOB total)
  const rawTotal = carbDose + Math.max(0, corrDose);
  const carbFrac = rawTotal > 0 ? carbDose / rawTotal : 0;
  const corrFrac = rawTotal > 0 ? Math.max(0, corrDose) / rawTotal : 0;
  const shown = rawTotal > 0 ? Math.min(1, total > 0 ? total / rawTotal : 0) : 0;
  ringCarb.setAttribute('stroke-dasharray', `${CIRC * carbFrac * (rawTotal ? 1 : 0)} ${CIRC}`);
  ringCorr.setAttribute('stroke-dasharray', `${CIRC * corrFrac} ${CIRC}`);
  ringCorr.style.strokeDashoffset = -(CIRC * carbFrac);

  if (!note && bg > 0 && bg >= target && iob > 0.05) {
    note = `Correction reduced for ${iob.toFixed(1)}u already on board.`;
    noteClass = 'warn';
  }
  if (!note) note = hasRatios ? 'Enter your blood glucose and carbs.' : note;

  doseNote.textContent = note;
  doseNote.className = 'dose-note' + (noteClass ? ' ' + noteClass : '');

  if (iob > 0.1) {
    iobBanner.style.display = 'flex';
    iobBanner.innerHTML = `⚠️ <span><strong>${iob.toFixed(1)}u</strong> of rapid-acting insulin still active from a recent dose — factored into this calculation.</span>`;
  } else {
    iobBanner.style.display = 'none';
  }

  return { bg, carbs, carbDose, corrDose: Math.max(0, corrDose), iob, total, hasRatios };
}

[bgInput, carbInput].forEach(el => el.addEventListener('input', computeDose));

document.getElementById('clearBtn').addEventListener('click', () => {
  bgInput.value = ''; carbInput.value = '';
  computeDose();
});

document.getElementById('logBtn').addEventListener('click', () => {
  const d = computeDose();
  if (!d.hasRatios) { alert('Add your carb ratio, correction factor and target BG in Settings first.'); return; }
  if (isNaN(d.bg) && !(d.carbs > 0)) { alert('Enter a blood glucose reading and/or carbs to log a dose.'); return; }
  entries.unshift({
    id: crypto.randomUUID(),
    type: 'bolus',
    ts: Date.now(),
    bg: isNaN(d.bg) ? null : d.bg,
    carbs: isNaN(d.carbs) ? 0 : d.carbs,
    carbDose: d.carbDose,
    corrDose: d.corrDose,
    iob: d.iob,
    units: d.total,
    label: document.getElementById('mealSelect').value
  });
  saveLog();
  bgInput.value = ''; carbInput.value = '';
  computeDose();
  switchScreen('history');
});

/* ---------------- settings ---------------- */
function fillSettingsForm() {
  document.getElementById('basalDose').value = settings.basalDose || '';
  document.getElementById('basalName').value = settings.basalName || '';
  document.getElementById('icrInput').value = settings.icr || '';
  document.getElementById('isfInput').value = settings.isf || '';
  document.getElementById('targetInput').value = settings.target || '';
  document.getElementById('diaInput').value = settings.dia || 4;
  document.getElementById('rapidName').value = settings.rapidName || '';
}

const settingsFields = [
  ['basalDose', 'basalDose'], ['basalName', 'basalName'],
  ['icrInput', 'icr'], ['isfInput', 'isf'], ['targetInput', 'target'],
  ['diaInput', 'dia'], ['rapidName', 'rapidName']
];
settingsFields.forEach(([id, key]) => {
  document.getElementById(id).addEventListener('change', e => {
    settings[key] = e.target.value;
    saveSettings();
    computeDose();
  });
});

document.getElementById('logBasalBtn').addEventListener('click', () => {
  const dose = parseFloat(settings.basalDose);
  if (!(dose > 0)) { alert('Enter your daily basal dose above first.'); return; }
  entries.unshift({
    id: crypto.randomUUID(),
    type: 'basal',
    ts: Date.now(),
    units: dose,
    label: settings.basalName || 'Basal'
  });
  saveLog();
  alert('Basal dose logged.');
});

document.getElementById('exportBtn').addEventListener('click', () => {
  if (!entries.length) { alert('No entries to export yet.'); return; }
  const rows = [['Date', 'Time', 'Type', 'Label', 'Blood glucose (mmol/L)', 'Carbs (g)', 'Carb dose (u)', 'Correction dose (u)', 'IOB (u)', 'Total units']];
  entries.slice().reverse().forEach(e => {
    const d = new Date(e.ts);
    rows.push([
      d.toLocaleDateString(), d.toLocaleTimeString(),
      e.type, e.label || '',
      e.bg ?? '', e.carbs ?? '',
      e.carbDose !== undefined ? e.carbDose.toFixed(2) : '',
      e.corrDose !== undefined ? e.corrDose.toFixed(2) : '',
      e.iob !== undefined ? e.iob.toFixed(2) : '',
      e.units
    ]);
  });
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `glucodose-log-${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('resetBtn').addEventListener('click', () => {
  if (confirm('This will permanently delete all logged entries and settings from this device. Continue?')) {
    localStorage.removeItem(STORE_KEY);
    localStorage.removeItem(LOG_KEY);
    settings = { ...defaultSettings };
    entries = [];
    fillSettingsForm();
    computeDose();
    renderHistory();
    alert('All data cleared.');
  }
});

/* ---------------- history ---------------- */
let activeRange = '7';
document.querySelectorAll('#rangeToggle button').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#rangeToggle button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeRange = btn.dataset.range;
    renderHistory();
  });
});

function rangeMs() {
  if (activeRange === '7') return 7 * 86400000;
  if (activeRange === '30') return 30 * 86400000;
  return Infinity;
}

function renderHistory() {
  const cutoff = Date.now() - rangeMs();
  const list = entries.filter(e => e.ts >= cutoff);
  const logList = document.getElementById('logList');
  const statRow = document.getElementById('statRow');

  const boluses = list.filter(e => e.type === 'bolus');
  const bgVals = boluses.filter(e => e.bg != null).map(e => e.bg);
  const avgBg = bgVals.length ? (bgVals.reduce((a, b) => a + b, 0) / bgVals.length).toFixed(1) : '—';
  const totalUnits = list.reduce((s, e) => s + (e.units || 0), 0).toFixed(1);
  const inRange = bgVals.length ? Math.round(100 * bgVals.filter(v => v >= 4 && v <= 10).length / bgVals.length) : null;

  statRow.innerHTML = `
    <div class="glass-sm glass stat-box"><div class="v num">${avgBg}</div><div class="l">Avg BG mmol/L</div></div>
    <div class="glass-sm glass stat-box"><div class="v num">${totalUnits}</div><div class="l">Total units</div></div>
    <div class="glass-sm glass stat-box"><div class="v num">${inRange !== null ? inRange + '%' : '—'}</div><div class="l">Readings in range</div></div>
  `;

  if (!list.length) {
    logList.innerHTML = `<div class="empty-state"><div class="icon">📋</div><div class="title">No entries yet</div><div class="sub">Doses you log from the Bolus tab will show up here.</div></div>`;
    return;
  }

  logList.innerHTML = list.map(e => {
    const d = new Date(e.ts);
    const timeStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (e.type === 'basal') {
      return `<div class="log-item">
        <div class="log-icon" style="background:rgba(91,157,255,0.15); color:var(--accent-low);">B</div>
        <div class="log-body"><div class="log-title">${e.label} · ${e.units}u</div><div class="log-meta">Basal dose</div></div>
        <div class="log-time">${timeStr}</div>
      </div>`;
    }
    const bgStr = e.bg != null ? e.bg.toFixed(1) + ' mmol/L' : 'No BG';
    const carbStr = e.carbs ? e.carbs + 'g carbs' : '';
    return `<div class="log-item">
      <div class="log-icon" style="background:rgba(52,210,196,0.15); color:var(--accent-carb);">${e.units.toFixed(1)}</div>
      <div class="log-body">
        <div class="log-title">${e.label || 'Bolus'} · ${e.units.toFixed(1)}u</div>
        <div class="log-meta">${[bgStr, carbStr].filter(Boolean).join(' · ')}</div>
      </div>
      <div class="log-time">${timeStr}</div>
    </div>`;
  }).join('');
}

/* ---------------- init ---------------- */
computeDose();
fillSettingsForm();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  });
}
