// Lightweight Voice Countdown Timer Parser & Controller
// Zero visual footprint when idle; uses wall-clock endAt so time never drifts on old tablets.

const TIMER_STORAGE_KEY = 'airi_desk_clock_timer_v1';
const MIN_TIMER_SEC = 5;
const MAX_TIMER_SEC = 12 * 3600;

const CN_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  俩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

export function parseChineseNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === '半') return 0.5;

  let total = 0;
  let current = 0;
  let seenAny = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch];
      seenAny = true;
    } else if (ch === '十') {
      total += (current || 1) * 10;
      current = 0;
      seenAny = true;
    } else if (ch === '百') {
      total += (current || 1) * 100;
      current = 0;
      seenAny = true;
    } else {
      return NaN;
    }
  }
  if (!seenAny) return NaN;
  return total + current;
}

export function formatDurationChinese(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;

  const parts = [];
  if (h > 0) parts.push(`${h}小时`);
  if (m > 0) parts.push(`${m}分钟`);
  if (s > 0 || parts.length === 0) parts.push(`${s}秒`);
  return parts.join('');
}

export function formatCountdownClock(remainingMs) {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function cleanTimerLabel(raw) {
  return String(raw || '')
    .replace(/^(?:的|来|去|要|帮我|提醒我|叫我|喊我|通知我|让我|给我)+/g, '')
    .replace(/(?:的)?(?:倒计时|倒数|计时器|计时|闹钟|提醒)(?:吧|哦|呀|呢|啦|了)?$/g, '')
    .replace(/[，,。.!！?？~～\s]+$/g, '')
    .replace(/^[，,。.!！?？~～\s]+/g, '')
    .trim()
    .slice(0, 14);
}

/**
 * Parses natural Chinese voice commands for countdown timers:
 * - { action: 'cancel' }
 * - { action: 'query' }
 * - { action: 'start', durationSec, label }
 * - null if not a timer command
 */
export function parseTimerCommand(userText, { inCommandMode = false } = {}) {
  const text = String(userText || '').trim();
  if (!text) return null;

  // 1) Cancel timer / Pomodoro
  if (/(?:取消|停止|关掉|关闭|删除|清空|不要|别倒数|结束)(?:这个|那个|我的|当前)?(?:倒计时|倒数|计时器|计时|番茄钟|番茄|专注)/.test(text)) {
    return { action: 'cancel' };
  }

  // 2) Query remaining timer / Pomodoro
  if (
    /(?:倒计时|倒数|计时器|计时|番茄钟|专注).{0,6}(?:还剩|还有|剩多少|多久|几分钟|几秒)/.test(text) ||
    /^(?:还剩多久|倒计时多久|计时还剩多久|专注还剩多久)[？?。！!\s]*$/.test(text)
  ) {
    return { action: 'query' };
  }

  // 3) Pomodoro focus intent ("开始专注", "番茄钟", "专注30分钟", "陪我学习25分钟")
  const isPomodoroIntent = /(?:番茄钟|番茄专注|开始专注|专注模式|陪我学习|陪我工作|陪我写|专心学习|专注\s*(?:\d|[零一二两三四五六七八九十]))/.test(text);

  // 4) Start timer: outside Command Mode require explicit intent; inside Command Mode also accept bare durations ("3分钟泡面")
  const hasTimerIntent =
    isPomodoroIntent || /倒计时|倒数|计时器|计时|(?:后|之后|以后)(?:提醒|叫|喊|通知)/.test(text);
  if (!hasTimerIntent && !(inCommandMode && !/[点:：]/.test(text))) return null;

  let totalSec = 0;
  let consumedSpans = [];

  // Special common Chinese idioms: "半小时" / "半个小时" / "一刻钟" / "一分半" / "半分钟"
  const numPattern = '(\\d+(?:\\.\\d+)?|[零〇一二两俩三四五六七八九十百]+)';
  const reHalfHour = /半个?小时/g;
  const reQuarter = /一刻钟/g;
  const reHalfMin = /半分钟/g;
  const reMinAndHalf = new RegExp(`${numPattern}分半(?:钟)?`, 'g');
  const reHourAndHalf = new RegExp(`${numPattern}个?半小时`, 'g');
  const reUnit = new RegExp(`${numPattern}\\s*(?:个)?(小时|钟头|分钟|分|秒钟|秒)`, 'g');

  const markAndParse = (regex, calcFn) => {
    let m;
    while ((m = regex.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = consumedSpans.some(([s, e]) => start < e && end > s);
      if (overlaps) continue;
      const sec = calcFn(m);
      if (Number.isFinite(sec) && sec > 0) {
        totalSec += sec;
        consumedSpans.push([start, end]);
      }
    }
  };

  markAndParse(reHourAndHalf, (m) => {
    const n = parseChineseNumber(m[1]);
    return Number.isFinite(n) ? (n + 0.5) * 3600 : 0;
  });
  markAndParse(reMinAndHalf, (m) => {
    const n = parseChineseNumber(m[1]);
    return Number.isFinite(n) ? (n + 0.5) * 60 : 0;
  });
  markAndParse(reHalfHour, () => 1800);
  markAndParse(reQuarter, () => 900);
  markAndParse(reHalfMin, () => 30);
  markAndParse(reUnit, (m) => {
    const n = parseChineseNumber(m[1]);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const unit = m[2];
    if (unit === '小时' || unit === '钟头') return n * 3600;
    if (unit === '分钟' || unit === '分') return n * 60;
    return n;
  });

  totalSec = Math.round(totalSec);
  if (totalSec === 0 && isPomodoroIntent) {
    totalSec = 25 * 60; // Classic 25-minute Pomodoro default
  }
  if (totalSec < MIN_TIMER_SEC || totalSec > MAX_TIMER_SEC) {
    return null;
  }

  // Extract optional human label (e.g., "泡面", "喝水", "午睡") from trailing text after duration or reminder phrase
  let label = '';
  const afterRemind = text.match(/(?:提醒我|叫我|喊我|通知我)(.+)$/);
  if (afterRemind && afterRemind[1]) {
    label = cleanTimerLabel(afterRemind[1]);
  } else if (consumedSpans.length > 0) {
    const maxEnd = Math.max(...consumedSpans.map(([, e]) => e));
    const tail = text.slice(maxEnd);
    label = cleanTimerLabel(tail);
  }
  if (isPomodoroIntent && !label) {
    label = /学习/.test(text) ? '专注学习' : /工作/.test(text) ? '专注工作' : '番茄专注';
  }

  return {
    action: 'start',
    durationSec: totalSec,
    label,
    mode: isPomodoroIntent ? 'pomodoro_focus' : 'normal',
  };
}

export function createTimerController({ onExpire, onCancel } = {}) {
  const chipEl = document.getElementById('timer-chip');
  const iconEl = chipEl ? chipEl.querySelector('.timer-chip-icon') : null;
  const labelEl = document.getElementById('timer-chip-label');
  const countdownEl = document.getElementById('timer-chip-countdown');
  const cancelBtn = document.getElementById('btn-cancel-timer');

  let activeTimer = null; // { endAt, durationSec, label, mode }
  let tickId = null;

  function saveState() {
    try {
      if (activeTimer) {
        localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(activeTimer));
      } else {
        localStorage.removeItem(TIMER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Number.isFinite(parsed.endAt)) return null;
      if (parsed.endAt <= Date.now() + 1000) {
        localStorage.removeItem(TIMER_STORAGE_KEY);
        return null;
      }
      return {
        endAt: Number(parsed.endAt),
        durationSec: Number(parsed.durationSec) || 60,
        label: String(parsed.label || '').slice(0, 14),
        mode: ['pomodoro_focus', 'pomodoro_break'].includes(parsed.mode) ? parsed.mode : 'normal',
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
    if (!activeTimer) {
      chipEl.hidden = true;
      syncParentRow();
      return;
    }
    const remMs = Math.max(0, activeTimer.endAt - Date.now());
    if (iconEl) {
      iconEl.textContent =
        activeTimer.mode === 'pomodoro_focus' ? '🍅' : activeTimer.mode === 'pomodoro_break' ? '☕' : '⏱️';
    }
    if (labelEl) {
      const defaultTitle =
        activeTimer.mode === 'pomodoro_focus' ? '专注' : activeTimer.mode === 'pomodoro_break' ? '休息' : '倒计时';
      labelEl.textContent = activeTimer.label ? `${activeTimer.label} ·` : `${defaultTitle} ·`;
    }
    if (countdownEl) {
      countdownEl.textContent = formatCountdownClock(remMs);
    }
    chipEl.hidden = false;
    syncParentRow();
  }

  function stopTick() {
    if (tickId) {
      clearInterval(tickId);
      tickId = null;
    }
  }

  function tick() {
    if (!activeTimer) {
      stopTick();
      render();
      return;
    }
    const remMs = activeTimer.endAt - Date.now();
    if (remMs <= 0) {
      const expired = { ...activeTimer };
      activeTimer = null;
      stopTick();
      saveState();
      render();
      if (typeof onExpire === 'function') {
        onExpire(expired);
      }
      return;
    }
    render();
  }

  function start(durationSec, label = '', { mode = 'normal' } = {}) {
    const sec = Math.max(MIN_TIMER_SEC, Math.min(MAX_TIMER_SEC, Math.round(Number(durationSec) || 60)));
    activeTimer = {
      endAt: Date.now() + sec * 1000,
      durationSec: sec,
      label: String(label || '').trim().slice(0, 14),
      mode: ['pomodoro_focus', 'pomodoro_break'].includes(mode) ? mode : 'normal',
    };
    saveState();
    stopTick();
    render();
    tickId = window.setInterval(tick, 500);
    return { ...activeTimer };
  }

  function cancel({ silent = false } = {}) {
    if (!activeTimer) return false;
    const prev = { ...activeTimer };
    activeTimer = null;
    stopTick();
    saveState();
    render();
    if (!silent && typeof onCancel === 'function') {
      onCancel(prev);
    }
    return true;
  }

  function getStatus() {
    if (!activeTimer) return null;
    const remainingSec = Math.max(0, Math.ceil((activeTimer.endAt - Date.now()) / 1000));
    return {
      ...activeTimer,
      remainingSec,
    };
  }

  function restore() {
    const saved = loadPersistedState();
    if (saved) {
      activeTimer = saved;
      stopTick();
      render();
      tickId = window.setInterval(tick, 500);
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
    start,
    cancel,
    restore,
    getStatus,
    isRunning: () => Boolean(activeTimer),
  };
}
