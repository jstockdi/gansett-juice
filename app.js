/* ==================================================================== *
 *  Gansett Juice — a vertical reel of surf cams.                        *
 *                                                                       *
 *  One full-screen slide per cam. Each cam is paired with the forecast  *
 *  spot it looks at, and the slide carries that spot's conditions and   *
 *  a 24-hour timeline. Tap the timeline for the hourly forecast; tap    *
 *  the upper-right corner for swell energy and direction.               *
 *                                                                       *
 *  Scores come precomputed in data/forecast.json (rebuilt ~4am daily).  *
 *  Nothing here recomputes one. Only hours scoring GOOD or better are   *
 *  coloured -- on a flat week the timeline stays grey, which is the     *
 *  honest answer.                                                       *
 * ==================================================================== */

/* type tells the slide how to render the url:
 *   iframe -> Surfline embed, cover-cropped to 16:9
 *   mjpeg  -> motion-JPEG in an <img>
 *   hls    -> .m3u8; native <video> on Safari, hls.js elsewhere          */
const CAMS = [
  { name: 'Point Judith', slug: 'point-judith', spot: 'point-judith-south', type: 'iframe',
    url: 'https://embed.cdn-surfline.com/cams/5a0d9cf3c9996e001ed93cb2/d537c27dc8b939b5aa647dd2a9e66cc0828c3592' },
  { name: 'Ocean Mist', slug: 'ocean-mist', spot: 'matunuck', type: 'mjpeg',
    url: 'https://oceanmist.ddns.net:4444/axis-cgi/mjpg/video.cgi?resolution=800x450&dummy=1779016655449' },
  { name: 'Town Beach', slug: 'town-beach', spot: 'narragansett-town-beach', type: 'hls',
    url: 'https://5c864aa99ee04.streamlock.net/surfcam/live.stream/playlist.m3u8' },
  { name: 'Second Beach', slug: 'second-beach', spot: null, type: 'iframe',
    url: 'https://embed.cdn-surfline.com/cams/63ee5e7c416b026e0879b1df/809a4f5086ff2eba01f3089e886c89b35b5c6515' },
];

const GOOD = 55;                      // "Good" or better is the only hour that gets colour
const RI = 'America/New_York';        // the forecast is FOR Rhode Island: always show RI time
const IDLE_MS = 5000;                 // overlays fade after this long without input

/* ------------------------------------------------------------------ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const hourLbl = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: RI })
  .replace(' ', '').toLowerCase();
const clock = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: RI })
  .replace(' ', '').toLowerCase();
const dayLbl = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', timeZone: RI });
const dayLong = t => new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: RI });
const dayKey = t => new Date(t).toLocaleDateString('en-US', { timeZone: RI });
const DEG = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = d => DEG[Math.round(d / 22.5) % 16];
const r1 = v => Math.round(v * 10) / 10;

/* arrow drawn pointing south; rotating by the FROM bearing points it where the flow goes */
const arrow = dir => `<svg class="arr" viewBox="0 0 24 24" width="14" height="14" style="transform:rotate(${dir}deg)"
  fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 4v16"/><path d="m6 14 6 6 6-6"/></svg>`;
const ico = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO_WATER = ico('<path d="M12 2.7c3 3.6 6 7.1 6 10.8a6 6 0 0 1-12 0c0-3.7 3-7.2 6-10.8Z"/>');
const ICO_HIGH = ico('<path d="M2 20c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M12 15V3"/><path d="m7.5 7.5 4.5-4.5 4.5 4.5"/>');
const ICO_LOW = ico('<path d="M2 6c2 0 2-1.5 4-1.5S8 6 10 6s2-1.5 4-1.5S16 6 18 6s2-1.5 4-1.5"/><path d="M12 9v12"/><path d="m7.5 16.5 4.5 4.5 4.5-4.5"/>');

/* ------------------------------------------------------------------ model */
/* Everything the UI reads, derived once from forecast.json. `now` is the index of
   the current hour; ?now=<ISO> overrides the clock for testing. */
