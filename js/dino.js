import { formatChineseClockPhrase } from './clock.js';
import { getPersonalityPreset } from './personalities.js';

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const RE_MEMORY_CMD = /^(?:帮我|请你|请)?记住[：:，,\s]/;

// Tight intent regexes + negative guards to avoid false triggers like "我明天几点起床比较好" or "什么时候会下班"
const RE_TIME_EXPLICIT = /(?:现在|目前|当前|此刻).{0,4}(?:几多点|多少点|几点)|现在(?:什么)?时间|报个?时/;
const RE_TIME_STANDALONE =
  /^(?:请问|帮我看看|帮我看下|告诉我|现在)?(?:几多点|多少点|几点(?:钟)?)(?:了|啦|呀|呢|啊|吗)?[？?。！!\s]*$/;
const RE_TIME_EXCLUDE = /明天|后天|昨天|昨晚|早上|晚上|起床|上班|下班|睡觉|开会|出发|比较好|合适|提醒|闹钟|安排/;

const RE_DATE_EXPLICIT = /(?:今天|今日|现在)(?:是)?(?:星期几|礼拜几|周几|几号|几月几号|什么日期|什么日子)|今天几月/;
const RE_DATE_STANDALONE =
  /^(?:请问|帮我看看|告诉我|今天)?(?:星期几|礼拜几|周几|几月几号|几号)(?:了|啦|呀|呢|啊|吗)?[？?。！!\s]*$/;
const RE_DATE_EXCLUDE = /明天|后天|昨天|下周|上周|哪天|约|安排|开会|放假|生日/;

const RE_WEATHER_CORE = /天气|下雨|会下雨|下不下雨|下没下雨|降雨|天气预报|气温|带伞|室外温度/;
const RE_WEATHER_TEMP = /(?:外面|今天|明天|现在|当地|室外).{0,4}(?:热不热|冷不冷|几度|多少度|温度)/;
const RE_WEATHER_EXCLUDE = /发烧|体温|空调|水温|热水|角度|几度电|下班|下课|下楼|下载/;

const RE_BATTERY = /(?:平板|设备|你|还)(?:有|剩)多少电|电量(?:多少|还有|剩多少)|快没电了吗/;

const DINO_BADGES = {
  time: '🦖 小恐龙报时中',
  date: '🦖 小恐龙报日期',
  weather: '🦖 小恐龙报天气',
  battery: '🦖 小恐龙查电量',
};

function formatLine(template, cfg) {
  return String(template || '')
    .replaceAll('{master}', cfg.masterName || '主人')
    .replaceAll('{name}', cfg.name || '爱莉');
}

async function readBatteryFact(master) {
  if (!navigator || typeof navigator.getBattery !== 'function') return null;
  try {
    const bat = await Promise.race([
      navigator.getBattery(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 600)),
    ]);
    if (!bat || !Number.isFinite(bat.level)) return null;
    const pct = Math.round(bat.level * 100);
    const chargingText = bat.charging ? '，正在充电中' : pct <= 20 ? '，快要没电啦' : '';
    return `嗷呜！报告${master}，平板现在还有百分之${pct}的电量${chargingText}！`;
  } catch {
    return null;
  }
}

function buildTimeFact(master, timeFormat) {
  const now = new Date();
  return `嗷呜！报告${master}，现在是${formatChineseClockPhrase(now, timeFormat)}！`;
}

function buildDateFact(master) {
  const now = new Date();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const w = WEEKDAYS[now.getDay()];
  return `嗷呜！报告${master}，今天是${m}月${d}日，${w}！`;
}

function buildWeatherFact(userText, master, snapshot) {
  if (!snapshot) return null;
  const city = snapshot.city || '本地';

  if (/明天/.test(userText) && snapshot.tomorrowText) {
    const range =
      Number.isFinite(snapshot.tomorrowMin) && Number.isFinite(snapshot.tomorrowMax)
        ? `，气温${snapshot.tomorrowMin}到${snapshot.tomorrowMax}度`
        : '';
    const rain = Number.isFinite(snapshot.tomorrowRainMax)
      ? `，降雨概率百分之${snapshot.tomorrowRainMax}`
      : '';
    return `嗷呜！报告${master}，明天${city}预计${snapshot.tomorrowText}${range}${rain}！`;
  }

  const feels = Number.isFinite(snapshot.feelsLike) ? `，体感${snapshot.feelsLike}度` : '';
  // Never fabricate a fallback rain probability if hourly data is missing
  const rainPart = Number.isFinite(snapshot.next3hRainProb)
    ? `，未来三小时降雨概率百分之${snapshot.next3hRainProb}`
    : '';

  return `嗷呜！报告${master}，现在${city}${snapshot.text}，${snapshot.temp}度${feels}${rainPart}！`;
}

