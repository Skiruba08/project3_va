
console.log('Grain app JS loaded v6');

// ---------- DATA & STATE ----------
let WIDE = [];
const state = { region: 'All', subRegion: 'All', year: 'All' };

// Palette with semantic meaning
const COLORS = {
  prod: '#2e7d32',      // green
  demand: '#ef6c00',    // orange
  pos: '#2e7d32',       // surplus
  neg: '#c62828',       // deficit
  grid: 'rgba(0,0,0,0.08)',
  zero: 'rgba(0,0,0,0.35)'
};

// ---------- SAFE DOM / UTIL ----------
const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
const setClass = (id, remove = [], add = []) => {
  const el = $(id);
  if (!el) return;
  remove.forEach(c => el.classList.remove(c));
  add.forEach(c => el.classList.add(c));
};
const safePlot = (targetId, traces, layout, config) => {
  if (!window.Plotly) { console.warn('Plotly not loaded'); return; }
  const el = $(targetId);
  if (!el) { console.warn(`Plot target #${targetId} not found`); return; }
  Plotly.newPlot(el, traces, layout, { displayModeBar:false, responsive:true, ...(config||{}) });
};

const num = (x) => {
  if (x === null || x === undefined) return NaN;
  const n = Number(String(x).replaceAll(',', ''));
  return Number.isFinite(n) ? n : NaN;
};
function fmt(x, digits = 1) {
  const n = num(x);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}
const sum = (rows, key) => rows.reduce((s, r) => s + (num(r[key]) || 0), 0);

function yearsExtent(rows) {
  const yrs = Array.from(new Set(rows.map(r => num(r.Year)).filter(Number.isFinite))).sort((a,b)=>a-b);
  return { years: yrs, min: yrs[0], max: yrs[yrs.length - 1] };
}

// ---------- CSV loader (no D3 dependency) ----------
function parseCsv(text) {
  const lines = text.replace(/\r/g,'').split('\n').filter(l => l.trim().length);
  if (!lines.length) return [];
  const headers = lines[0].split(',').map(h => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = [];
    let cur = '', inQ = false;
    for (const ch of lines[i]) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { cells.push(cur); cur=''; continue; }
      cur += ch;
    }
    cells.push(cur);
    const obj = {};
    headers.forEach((h, idx) => obj[h] = (cells[idx] ?? '').trim());
    rows.push(obj);
  }
  return rows;
}

// ---------- KPI UPDATE ----------
function updateKpis(rows) {
  const prod = sum(rows, 'Production');
  const dem  = sum(rows, 'TotalDemand');
  const bal  = prod - dem;
  const ssr  = dem ? (prod / dem) : null;

  setText('kpiProductionValue', fmt(prod, 1));
  setText('kpiDemandValue',     fmt(dem, 1));
  setText('kpiBalanceValue',    fmt(bal, 1));
  setText('kpiSSRValue',        ssr == null ? '—' : ssr.toFixed(2));

  // balance color
  setClass('kpi-balance', ['pos','neg','neutral'], [bal >= 0 ? 'pos' : 'neg']);
  // ssr color
  const ssrClass = ssr == null ? 'neutral' : (ssr >= 1 ? 'pos' : 'neg');
  setClass('kpi-ssr', ['pos','neg','neutral'], [ssrClass]);
}