let M = null;

function buildModel(F) {
  const q = new URLSearchParams(location.search).get('now');
  const nowMs = q ? Date.parse(q) : Date.now();
  const T = F.times.map(Date.parse);
  let now = 0;
  T.forEach((t, i) => { if (t <= nowMs) now = i; });
  const stale = nowMs > T[T.length - 1] + 3600e3;

  const C = F.conditions || {};
  const tide = (C.tide || []).map(x => (x && x.ft != null ? x : null));

  /* next highs and lows: parabolic vertex through each hourly turning point */
  const tideEvents = [];
  for (let i = 1; i < tide.length - 1; i++) {
    const a = tide[i - 1], b = tide[i], c = tide[i + 1];
    if (!a || !b || !c) continue;
    const hi = b.ft > a.ft && b.ft >= c.ft, lo = b.ft < a.ft && b.ft <= c.ft;
    if (!hi && !lo) continue;
    const den = a.ft - 2 * b.ft + c.ft;
    const off = den ? (a.ft - c.ft) / (2 * den) : 0;
    tideEvents.push({ t: T[i] + off * 3600e3, type: hi ? 'High' : 'Low' });
  }

  const days = [];
  F.times.forEach((t, i) => {
    const k = dayKey(t);
    if (!days.length || days[days.length - 1].k !== k) days.push({ k, from: i, to: i + 1, t });
    else days[days.length - 1].to = i + 1;
  });

  return {
    F, T, now, nowMs, stale, days, tide, tideEvents,
    daylight: F.daylight || T.map(() => true),
    swell: C.swell || [], windWave: C.windWave || [],
    waterTempF: F.groundTruth && F.groundTruth.waterTempF != null ? F.groundTruth.waterTempF : null,
    spots: Object.fromEntries((F.spots || []).map(s => [s.id, s])),
  };
}

const score = (sp, i) => { const x = M.F.scores?.[sp.id]?.[i]; return x && x.s != null ? x.s : null; };
const hEff = (sp, i) => { const x = M.F.scores?.[sp.id]?.[i]; return x && x.hEff != null ? r1(x.hEff) : null; };
const windAt = (sp, i) => {
  const w = M.F.conditions?.wind?.[sp.windRegion]?.[i];
  if (!w || w.spd == null || w.dir == null) return null;
  const diff = Math.abs(((w.dir - sp.offshoreDir) % 360 + 540) % 360 - 180);
  const rel = w.spd <= 5 ? 'light' : diff <= 45 ? 'offshore' : diff >= 135 ? 'onshore' : 'cross';
  return { spd: Math.round(w.spd), dir: w.dir, rel };
};
const comp = (arr, i) => { const x = arr[i]; return x && x.h > 0 ? x : null; };
const nextTide = () => M.tideEvents.find(e => e.t > M.nowMs) || null;

/* ------------------------------------------------------------------ cam player */
/* Only the slide on screen holds a live stream; the rest are empty stages. */
function mountCam(slide, cam) {
  const stage = $('.stage', slide), status = $('.status', slide);
  unmountCam(slide);
  status.textContent = 'connecting to ' + cam.name + '…';
  status.classList.remove('hidden');
  const ready = () => status.classList.add('hidden');
  const fail = () => {
    status.classList.remove('hidden');
    status.textContent = 'Could not load ' + cam.name + '. The cam may be offline.';
  };

  if (cam.type === 'iframe') {
    const f = document.createElement('iframe');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'no-referrer-when-downgrade';
    f.title = cam.name + ' surf cam';
    f.addEventListener('load', ready);
    f.src = cam.url;
    stage.appendChild(f);
  } else if (cam.type === 'mjpeg') {
    const img = document.createElement('img');
    img.alt = cam.name + ' surf cam';
    img.decoding = 'async';
    img.addEventListener('load', ready);
    img.addEventListener('error', fail);
    img.src = cam.url + (cam.url.includes('?') ? '&' : '?') + 't=' + Date.now();   // fresh stream each time
    stage.appendChild(img);
  } else if (cam.type === 'hls') {
    const v = document.createElement('video');
    v.autoplay = true; v.muted = true; v.playsInline = true;
    v.addEventListener('playing', ready);
    v.addEventListener('error', fail);
    stage.appendChild(v);
    const play = () => { const p = v.play(); if (p) p.catch(() => {}); };
    if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = cam.url;
      v.addEventListener('loadedmetadata', play, { once: true });
      play();
    } else if (window.Hls && window.Hls.isSupported()) {
      const hls = new Hls({ lowLatencyMode: true });
      slide._hls = hls;
      hls.loadSource(cam.url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, play);
      hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) fail(); });
    } else fail();
  }
}
function unmountCam(slide) {
  if (slide._hls) { slide._hls.destroy(); slide._hls = null; }
  $('.stage', slide).replaceChildren();
}