/**
 * Detects fast fixed-fact queries (time / date / weather / battery) suitable for
 * the zero-latency Little Dinosaur voice relay.
 */
export async function detectDinoRelayTask(userText, cfg, { weatherSnapshot = null } = {}) {
  const text = String(userText || '').trim();
  if (!text || RE_MEMORY_CMD.test(text)) return null;

  const master = cfg.masterName || '主人';
  const preset = getPersonalityPreset(cfg.personalityPreset);
  const callouts = preset.dinoCallouts || {};

  const wantsTime =
    !RE_TIME_EXCLUDE.test(text) && (RE_TIME_EXPLICIT.test(text) || RE_TIME_STANDALONE.test(text));
  const wantsDate =
    !RE_DATE_EXCLUDE.test(text) && (RE_DATE_EXPLICIT.test(text) || RE_DATE_STANDALONE.test(text));
  const wantsWeather =
    Boolean(weatherSnapshot) &&
    !RE_WEATHER_EXCLUDE.test(text) &&
    (RE_WEATHER_CORE.test(text) || RE_WEATHER_TEMP.test(text));
  const wantsBattery = RE_BATTERY.test(text);

  if (!wantsTime && !wantsDate && !wantsWeather && !wantsBattery) {
    return null;
  }

  // Handle combined time + weather question smoothly in one report
  if (wantsTime && wantsWeather) {
    const nowPhrase = formatChineseClockPhrase(new Date(), cfg.timeFormat);
    const weatherBody = buildWeatherFact(text, master, weatherSnapshot)
      .replace(/^嗷呜！报告[^，]+，/, '');
    return {
      kind: 'weather',
      badge: DINO_BADGES.weather,
      calloutText: formatLine(callouts.weather || '小恐龙，{master}问时间和天气呢，快去报告吧！', cfg),
      calloutEmotion: 'happy',
      dinoSpeech: `嗷呜！报告${master}，现在是${nowPhrase}，而且${weatherBody}`,
    };
  }

  if (wantsWeather) {
    const dinoSpeech = buildWeatherFact(text, master, weatherSnapshot);
    if (!dinoSpeech) return null;
    return {
      kind: 'weather',
      badge: DINO_BADGES.weather,
      calloutText: formatLine(callouts.weather || '小恐龙，{master}问你外面天气呢，快去看看吧！', cfg),
      calloutEmotion: 'happy',
      dinoSpeech,
    };
  }

  if (wantsTime) {
    return {
      kind: 'time',
      badge: DINO_BADGES.time,
      calloutText: formatLine(callouts.time || '小恐龙，{master}问你现在几点啦，快去报时哦！', cfg),
      calloutEmotion: 'happy',
      dinoSpeech: buildTimeFact(master, cfg.timeFormat),
    };
  }

  if (wantsDate) {
    return {
      kind: 'date',
      badge: DINO_BADGES.date,
      calloutText: formatLine(callouts.date || '小恐龙，{master}问你今天几号星期几呢，快报告吧！', cfg),
      calloutEmotion: 'happy',
      dinoSpeech: buildDateFact(master),
    };
  }

  if (wantsBattery) {
    const dinoSpeech = await readBatteryFact(master);
    if (!dinoSpeech) return null;
    return {
      kind: 'battery',
      badge: DINO_BADGES.battery,
      calloutText: formatLine(callouts.battery || '小恐龙，快帮{master}看看平板还有多少电吧！', cfg),
      calloutEmotion: 'happy',
      dinoSpeech,
    };
  }

  return null;
}

export function getAllPersonalityDinoCallouts(cfg) {
  const preset = getPersonalityPreset(cfg.personalityPreset);
  const callouts = preset.dinoCallouts || {};
  return ['time', 'weather', 'date', 'battery']
    .map((k) => callouts[k])
    .filter(Boolean)
    .map((tpl) => ({ emotion: 'happy', text: formatLine(tpl, cfg) }));
}
