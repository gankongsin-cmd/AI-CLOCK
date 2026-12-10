export const WEATHER_CACHE_KEY = 'airi_desk_clock_weather_v1';

const WEATHER_TIMEOUT_MS = 12000;
const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes (48 tiny requests/day)
const CACHE_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours fallback tolerance

function fetchWithTimeout(url, timeoutMs = WEATHER_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

export function describeWmoCode(code, isDay = 1) {
  const c = Number(code);
  if (c === 0) return { icon: isDay ? '☀️' : '🌙', text: '晴朗', isRain: false };
  if (c === 1) return { icon: isDay ? '🌤️' : '🌙', text: '大部晴朗', isRain: false };
  if (c === 2) return { icon: isDay ? '⛅' : '☁️', text: '多云', isRain: false };
  if (c === 3) return { icon: '☁️', text: '阴天', isRain: false };
  if (c === 45 || c === 48) return { icon: '🌫️', text: '有雾', isRain: false };
  if (c === 51 || c === 53 || c === 55) return { icon: '🌦️', text: '毛毛雨', isRain: true };
  if (c === 56 || c === 57) return { icon: '🌧️', text: '冻毛毛雨', isRain: true };
  if (c === 61) return { icon: '🌦️', text: '小雨', isRain: true };
  if (c === 63) return { icon: '🌧️', text: '中雨', isRain: true };
  if (c === 65) return { icon: '🌧️', text: '大雨', isRain: true };
  if (c === 66 || c === 67) return { icon: '🌧️', text: '冻雨', isRain: true };
  if (c === 71 || c === 73 || c === 75 || c === 77) return { icon: '❄️', text: '降雪', isRain: false };
  if (c === 80) return { icon: '🌦️', text: '小阵雨', isRain: true };
  if (c === 81) return { icon: '🌧️', text: '阵雨', isRain: true };
  if (c === 82) return { icon: '⛈️', text: '强阵雨', isRain: true };
  if (c === 85 || c === 86) return { icon: '❄️', text: '阵雪', isRain: false };
  if (c === 95) return { icon: '⛈️', text: '雷阵雨', isRain: true };
  if (c === 96 || c === 99) return { icon: '⛈️', text: '强雷暴', isRain: true };
  return { icon: '☁️', text: '多云', isRain: false };
}

function computeNext3hRainProb(hourly, currentTimeStr) {
  if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.precipitation_probability)) {
    return null;
  }
  const curPrefix = String(currentTimeStr || '').slice(0, 13); // YYYY-MM-DDTHH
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
    if (!parsed || !parsed.fetchedAt) return null;
    if (Date.now() - parsed.fetchedAt > CACHE_MAX_AGE_MS) return null;
    // Only reuse cache if coordinates match closely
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
    iconEl.textContent = snapshot.icon;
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
        icon: desc.icon,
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
      // Fail silently on network hiccups so desk clock stays clean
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
      // City display name updated without changing coordinates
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
