// Lightweight One-Time Alarm Parser & Controller
// Zero visual footprint when idle; persists in localStorage across tablet reloads.

import { formatChineseClockPhrase } from './clock.js';
import { parseChineseNumber } from './timer.js';

const ALARM_STORAGE_KEY = 'airi_desk_clock_alarm_v1';

function cleanAlarmLabel(raw) {
  return String(raw || '')
    .replace(/^(?:的|来|去|准时|记得|帮我|给我|请)+/g, '')
    .replace(/^(?:叫我|喊我|提醒我|通知我|闹钟)+/g, '')
    .replace(/(?:的)?(?:闹钟|提醒|一下|吧|哦|呀|呢|啦|了)+$/g, '')
    .replace(/[，,。.!！?？~～\s]+$/g, '')
    .replace(/^[，,。.!！?？~～\s]+/g, '')
    .trim()
    .slice(0, 14);
}

function formatAlarmTimeLabel(targetDate, timeFormat = '12h') {
  const h = targetDate.getHours();
  const m = targetDate.getMinutes();
  const pad = (n) => String(n).padStart(2, '0');
  if (timeFormat === '24h') {
    return `${pad(h)}:${pad(m)}`;
  }
  const h12 = h % 12 || 12;
  return `${h12}:${pad(m)} ${h >= 12 ? 'pm' : 'am'}`;
}

export function formatAlarmSpokenPhrase(targetDate, timeFormat = '12h', now = new Date()) {
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(targetDate) - startOfDay(now)) / 86400000);
  const dayPrefix = diffDays === 0 ? '今天' : diffDays === 1 ? '明天' : diffDays === 2 ? '后天' : `${targetDate.getMonth() + 1}月${targetDate.getDate()}日`;
  const clockPhrase = formatChineseClockPhrase(targetDate, timeFormat).replace(/00分$/, '整');
  return `${dayPrefix}${clockPhrase}`;
}

/**
 * Resolves parsed hour/minute + optional dayOffset/period hints into the next upcoming Date (> now + 10s).
 */
export function resolveNextAlarmDate({ hour, minute, period = '', dayOffset = null }, now = new Date()) {
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  const base = new Date(now.getTime());
  base.setSeconds(0, 0);
  const minFutureMs = now.getTime() + 10000;

  const buildCandidate = (offset, h24) => {
    const d = new Date(base.getTime());
    d.setDate(d.getDate() + offset);
    d.setHours(h24, minute, 0, 0);
    return d;
  };

  // Explicit 24h hour (13..23 or 0) or explicit day period (am / noon / pm / midnight)
  if (hour >= 13 || hour === 0 || period) {
    let h24 = hour;
    let extraMidnightDay = 0;

    if (period === 'midnight') {
      // "半夜12点" means 00:00 of the upcoming night; "深夜11点/夜里10点" means 23:00/22:00
      if (h24 === 12) {
        h24 = 0;
        if (dayOffset === null || dayOffset === 0) {
          extraMidnightDay = 1;
        }
      } else if (h24 >= 8 && h24 <= 11) {
        h24 += 12;
      }
    } else if (period === 'pm') {
      if (h24 >= 1 && h24 <= 11) {
        h24 += 12;
      } else if (h24 === 12) {
        // "晚上12点" in Chinese spoken usage means midnight 00:00, not noon!
        h24 = 0;
        extraMidnightDay = 1;
      }
    } else if (period === 'am') {
      if (h24 === 12) h24 = 0;
    } else if (period === 'noon') {
      if (h24 >= 1 && h24 <= 5) h24 += 12;
    }

    if (dayOffset !== null) {
      const target = buildCandidate(dayOffset + extraMidnightDay, h24);
      if (target.getTime() > minFutureMs) return target;
      return buildCandidate(dayOffset + extraMidnightDay + 1, h24);
    }

    const todayCand = buildCandidate(extraMidnightDay, h24);
    return todayCand.getTime() > minFutureMs ? todayCand : buildCandidate(extraMidnightDay + 1, h24);
  }

  // Ambiguous 1..12 without period (e.g. "6点半叫我"):
  // If user specified dayOffset (e.g. "明天8点半"), default to morning (12 stays 12);
  // otherwise pick nearest upcoming AM or PM!
  const amHour = hour === 12 ? 0 : hour;
  const pmHour = hour === 12 ? 12 : hour + 12;

  if (dayOffset !== null && dayOffset > 0) {
    return buildCandidate(dayOffset, hour === 12 ? 12 : amHour);
  }

  const candidates = [
    buildCandidate(0, amHour),
    buildCandidate(0, pmHour),
    buildCandidate(1, amHour),
    buildCandidate(1, pmHour),
  ].sort((a, b) => a.getTime() - b.getTime());

  return candidates.find((c) => c.getTime() > minFutureMs) || candidates[candidates.length - 1];
}