/* ------------------------------------------------------------------ slides */
const reel = $('#reel');
const pager = $('#pager');

function cornerHtml() {
  if (!M || M.stale) return '';
  const t = nextTide();
  const rows = [];
  if (M.waterTempF != null) rows.push(`<span title="Water temperature">${ICO_WATER}<b>${Math.round(M.waterTempF)}°F</b></span>`);
  if (t) rows.push(`<span title="${t.type} tide">${t.type === 'High' ? ICO_HIGH : ICO_LOW}<b>${clock(t.t)}</b></span>`);
  return `<button class="corner" type="button" aria-label="Swell detail">${rows.join('')}<i>Swell ›</i></button>`;
}

function strip(sp) {
  const from = M.now, to = Math.min(M.T.length, from + 24);
  const bars = [];
  for (let i = from; i < to; i++) {
    const s = score(sp, i);
    bars.push(`<i data-i="${i}" class="${s != null && s >= GOOD ? 'go' : ''} ${i === from ? 'now' : ''} ${M.daylight[i] ? '' : 'dark'} ${s == null ? 'nd' : ''}"
      style="height:${Math.max(4, s ?? 0)}%"></i>`);
  }
  const at = k => (from + k < to ? `<span>${hourLbl(M.F.times[from + k])}</span>` : '<span></span>');
  return `<div class="tl" role="button" tabindex="0" aria-label="Hourly forecast" data-spot="${sp.id}">
    <div class="strip">${bars.join('')}</div>
    <div class="axis"><span>now</span>${at(8)}${at(16)}<span>+${to - from}h</span></div></div>`;
}

function infoHtml(cam) {
  if (!M) return `<p class="nofc">Loading forecast…</p>`;
  if (M.stale) return `<p class="nofc">Forecast out of date. Last built ${dayLong(M.F.generatedAt)}.</p>`;
  const sp = cam.spot && M.spots[cam.spot];
  if (!sp) return `<p class="nofc">Cam only. No forecast for this spot yet.</p>`;
  const i = M.now, h = hEff(sp, i), sw = comp(M.swell, i), w = windAt(sp, i), td = M.tide[i];
  const chips = [];
  if (h != null) chips.push(`<span class="chip">${h} ft${sw ? ` <em>${sw.t}s ${compass(sw.d)}</em>` : ''}</span>`);
  if (w) chips.push(`<span class="chip">${arrow(w.dir)} ${w.spd} mph <em>${w.rel}</em></span>`);
  if (td) chips.push(`<span class="chip">Tide ${r1(td.ft)} ft <em>${td.stage}</em></span>`);
  return `<div class="chips">${chips.join('')}</div>${strip(sp)}`;
}