// ---------- NARRATIVE ----------
function updateNarrative(rows) {
  const lead = $('insightText');
  if (!lead) return;

  try {
    const { years, min, max } = yearsExtent(rows);
    if (!years?.length) {
      lead.textContent = 'No data available for the current selection.';
      return;
    }
    if (years.length === 1) {
      const year = years[0];
      const prod = sum(rows, 'Production');
      const dem  = sum(rows, 'TotalDemand');
      const gap  = sum(rows, 'SupplyGap');
      const ssr  = dem ? (prod / dem) : null;
      lead.textContent =
        `In ${year}, production was ${fmt(prod,1)} MMT vs demand ${fmt(dem,1)} MMT, ` +
        `a supply gap of ${fmt(gap,1)} MMT (SSR ${ssr == null ? '—' : ssr.toFixed(2)}).` +
        ` This trend has implications for food security, trade reliance, and regional planning.`;
      return;
    }

    const byYear = new Map();
    rows.forEach(r => {
      const y = num(r.Year);
      if (!Number.isFinite(y)) return;
      const p = num(r.Production)  || 0;
      const d = num(r.TotalDemand) || 0;
      const g = num(r.SupplyGap)   || 0;
      if (!byYear.has(y)) byYear.set(y, {P:0,D:0,G:0});
      const o = byYear.get(y);
      o.P += p; o.D += d; o.G += g;
    });

    const first = byYear.get(min) || {P:0,D:0,G:0};
    const last  = byYear.get(max) || {P:0,D:0,G:0};
    const prodPct   = first.P ? ((last.P - first.P) / first.P) * 100 : NaN;
    const demandPct = first.D ? ((last.D - first.D) / first.D) * 100 : NaN;
    const gapChange = last.G - first.G;
    // ✅ Correct interpretation: more negative gap = deficit worsening = gap widening
    const tone = gapChange < 0 ? 'widening' : 'narrowing';

    lead.textContent =
      `${min}→${max}: demand grew ${Number.isFinite(demandPct)?demandPct.toFixed(1)+'%':'—'} ` +
      `vs production ${Number.isFinite(prodPct)?prodPct.toFixed(1)+'%':'—'}, ` +
      `${tone} the supply gap from ${fmt(first.G,1)} to ${fmt(last.G,1)} MMT.` +
      ` This trend has implications for food security, trade reliance, and regional planning.`;
  } catch (e) {
    console.error('Narrative error:', e);
    lead.textContent = 'Insight unavailable.';
  }
}

// ---------- CHARTS ----------
function lineSeries(rows, yKey, name, color) {
  const byYear = new Map();
  rows.forEach(r => {
    const y = num(r.Year), v = num(r[yKey]);
    if (!Number.isFinite(y) || !Number.isFinite(v)) return;
    byYear.set(y, (byYear.get(y)||0) + v);
  });
  const years = Array.from(byYear.keys()).sort((a,b)=>a-b);
  const vals  = years.map(y => byYear.get(y));
  return {
    x: years, y: vals, name,
    mode:'lines+markers',
    line:{ width:3, color }, marker:{ size:6, color },
    hovertemplate:`<b>Year</b>: %{x}<br><b>${name}</b>: %{y:,.1f} MMT<extra></extra>`
  };
}

function buildTrend(rows) {
  const prod = lineSeries(rows, 'Production', 'Production', COLORS.prod);
  const dem  = lineSeries(rows, 'TotalDemand', 'Total Demand', COLORS.demand);
  const layout = {
    margin:{l:80,r:16,t:10,b:72},
    xaxis:{title:{text:'Year',font:{size:13},standoff:20},tickmode:'linear',dtick:1,tickangle:-45},
    yaxis:{title:{text:'Production / Demand (MMT)',font:{size:13},standoff:20},tickformat:',.1f',rangemode:'tozero',gridcolor:COLORS.grid},
    legend:{orientation:'h',y:-0.25},
    hovermode:'x unified',
    hoverlabel:{bgcolor:'white',bordercolor:'rgba(0,0,0,0.25)'}
  };
  safePlot('trendChart', [prod, dem], layout);
}

function buildGap(rows) {
  const byYear = new Map();
  rows.forEach(r => {
    const y = num(r.Year), v = num(r.SupplyGap);
    if (!Number.isFinite(y) || !Number.isFinite(v)) return;
    byYear.set(y, (byYear.get(y)||0) + v);
  });
  const years = Array.from(byYear.keys()).sort((a,b)=>a-b);
  const vals  = years.map(y => byYear.get(y));
  const colors = vals.map(v => (v >= 0 ? COLORS.pos : COLORS.neg));
  const trace = {
    x: years, y: vals, type:'bar', name:'Supply Gap',
    marker:{ color: colors },
    hovertemplate:'<b>Year</b>: %{x}<br><b>Supply Gap</b>: %{y:,.1f} MMT<extra></extra>'
  };
  const layout = {
    margin:{l:80,r:16,t:10,b:72},
    xaxis:{title:{text:'Year',font:{size:13},standoff:20},tickmode:'linear',dtick:1,tickangle:-45},
    yaxis:{title:{text:'Supply Gap (MMT)',font:{size:13},standoff:20},tickformat:',.1f',zeroline:true,zerolinecolor:COLORS.zero,gridcolor:COLORS.grid},
    shapes: years.length ? [{
      type:'line', xref:'x', yref:'y',
      x0:years[0]-0.5, x1:years[years.length-1]+0.5, y0:0, y1:0,
      line:{ color:COLORS.zero, width:1 }
    }] : [],
    hovermode:'x',
    hoverlabel:{bgcolor:'white',bordercolor:'rgba(0,0,0,0.25)'}
  };
  safePlot('gapChart', [trace], layout);
}

