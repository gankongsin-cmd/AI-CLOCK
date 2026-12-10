export const WEATHER_CACHE_KEY = 'airi_desk_clock_weather_v1';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WEATHER_TIMEOUT_MS = 12000;
const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const CACHE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours fallback tolerance

function fetchWithTimeout(url, timeoutMs = WEATHER_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

export function describeWmoCode(code, isDay = 1) {
  const c = Number(code);
  if (c === 0) return { kind: isDay ? 'sun' : 'moon', text: '晴朗', isRain: false };
  if (c === 1) return { kind: isDay ? 'partly-day' : 'partly-night', text: '大部晴朗', isRain: false };
  if (c === 2) return { kind: isDay ? 'partly-day' : 'partly-night', text: '多云', isRain: false };
  if (c === 3) return { kind: 'cloudy', text: '阴天', isRain: false };
  if (c === 45 || c === 48) return { kind: 'fog', text: '有雾', isRain: false };
  if (c === 51 || c === 53 || c === 55 || c === 56 || c === 57) return { kind: 'drizzle', text: '毛毛雨', isRain: true };
  if (c === 61) return { kind: 'drizzle', text: '小雨', isRain: true };
  if (c === 63) return { kind: 'rain', text: '中雨', isRain: true };
  if (c === 65 || c === 66 || c === 67) return { kind: 'rain', text: '大雨', isRain: true };
  if (c === 71 || c === 73 || c === 75 || c === 77 || c === 85 || c === 86) return { kind: 'snow', text: '降雪', isRain: false };
  if (c === 80) return { kind: 'drizzle', text: '小阵雨', isRain: true };
  if (c === 81) return { kind: 'rain', text: '阵雨', isRain: true };
  if (c === 82) return { kind: 'thunder', text: '强阵雨', isRain: true };
  if (c === 95) return { kind: 'thunder', text: '雷阵雨', isRain: true };
  if (c === 96 || c === 99) return { kind: 'thunder', text: '强雷暴', isRain: true };
  return { kind: 'cloudy', text: '多云', isRain: false };
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function appendCloud(svg, { yOffset = 0, fill = '#dce7ff', stroke = '#b5c8f2', scale = 1, xOffset = 0 } = {}) {
  const g = svgEl('g', { transform: `translate(${xOffset}, ${yOffset}) scale(${scale})` });
  g.appendChild(
    svgEl('path', {
      d: 'M11 25h15.5a5.5 5.5 0 0 0 .8-10.94A7.5 7.5 0 0 0 13.1 11.4 5.8 5.8 0 0 0 11 25Z',
      fill,
      stroke,
      'stroke-width': '1.2',
      'stroke-linejoin': 'round',
    })
  );
  svg.appendChild(g);
}

export function buildWeatherIconSvg(kind = 'cloudy') {
  const svg = svgEl('svg', {
    viewBox: '0 0 36 36',
    class: 'weather-svg',
    'aria-hidden': 'true',
  });

  if (kind === 'sun') {
    const rays = [
      [18, 3, 18, 7],
      [18, 29, 18, 33],
      [3, 18, 7, 18],
      [29, 18, 33, 18],
      [7.4, 7.4, 10.2, 10.2],
      [25.8, 25.8, 28.6, 28.6],
      [28.6, 7.4, 25.8, 10.2],
      [10.2, 25.8, 7.4, 28.6],
    ];
    for (const [x1, y1, x2, y2] of rays) {
      svg.appendChild(
        svgEl('line', {
          x1,
          y1,
          x2,
          y2,
          stroke: '#ffd166',
          'stroke-width': '2.6',
          'stroke-linecap': 'round',
        })
      );
    }
    svg.appendChild(svgEl('circle', { cx: 18, cy: 18, r: 7.2, fill: '#ffcf56', stroke: '#ffe799', 'stroke-width': '1.2' }));
    return svg;
  }

  if (kind === 'moon') {
    svg.appendChild(
      svgEl('path', {
        d: 'M23.5 23.8A9.8 9.8 0 0 1 12.2 12.5a9.8 9.8 0 1 0 11.3 11.3Z',
        fill: '#ffe08a',
        stroke: '#fff0bd',
        'stroke-width': '1.1',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(svgEl('circle', { cx: 26.5, cy: 10.5, r: 1.6, fill: '#ffe8a8' }));
    svg.appendChild(svgEl('circle', { cx: 29.5, cy: 15.2, r: 1.1, fill: '#ffd782' }));
    return svg;
  }

  if (kind === 'partly-day') {
    svg.appendChild(svgEl('circle', { cx: 13.5, cy: 13, r: 5.8, fill: '#ffcf56' }));
    const rays = [
      [13.5, 4.2, 13.5, 6.4],
      [5.2, 13, 7.2, 13],
      [7.6, 7.1, 9.2, 8.7],
      [19.4, 7.1, 17.8, 8.7],
    ];
    for (const [x1, y1, x2, y2] of rays) {
      svg.appendChild(svgEl('line', { x1, y1, x2, y2, stroke: '#ffd166', 'stroke-width': '2.1', 'stroke-linecap': 'round' }));
    }
    appendCloud(svg, { xOffset: 2, yOffset: 3, fill: '#e8f0ff', stroke: '#bfd1f6' });
    return svg;
  }

  if (kind === 'partly-night') {
    svg.appendChild(
      svgEl('path', {
        d: 'M17.2 15.8A6.2 6.2 0 0 1 10.2 8.8a6.2 6.2 0 1 0 7 7Z',
        fill: '#ffe08a',
      })
    );
    appendCloud(svg, { xOffset: 2, yOffset: 4, fill: '#dce6ff', stroke: '#b5c6ec' });
    return svg;
  }

  if (kind === 'cloudy') {
    appendCloud(svg, { xOffset: 4.5, yOffset: -2, scale: 0.82, fill: '#a9bde8', stroke: '#93aad9' });
    appendCloud(svg, { xOffset: -1, yOffset: 4, fill: '#e4ecff', stroke: '#bccdf4' });
    return svg;
  }

  if (kind === 'fog') {
    appendCloud(svg, { xOffset: 0, yOffset: -1, fill: '#d6e2fc', stroke: '#b2c4ea' });
    for (const [y, x1, x2] of [
      [26.5, 7, 29],
      [30.5, 10, 26],
    ]) {
      svg.appendChild(svgEl('line', { x1, y1: y, x2, y2: y, stroke: '#b8c8e8', 'stroke-width': '2.4', 'stroke-linecap': 'round' }));
    }
    return svg;
  }

  if (kind === 'drizzle' || kind === 'rain') {
    appendCloud(svg, { xOffset: 0, yOffset: -2, fill: '#d6e3ff', stroke: '#aac0ef' });
    const drops = kind === 'rain' ? [11, 17, 23, 14, 20] : [13, 19, 25];
    drops.forEach((x, idx) => {
      const y = idx >= 3 ? 28.5 : 25.5;
      svg.appendChild(
        svgEl('line', {
          x1: x,
          y1: y,
          x2: x - 1.8,
          y2: y + 4.4,
          stroke: '#6bc4ff',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
        })
      );
    });
    return svg;
  }

  if (kind === 'thunder') {
    appendCloud(svg, { xOffset: 0, yOffset: -2.5, fill: '#c8d6f5', stroke: '#9cb2e3' });
    svg.appendChild(
      svgEl('polygon', {
        points: '19.5,21.5 14.2,29 18.2,29 16.2,34.8 23.4,26.6 19.2,26.6',
        fill: '#ffd452',
        stroke: '#fff0a8',
        'stroke-width': '0.8',
        'stroke-linejoin': 'round',
      })
    );
    for (const x of [10.5, 25.8]) {
      svg.appendChild(
        svgEl('line', {
          x1: x,
          y1: 25.5,
          x2: x - 1.6,
          y2: 30,
          stroke: '#6bc4ff',
          'stroke-width': '2.2',
          'stroke-linecap': 'round',
        })
      );
    }
    return svg;
  }

  if (kind === 'snow') {
    appendCloud(svg, { xOffset: 0, yOffset: -2, fill: '#e6efff', stroke: '#bdd0f5' });
    for (const [cx, cy] of [
      [12, 28],
      [18.5, 30.5],
      [25, 28],
    ]) {
      svg.appendChild(svgEl('circle', { cx, cy, r: 2, fill: '#bce8ff' }));
    }
    return svg;
  }

  appendCloud(svg, { xOffset: 0, yOffset: 3 });
  return svg;
}

function computeNext3hRainProb(hourly, currentTimeStr) {
  if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.precipitation_probability)) {
    return null;
  }
  const curPrefix = String(currentTimeStr || '').slice(0, 13);
  let startIdx = hourly.time.findIndex((t) => String(t).startsWith(curPrefix));
  if (startIdx < 0) startIdx = 0;

  let maxProb = -1;
  for (let i = startIdx; i < Math.min(hourly.time.length, startIdx + 4); i++) {
    const p = Number(hourly.precipitation_probability[i]);
    if (Number.isFinite(p) && p > maxProb) {
      maxProb = p;
    }
  }
  return maxProb >= 0 ? Math.round(maxProb) : null;
}

export async function geocodeCity(query) {
  const q = String(query || '').trim();
  if (!q) throw new Error('请输入城市名称');
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=zh&format=json`;
  const res = await fetchWithTimeout(url, 10000);
  if (!res.ok) throw new Error(`城市查询失败 (${res.status})`);
  const data = await res.json();
  const hit = data?.results?.[0];
  if (!hit) throw new Error(`未找到城市「${q}」`);
  return {
    city: hit.name || q,
    country: hit.country || '',
    lat: Number(hit.latitude),
    lon: Number(hit.longitude),
  };
}

function loadWeatherCache(lat, lon) {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.fetchedAt || !parsed.kind) return null;
    if (Date.now() - parsed.fetchedAt > CACHE_MAX_AGE_MS) return null;
    if (Math.abs(parsed.lat - lat) > 0.08 || Math.abs(parsed.lon - lon) > 0.08) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveWeatherCache(snapshot) {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage errors
  }
}

export function createWeatherController() {
  const rowEl = document.getElementById('weather-row');
  const iconEl = document.getElementById('weather-icon');
  const mainEl = document.getElementById('weather-main');
  const detailEl = document.getElementById('weather-detail');

  let currentCfg = null;
  let snapshot = null;
  let timerId = null;
  let fetchSeq = 0;

  function render() {
    if (!rowEl) return;
    if (!currentCfg?.weatherEnabled || !snapshot) {
      rowEl.hidden = true;
      return;
    }

    const city = currentCfg.weatherCity || '关丹';
    iconEl.textContent = '';
    iconEl.appendChild(buildWeatherIconSvg(snapshot.kind));
    mainEl.textContent = `${city} ${snapshot.temp}°C · ${snapshot.text}`;

    const parts = [];
    if (Number.isFinite(snapshot.feelsLike)) {
      parts.push(`体感 ${snapshot.feelsLike}°C`);
    }

    const showRainFocus = snapshot.isRain || (Number.isFinite(snapshot.next3hRainProb) && snapshot.next3hRainProb >= 25);
    if (showRainFocus && Number.isFinite(snapshot.next3hRainProb)) {
      parts.push(`未来3h降雨 ${snapshot.next3hRainProb}%`);
      detailEl.classList.add('is-rain-alert');
    } else {
      detailEl.classList.remove('is-rain-alert');
      if (Number.isFinite(snapshot.humidity)) {
        parts.push(`湿度 ${snapshot.humidity}%`);
      }
      if (Number.isFinite(snapshot.todayMin) && Number.isFinite(snapshot.todayMax)) {
        parts.push(`${snapshot.todayMin}°~${snapshot.todayMax}°`);
      }
    }

    detailEl.textContent = parts.join(' · ');
    rowEl.hidden = false;
  }

  async function refresh() {
    if (!currentCfg || !currentCfg.weatherEnabled) {
      render();
      return;
    }

    const seq = ++fetchSeq;
    const lat = Number(currentCfg.weatherLat);
    const lon = Number(currentCfg.weatherLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      render();
      return;
    }

    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${encodeURIComponent(lat.toFixed(4))}` +
      `&longitude=${encodeURIComponent(lon.toFixed(4))}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code` +
      `&hourly=precipitation_probability` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
      `&forecast_days=2&timezone=auto`;

    try {
      const res = await fetchWithTimeout(url, WEATHER_TIMEOUT_MS);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== fetchSeq) return;

      const cur = data?.current;
      if (!cur || !Number.isFinite(Number(cur.temperature_2m))) return;

      const desc = describeWmoCode(cur.weather_code, cur.is_day);
      const next3hRainProb = computeNext3hRainProb(data.hourly, cur.time);

      const daily = data.daily || {};
      const todayMax = Number.isFinite(Number(daily.temperature_2m_max?.[0]))
        ? Math.round(Number(daily.temperature_2m_max[0]))
        : null;
      const todayMin = Number.isFinite(Number(daily.temperature_2m_min?.[0]))
        ? Math.round(Number(daily.temperature_2m_min[0]))
        : null;
      const todayRainMax = Number.isFinite(Number(daily.precipitation_probability_max?.[0]))
        ? Math.round(Number(daily.precipitation_probability_max[0]))
        : null;

      const tomorrowDesc =
        daily.weather_code?.[1] !== undefined ? describeWmoCode(daily.weather_code[1], 1) : null;
      const tomorrowMax = Number.isFinite(Number(daily.temperature_2m_max?.[1]))
        ? Math.round(Number(daily.temperature_2m_max[1]))
        : null;
      const tomorrowMin = Number.isFinite(Number(daily.temperature_2m_min?.[1]))
        ? Math.round(Number(daily.temperature_2m_min[1]))
        : null;
      const tomorrowRainMax = Number.isFinite(Number(daily.precipitation_probability_max?.[1]))
        ? Math.round(Number(daily.precipitation_probability_max[1]))
        : null;

      snapshot = {
        lat,
        lon,
        temp: Math.round(Number(cur.temperature_2m)),
        feelsLike: Number.isFinite(Number(cur.apparent_temperature))
          ? Math.round(Number(cur.apparent_temperature))
          : null,
        humidity: Number.isFinite(Number(cur.relative_humidity_2m))
          ? Math.round(Number(cur.relative_humidity_2m))
          : null,
        kind: desc.kind,
        text: desc.text,
        isRain: desc.isRain || Number(cur.precipitation) > 0.1,
        next3hRainProb,
        todayMin,
        todayMax,
        todayRainMax,
        tomorrowText: tomorrowDesc ? tomorrowDesc.text : '',
        tomorrowMin,
        tomorrowMax,
        tomorrowRainMax,
        fetchedAt: Date.now(),
      };

      saveWeatherCache(snapshot);
      render();
    } catch (err) {
      console.warn('[Weather] Refresh skipped:', err?.message || err);
    }
  }

  function start(cfg) {
    stop();
    currentCfg = cfg;
    if (!cfg?.weatherEnabled) {
      render();
      return;
    }

    const cached = loadWeatherCache(Number(cfg.weatherLat), Number(cfg.weatherLon));
    if (cached) {
      snapshot = cached;
      render();
    } else {
      snapshot = null;
      render();
    }

    refresh();
    timerId = window.setInterval(refresh, REFRESH_INTERVAL_MS);
  }

  function stop() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function updateConfig(cfg) {
    const prev = currentCfg;
    const coordsChanged =
      !prev ||
      Boolean(prev.weatherEnabled) !== Boolean(cfg.weatherEnabled) ||
      Math.abs(Number(prev.weatherLat) - Number(cfg.weatherLat)) > 0.001 ||
      Math.abs(Number(prev.weatherLon) - Number(cfg.weatherLon)) > 0.001;

    currentCfg = cfg;
    if (!cfg.weatherEnabled) {
      stop();
      render();
      return;
    }

    if (coordsChanged) {
      start(cfg);
    } else {
      render();
    }
  }

  function getSnapshot() {
    if (!currentCfg?.weatherEnabled || !snapshot) return null;
    return {
      city: currentCfg.weatherCity || '关丹',
      ...snapshot,
    };
  }

  function getPromptSummary() {
    const s = getSnapshot();
    if (!s) return '';
    const lines = [
      `当前${s.city}实时天气：${s.text}，气温 ${s.temp}°C` +
        (Number.isFinite(s.feelsLike) ? `（体感 ${s.feelsLike}°C）` : '') +
        (Number.isFinite(s.humidity) ? `，湿度 ${s.humidity}%` : '') +
        (Number.isFinite(s.next3hRainProb) ? `，未来3小时降雨概率 ${s.next3hRainProb}%` : '') +
        (Number.isFinite(s.todayMin) && Number.isFinite(s.todayMax) ? `，今日 ${s.todayMin}~${s.todayMax}°C` : '') +
        '。',
    ];
    if (s.tomorrowText && Number.isFinite(s.tomorrowMin) && Number.isFinite(s.tomorrowMax)) {
      lines.push(
        `明日${s.city}预报：${s.tomorrowText}，${s.tomorrowMin}~${s.tomorrowMax}°C` +
          (Number.isFinite(s.tomorrowRainMax) ? `，降雨概率 ${s.tomorrowRainMax}%` : '') +
          '。'
      );
    }
    return lines.join('');
  }

  return {
    start,
    stop,
    refresh,
    updateConfig,
    getSnapshot,
    getPromptSummary,
  };
}