function renderSlides() {
  reel.innerHTML = CAMS.map((c, i) => `
    <section class="slide" data-cam="${i}" id="${c.slug}" aria-label="${c.name}">
      <div class="stage"></div>
      <div class="status">${c.name}</div>
      <div class="shield ${c.type === 'iframe' ? 'holed' : ''}"></div>
      <div class="head"><h2>${c.name}</h2></div>
      <div class="cornerwrap">${cornerHtml()}</div>
      <div class="info">${infoHtml(c)}</div>
    </section>`).join('');
  pager.innerHTML = CAMS.map((c, i) => `<b data-i="${i}" title="${c.name}"></b>`).join('');
}
function refreshOverlays() {
  [...reel.children].forEach((s, i) => {
    $('.cornerwrap', s).innerHTML = cornerHtml();
    $('.info', s).innerHTML = infoHtml(CAMS[i]);
  });
}

/* the slide on screen owns the only live stream */
let active = -1;
function setActive(i) {
  if (i === active) return;
  active = i;
  [...reel.children].forEach((s, k) => (k === i ? mountCam(s, CAMS[k]) : unmountCam(s)));
  [...pager.children].forEach((b, k) => b.classList.toggle('on', k === i));
  history.replaceState(null, '', '#' + CAMS[i].slug);
}
/* scroll the reel itself; scrollIntoView would also scroll the page around it */
const go = (i, behavior = 'smooth') => reel.scrollTo({ top: Math.max(0, Math.min(CAMS.length - 1, i)) * reel.clientHeight, behavior });

/* which slide is on screen: read the snapped scroll position once scrolling settles */
let settleT;
const settle = () => setActive(Math.round(reel.scrollTop / Math.max(1, reel.clientHeight)));
reel.addEventListener('scroll', () => { clearTimeout(settleT); settleT = setTimeout(settle, 120); }, { passive: true });
reel.addEventListener('scrollend', settle);
/* rotation changes the slide height; keep the same cam on screen */
window.addEventListener('resize', () => { if (active >= 0) go(active, 'instant'); });

/* ------------------------------------------------------------------ hourly sheet */
const sheet = $('#sheet');
const cell = x => (x ? `${r1(x.h)} ft<small class="dir" title="from ${compass(x.d)} (${Math.round(x.d)}°)">${Math.round(x.t)}s ${arrow(x.d)}</small>` : '–');

function openSheet(spotId, at = M.now) {
  const sp = M.spots[spotId];
  if (!sp) return;
  let html = `<div class="grab"></div><h3>${sp.name}</h3>
    <div class="cols"><span>Time</span><span>Swell</span><span>Wind</span><span>Primary</span><span>Secondary</span></div>`;
  M.days.forEach(d => {
    const rows = [];
    for (let i = Math.max(d.from, M.now); i < d.to; i++) {
      if (!M.daylight[i] && i !== M.now) continue;
      const s = score(sp, i), w = windAt(sp, i), h = hEff(sp, i);
      rows.push(`<div data-i="${i}" class="row ${i === M.now ? 'now' : ''} ${s != null && s >= GOOD ? 'go' : ''}">
        <span class="t">${i === M.now ? 'Now' : hourLbl(M.F.times[i])}</span>
        <span>${h != null ? h + ' ft' : '–'}</span>
        <span>${w ? `<span class="wd">${arrow(w.dir)}${w.spd}</span><small>${w.rel}</small>` : '–'}</span>
        <span>${cell(comp(M.swell, i))}</span>
        <span>${cell(comp(M.windWave, i))}</span></div>`);
    }
    if (rows.length) html += `<div class="day">${dayLong(d.t)}</div>${rows.join('')}`;
  });
  html += `<p class="built">Forecast built ${dayLbl(M.F.generatedAt)} ${clock(M.F.generatedAt)}</p>`;
  sheet.innerHTML = html;
  sheet.scrollTop = 0;
  document.body.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
  const row = [...sheet.querySelectorAll('.row')].find(r => +r.dataset.i >= at);   // night bar -> next daylight row
  if (row && at !== M.now) sheet.scrollTop = row.offsetTop - 72;
}
function closeSheet() {
  document.body.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
}