export function detectSnoozeCommand(userText) {
  const t = String(userText || '').trim();
  if (!t || t.length > 24) return false;
  return /(?:再睡|贪睡|赖床|多睡).{0,4}(?:一会|一会儿|几分钟|5分钟|五分钟)|(?:五|5)分钟后(?:再)?叫我/.test(t);
}

/**
 * Parses natural Chinese one-time alarm voice commands inside Command Mode:
 * - { action: 'cancel' }
 * - { action: 'query' }
 * - { action: 'set', targetAt, hour, minute, label }
 * - null if not an alarm command
 */
export function parseAlarmCommand(userText, now = new Date()) {
  const text = String(userText || '').trim();
  if (!text) return null;

  if (/(?:取消|删除|关掉|关闭|清空|不要)(?:这个|那个|我的|当前)?闹钟/.test(text)) {
    return { action: 'cancel' };
  }

  if (
    /(?:闹钟).{0,6}(?:几点|几多点|多少点|什么时候|有没有|查看|查询)/.test(text) ||
    /(?:查看|查询|看看|有没有)(?:我的)?闹钟/.test(text)
  ) {
    return { action: 'query' };
  }

  // Match day offset and day period INDEPENDENTLY so "明天，下午3点叫我" and "明晚8点叫我" never misparse!
  const numTok = '(\\d{1,2}|[零〇一二两俩三四五六七八九十]+)';

  let dayOffset = null;
  if (/后天|后早|后晚/.test(text)) {
    dayOffset = 2;
  } else if (/明天|明早|明晚|明日/.test(text)) {
    dayOffset = 1;
  } else if (/今天|今晚|今早/.test(text)) {
    dayOffset = 0;
  }

  let period = '';
  if (/半夜|午夜|夜里|深夜/.test(text)) {
    period = 'midnight';
  } else if (/下午|傍晚|晚上|今晚|明晚|后晚|夜间/.test(text)) {
    period = 'pm';
  } else if (/中午/.test(text)) {
    period = 'noon';
  } else if (/凌晨|早上|早晨|清晨|上午|明早|今早|后早/.test(text)) {
    period = 'am';
  }

  // 1) Try colon time first: "18:30" or "6:30"
  let hour = NaN;
  let minute = 0;
  let matchEnd = -1;

  const colonMatch = text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (colonMatch) {
    hour = Number(colonMatch[1]);
    minute = Number(colonMatch[2]);
    matchEnd = colonMatch.index + colonMatch[0].length;
  } else {
    // 2) Spoken Chinese clock: "6点半", "七点一刻", "八点零五分", "十点三十分", "九点整", "7点", "6点5分"
    // Require explicit 零 or 分 for single-digit minutes so "6点一起吃饭" never misparses "一" as 01!
    const spokenRe = new RegExp(
      `${numTok}\\s*(?:点钟|点)(?:\\s*(半|三刻|一刻|整|[零〇]\\s*(?:\\d|[一二三四五六七八九])\\s*分?|(?:\\d{2}|[一二三四五]?十[一二三四五六七八九]?)\\s*分?|(?:\\d|[一二两三四五六七八九])\\s*分))?`
    );
    const sm = text.match(spokenRe);
    if (sm) {
      hour = parseChineseNumber(sm[1]);
      const minPart = sm[2] || '';
      if (!minPart || minPart === '整') {
        minute = 0;
      } else if (minPart === '半') {
        minute = 30;
      } else if (minPart === '一刻') {
        minute = 15;
      } else if (minPart === '三刻') {
        minute = 45;
      } else {
        const cleanedMin = minPart.replace(/^[零〇]\s*/, '').replace(/\s*分$/, '').trim();
        minute = parseChineseNumber(cleanedMin);
      }
      matchEnd = sm.index + sm[0].length;
    }
  }

  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  const targetDate = resolveNextAlarmDate({ hour, minute, period, dayOffset }, now);
  if (!targetDate) return null;

  const tail = matchEnd >= 0 ? text.slice(matchEnd) : '';
  const label = cleanAlarmLabel(tail);

  return {
    action: 'set',
    targetAt: targetDate.getTime(),
    hour: targetDate.getHours(),
    minute: targetDate.getMinutes(),
    label,
  };
}