// ---------- FILTERS ----------
function applyFilters() {
  let filtered = [...WIDE];
  if (state.region !== 'All')     filtered = filtered.filter(r => r.Region === state.region);
  if (state.subRegion !== 'All')  filtered = filtered.filter(r => r.SubRegion === state.subRegion);
  if (state.year !== 'All')       filtered = filtered.filter(r => num(r.Year) === num(state.year));

  updateKpis(filtered);
  buildTrend(filtered);
  buildGap(filtered);
  updateNarrative(filtered);
}

function populateFilters() {
  const regionSel = $('regionSelect');
  const subSel    = $('subRegionSelect');
  const yearSel   = $('yearSelect');
  if (!regionSel || !subSel || !yearSel) {
    console.warn('One or more filter selects are missing from the DOM.');
    return;
  }

  const allRegions    = Array.from(new Set(WIDE.map(r => r.Region))).sort();
  const allSubregions = Array.from(new Set(WIDE.map(r => r.SubRegion))).sort();
  const { years }     = yearsExtent(WIDE); // use helper (fixes .filter on Set bug)

  function fillSelect(sel, items, allLabel='All') {
    sel.innerHTML = '';
    const optAll = document.createElement('option'); 
    optAll.value='All'; 
    optAll.textContent=allLabel;
    sel.appendChild(optAll);
    items.forEach(v => {
      const o = document.createElement('option');
      o.value = String(v);
      o.textContent = String(v);
      sel.appendChild(o);
    });
  }

  fillSelect(regionSel, allRegions);
  fillSelect(subSel, allSubregions);
  fillSelect(yearSel, years);

  regionSel.addEventListener('change', e => {
    state.region = e.target.value;
    const allowedSubs = state.region === 'All'
      ? allSubregions
      : Array.from(new Set(WIDE.filter(r => r.Region === state.region).map(r => r.SubRegion))).sort();
    fillSelect(subSel, allowedSubs);
    state.subRegion = 'All';
    applyFilters();
  });
  subSel.addEventListener('change', e => { state.subRegion = e.target.value; applyFilters(); });
  yearSel.addEventListener('change', e => { state.year = e.target.value; applyFilters(); });
}

// ---------- LOAD ----------
function resolveCsvUrl(relPath) {
  // Resolve relative to the HTML page, not the JS file URL query
  return new URL(relPath, window.location.href).toString();
}

async function loadCsv(path) {
  const url = resolveCsvUrl(path);
  console.log('[CSV] fetching:', url);
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (netErr) {
    throw new Error(`Network error fetching CSV (${url}). If you're opening the HTML via file://, start a local server.`);
  }
  if (!res.ok) throw new Error(`CSV HTTP ${res.status} at ${url}`);
  const text = await res.text();
  if (!text.trim()) throw new Error(`CSV is empty at ${url}`);
  return parseCsv(text);
}

// ---------- LOAD ----------
const CSV_PATH = 'data/grain_clean.csv'; // adjust if your file lives elsewhere

loadCsv(CSV_PATH)
  .then(rows => {
    WIDE = rows;
    console.log(`[CSV] loaded ${rows.length} rows`);
    populateFilters();
    applyFilters();
    setText('insightText', ''); // clear any prior error
  })
  .catch(err => {
    console.error('CSV load failed:', err);
    setText('insightText', `Could not load data. ${err.message}`);
  });