/* ------------------------------------------------------------------ swell reel */
function energyChart() {
  const N = M.T.length, W = 360, H = 222, L = 30, B = 22, T = 22, R = 8;
  const E1 = M.swell.map(x => (x && x.e != null ? x.e : 0)), E2 = M.windWave.map(x => (x && x.e != null ? x.e : 0));
  const yMax = Math.ceil(Math.max(0.5, ...E1, ...E2) * 2) / 2;
  const x = i => L + i / (N - 1) * (W - L - R), y = e => T + (1 - e / yMax) * (H - T - B), cw = (W - L - R) / (N - 1);
  let g = '';
  for (let i = 0; i < N; i++) if (!M.daylight[i]) g += `<rect x="${x(i) - cw / 2}" y="${T}" width="${cw + .4}" height="${H - T - B}" fill="rgba(255,255,255,.04)"/>`;
  [0, yMax / 2, yMax].forEach(v => g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.1)"/>
    <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`);
  M.days.forEach((d, k) => {
    if (k) g += `<line x1="${x(d.from)}" x2="${x(d.from)}" y1="${T}" y2="${H - B}" stroke="rgba(255,255,255,.12)"/>`;
    if (d.to - d.from >= 6) g += `<text x="${x(d.from) + 4}" y="${H - 6}">${k === 0 ? 'Today' : dayLbl(d.t)}</text>`;
  });
  const line = a => a.map((e, i) => `${x(i).toFixed(1)},${y(e).toFixed(1)}`).join(' ');
  g += `<polyline points="${line(E2)}" fill="none" stroke="#7b8790" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round"/>
    <polyline points="${line(E1)}" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>
    <line x1="${x(M.now)}" x2="${x(M.now)}" y1="${T}" y2="${H - B}" stroke="#fff" opacity=".5"/>
    <circle cx="${x(M.now)}" cy="${y(E1[M.now])}" r="4" fill="#fff"/>
    <text x="0" y="10">kW/m</text>`;
  return `<svg class="chart energy" viewBox="0 0 ${W} ${H}" role="img" aria-label="Swell energy over time">${g}</svg>`;
}

function rose(sp) {
  const R = 128, pt = (deg, r) => [r * Math.sin(deg * Math.PI / 180), -r * Math.cos(deg * Math.PI / 180)];
  const wedge = (a, b, r, r0 = 0) => {
    const [x1, y1] = pt(a, r), [x2, y2] = pt(b, r), large = ((b - a + 360) % 360) > 180 ? 1 : 0;
    if (!r0) return `M0,0 L${x1},${y1} A${r},${r} 0 ${large} 1 ${x2},${y2} Z`;
    const [x3, y3] = pt(b, r0), [x4, y4] = pt(a, r0);
    return `M${x4},${y4} L${x1},${y1} A${r},${r} 0 ${large} 1 ${x2},${y2} L${x3},${y3} A${r0},${r0} 0 ${large} 0 ${x4},${y4} Z`;
  };
  /* energy summed into 16 direction bins over the next 24h */
  const bins = arr => { const b = Array(16).fill(0);
    for (let i = M.now; i < Math.min(arr.length, M.now + 24); i++) { const c = comp(arr, i); if (c && c.e) b[Math.round(c.d / 22.5) % 16] += c.e; }
    return b; };
  const p = bins(M.swell), s = bins(M.windWave), mx = Math.max(...p, ...s) || 1, rad = v => R * Math.sqrt(v / mx);
  let g = '';
  [1 / 3, 2 / 3, 1].forEach(f => g += `<circle r="${R * f}" fill="none" stroke="rgba(255,255,255,${f === 1 ? .22 : .09})"/>`);
  for (let k = 0; k < 16; k++) { const [x, y] = pt(k * 22.5, R); g += `<line x1="0" y1="0" x2="${x}" y2="${y}" stroke="rgba(255,255,255,.06)"/>`; }
  (sp?.openWindow || []).forEach(([a, b]) => g += `<path d="${wedge(a, b, R)}" fill="rgba(255,255,255,.07)" stroke="#7b8790" stroke-dasharray="3 3"/>`);
  p.forEach((v, k) => v && (g += `<path d="${wedge(k * 22.5 - 9, k * 22.5 + 9, rad(v), 6)}" fill="rgba(255,255,255,.85)"/>`));
  s.forEach((v, k) => v && (g += `<path d="${wedge(k * 22.5 - 5, k * 22.5 + 5, rad(v), 6)}" fill="rgba(255,255,255,.32)" stroke="#0b0e11" stroke-width=".8"/>`));
  const arrowAt = (d, dash, col) => {
    const [x1, y1] = pt(d, R + 4), [x2, y2] = pt(d, R * .42), [h1x, h1y] = pt(d - 9, R * .58), [h2x, h2y] = pt(d + 9, R * .58);
    const head = `M${h1x},${h1y} L${x2},${y2} L${h2x},${h2y}`;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#0b0e11" stroke-width="6" stroke-linecap="round"/>
      <path d="${head}" fill="none" stroke="#0b0e11" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="2.2" ${dash ? 'stroke-dasharray="5 4"' : ''}/>
      <path d="${head}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>`;
  };
  const sec = comp(M.windWave, M.now), pri = comp(M.swell, M.now);
  if (sec) g += arrowAt(sec.d, true, '#7b8790');
  if (pri) g += arrowAt(pri.d, false, '#fff');
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([l, d]) => { const [x, y] = pt(d, R + 16);
    g += `<text x="${x}" y="${y + 4}" text-anchor="middle" class="cardinal">${l}</text>`; });
  return `<svg class="chart rose" viewBox="-160 -160 320 320" role="img" aria-label="Swell direction rose">${g}</svg>`;
}