export function createAlarmController({ onTrigger, onCancel } = {}) {
  const chipEl = document.getElementById('alarm-chip');
  const timeEl = document.getElementById('alarm-chip-time');
  const labelEl = document.getElementById('alarm-chip-label');
  const cancelBtn = document.getElementById('btn-cancel-alarm');

  let activeAlarm = null; // { targetAt, label }
  let timeFormat = '12h';
  let checkTimerId = null;

  function saveState() {
    try {
      if (activeAlarm) {
        localStorage.setItem(ALARM_STORAGE_KEY, JSON.stringify(activeAlarm));
      } else {
        localStorage.removeItem(ALARM_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(ALARM_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Number.isFinite(parsed.targetAt)) return null;
      if (parsed.targetAt <= Date.now() - 60000) {
        localStorage.removeItem(ALARM_STORAGE_KEY);
        return null;
      }
      return {
        targetAt: Number(parsed.targetAt),
        label: String(parsed.label || '').slice(0, 14),
      };
    } catch {
      return null;
    }
  }

  function syncParentRow() {
    const parent = chipEl?.parentElement;
    if (parent && parent.classList.contains('schedule-chips')) {
      const anyShown = Array.from(parent.children).some((node) => !node.hidden);
      parent.classList.toggle('is-empty', !anyShown);
    }
  }

  function render() {
    if (!chipEl) return;
    if (!activeAlarm) {
      chipEl.hidden = true;
      syncParentRow();
      return;
    }
    const targetDate = new Date(activeAlarm.targetAt);
    if (timeEl) {
      timeEl.textContent = formatAlarmTimeLabel(targetDate, timeFormat);
    }
    if (labelEl) {
      labelEl.textContent = activeAlarm.label ? `· ${activeAlarm.label}` : '';
      labelEl.hidden = !activeAlarm.label;
    }
    chipEl.hidden = false;
    syncParentRow();
  }

  function stopCheck() {
    if (checkTimerId) {
      clearInterval(checkTimerId);
      checkTimerId = null;
    }
  }

  function check() {
    if (!activeAlarm) {
      stopCheck();
      render();
      return;
    }
    if (Date.now() >= activeAlarm.targetAt) {
      // One-time alarm: clear immediately before firing callback
      const triggered = { ...activeAlarm };
      activeAlarm = null;
      stopCheck();
      saveState();
      render();
      if (typeof onTrigger === 'function') {
        onTrigger(triggered);
      }
    }
  }

  function setAlarm(targetAt, label = '') {
    const replacedPrevious = Boolean(activeAlarm);
    activeAlarm = {
      targetAt: Number(targetAt),
      label: String(label || '').trim().slice(0, 14),
    };
    saveState();
    stopCheck();
    render();
    checkTimerId = window.setInterval(check, 1000);
    return { ...activeAlarm, replacedPrevious };
  }

  function cancel({ silent = false } = {}) {
    if (!activeAlarm) return false;
    const prev = { ...activeAlarm };
    activeAlarm = null;
    stopCheck();
    saveState();
    render();
    if (!silent && typeof onCancel === 'function') {
      onCancel(prev);
    }
    return true;
  }

  function setFormat(nextFormat) {
    timeFormat = nextFormat === '24h' ? '24h' : '12h';
    render();
  }

  function restore(initialFormat = '12h') {
    timeFormat = initialFormat === '24h' ? '24h' : '12h';
    const saved = loadPersistedState();
    if (saved) {
      activeAlarm = saved;
      stopCheck();
      render();
      checkTimerId = window.setInterval(check, 1000);
      // Immediately evaluate if alarm just crossed due time during a reload
      check();
    } else {
      render();
    }
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      cancel({ silent: false });
    });
  }

  return {
    setAlarm,
    cancel,
    restore,
    setFormat,
    getStatus: () => (activeAlarm ? { ...activeAlarm } : null),
    isScheduled: () => Boolean(activeAlarm),
  };
}