const sw = $('#sw'), swreel = $('#swreel'), swpager = $('#swpager');
function openSwell(ci) {
  const c = CAMS[ci], sp = c.spot && M.spots[c.spot];
  const pri = comp(M.swell, M.now), sec = comp(M.windWave, M.now);
  const desc = x => (x ? `${r1(x.h)} ft ${Math.round(x.t)}s` : 'none');
  const nDays = M.days.filter(d => d.to - d.from >= 6).length;
  $('h2', sw).textContent = c.name;
  $('.sw-top p', sw).textContent = `Swell · next ${nDays} days`;
  swreel.innerHTML = `
    <section class="slide"><div class="inner"><div class="txt">
      <h3>Swell energy</h3>
      <div class="readout">
        <div><b>${pri ? pri.e : 0}<small>kW/m</small></b><span>Primary · ${desc(pri)}</span></div>
        <div class="sec"><b>${sec ? sec.e : 0}<small>kW/m</small></b><span>Secondary · ${desc(sec)}</span></div>
      </div>
      <div class="key"><span><i></i>Primary</span><span><i class="sec"></i>Secondary</span><span>shaded = night</span></div>
    </div><div class="fig">${energyChart()}</div></div></section>
    <section class="slide"><div class="inner"><div class="txt">
      <h3>Swell direction</h3>
      <div class="readout">
        <div><b>${pri ? compass(pri.d) : '–'}<small>${pri ? Math.round(pri.d) + '°' : ''}</small></b><span>Primary · ${desc(pri)}</span></div>
        <div class="sec"><b>${sec ? compass(sec.d) : '–'}<small>${sec ? Math.round(sec.d) + '°' : ''}</small></b><span>Secondary · ${desc(sec)}</span></div>
      </div>
      <div class="key"><span><i class="pet"></i>Primary energy</span><span><i class="pet2"></i>Secondary</span>
        ${sp ? `<span><i class="win"></i>Swell that reaches ${c.name}</span>` : ''}</div>
      <div class="key note">Petals: next 24h by direction · arrows: right now</div>
    </div><div class="fig">${rose(sp)}</div></div></section>`;
  swpager.innerHTML = '<b class="on"></b><b></b>';
  swreel.scrollTop = 0;
  sw.classList.add('on');
  sw.setAttribute('aria-hidden', 'false');
}
function closeSwell() { sw.classList.remove('on'); sw.setAttribute('aria-hidden', 'true'); }

/* ------------------------------------------------------------------ input */
reel.addEventListener('click', e => {
  const corner = e.target.closest('.corner');
  if (corner && M && !M.stale) return openSwell(+corner.closest('.slide').dataset.cam);
  const tl = e.target.closest('.tl');
  if (tl) { const bar = e.target.closest('.strip i'); openSheet(tl.dataset.spot, bar ? +bar.dataset.i : M.now); return; }
  /* shield over an <img>/<video> cam: a tap retries playback if the browser blocked autoplay */
  if (e.target.closest('.shield')) { const v = $('video', e.target.closest('.slide')); if (v && v.paused) v.play().catch(() => {}); }
});
reel.addEventListener('keydown', e => {
  const tl = e.target.closest('.tl');
  if (tl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSheet(tl.dataset.spot); }
});
pager.addEventListener('click', e => { const b = e.target.closest('b'); if (b) go(+b.dataset.i); });
$('#scrim').addEventListener('click', closeSheet);
sheet.addEventListener('click', e => { if (e.target.classList.contains('grab')) closeSheet(); });
$('.sw-x', sw).addEventListener('click', closeSwell);
swreel.addEventListener('scroll', () => {
  const i = Math.round(swreel.scrollTop / swreel.clientHeight);
  [...swpager.children].forEach((b, k) => b.classList.toggle('on', k === i));
}, { passive: true });
swpager.addEventListener('click', e => { const b = e.target.closest('b'); if (b) swreel.scrollTo({ top: [...swpager.children].indexOf(b) * swreel.clientHeight, behavior: 'smooth' }); });

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (sw.classList.contains('on')) closeSwell(); else closeSheet(); return; }
  if (document.body.classList.contains('open') || sw.classList.contains('on')) return;
  if (['ArrowDown', 'PageDown', 'j'].includes(e.key)) { e.preventDefault(); go(active + 1); }
  if (['ArrowUp', 'PageUp', 'k'].includes(e.key)) { e.preventDefault(); go(active - 1); }
});

/* overlays fade when idle (CSS applies .idle with a mouse, or on a phone in landscape) */
let idleT, lastPt = null;
const wake = () => {
  document.body.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => {
    if (document.body.classList.contains('open') || sw.classList.contains('on')) return;
    lastPt = null;
    document.body.classList.add('idle');
  }, IDLE_MS);
};
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, wake, { passive: true }));
/* browsers can fire a move under a still mouse when the layout changes, as fading out does;
   only a change of position counts, measured from the first event after going idle */
document.addEventListener('pointermove', e => {
  const prev = lastPt;
  lastPt = { x: e.screenX, y: e.screenY };
  if (prev && (prev.x !== lastPt.x || prev.y !== lastPt.y)) wake();
}, { passive: true });
reel.addEventListener('scroll', wake, { passive: true });

/* a hidden tab shouldn't keep a stream open */
document.addEventListener('visibilitychange', () => {
  const s = reel.children[active];
  if (!s) return;
  if (document.hidden) unmountCam(s); else mountCam(s, CAMS[active]);
});

/* ------------------------------------------------------------------ boot */
renderSlides();
const start = Math.max(0, CAMS.findIndex(c => '#' + c.slug === location.hash));
go(start, 'instant');
setActive(start);
wake();

/* the forecast rebuilds daily; bust the 10-minute Pages cache once an hour */
const bust = new Date().toISOString().slice(0, 13);
fetch('data/forecast.json?h=' + bust)
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(F => { M = buildModel(F); refreshOverlays(); })
  .catch(() => {
    [...reel.children].forEach(s => { $('.info', s).innerHTML = '<p class="nofc">Forecast unavailable right now.</p>'; });
  });
