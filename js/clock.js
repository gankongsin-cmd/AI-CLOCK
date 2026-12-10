const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function getPeriodGreeting(hour) {
  if (hour < 5) return '深夜啦，早点休息呀';
  if (hour < 9) return '早安，元气满满的一天';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好，记得吃饭哦';
  if (hour < 18) return '下午好，喝杯水吧';
  if (hour < 22) return '晚上好';
  return '夜深了，辛苦啦';
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getTodayMonthDay() {
  const now = new Date();
  return `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function isBirthdayToday(birthdayStr) {
  const raw = String(birthdayStr || '').trim();
  if (!raw) return false;
  const match = raw.match(/(\d{1,2})[-/.月](\d{1,2})/);
  if (!match) return false;
  const mmdd = `${pad2(Number(match[1]))}-${pad2(Number(match[2]))}`;
  return mmdd === getTodayMonthDay();
}

export function getChineseNowSummary() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const w = WEEKDAYS[now.getDay()];
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  return `${y}年${m}月${d}日 ${w} ${hh}:${mm}`;
}

export function createClockController() {
  const elHours = document.getElementById('clock-hours');
  const elMinutes = document.getElementById('clock-minutes');
  const elSeconds = document.getElementById('clock-seconds');
  const elTime = document.getElementById('clock-time');
  const elDate = document.getElementById('date-text');
  const elWeekday = document.getElementById('weekday-text');
  const elGreeting = document.getElementById('greeting-text');
  const elDriftBox = document.getElementById('clock-drift-box');

  let lastMinuteKey = '';
  let running = false;
  let tickTimerId = null;
  let driftTimerId = null;
  let driftIndex = 0;

  // Subtle +/-3px anti-burn-in pixel shift every 3 minutes
  const DRIFT_OFFSETS = [
    [0, 0],
    [3, 1],
    [2, -2],
    [-2, -1],
    [-3, 2],
    [0, 2],
  ];

  function tick() {
    const now = new Date();
    const h = now.getHours();
    const m = now.getMinutes();
    const s = now.getSeconds();

    const hh = pad2(h);
    const mm = pad2(m);
    const ss = pad2(s);

    elHours.textContent = hh;
    elMinutes.textContent = mm;
    elSeconds.textContent = ss;

    const minuteKey = `${now.getMonth()}-${now.getDate()}-${h}-${m}`;
    if (minuteKey !== lastMinuteKey) {
      lastMinuteKey = minuteKey;
      elTime.setAttribute('datetime', `${hh}:${mm}`);
      elDate.textContent = `${now.getMonth() + 1}月${now.getDate()}日`;
      elWeekday.textContent = WEEKDAYS[now.getDay()];
      elGreeting.textContent = getPeriodGreeting(h);
    }
  }

  function scheduleNextTick() {
    if (!running) return;
    const alignDelay = Math.max(20, 1000 - (Date.now() % 1000) + 5);
    tickTimerId = window.setTimeout(() => {
      if (!running) return;
      tick();
      scheduleNextTick();
    }, alignDelay);
  }

  function start() {
    stop();
    running = true;
    tick();
    scheduleNextTick();

    driftTimerId = window.setInterval(() => {
      driftIndex = (driftIndex + 1) % DRIFT_OFFSETS.length;
      const [dx, dy] = DRIFT_OFFSETS[driftIndex];
      if (elDriftBox) {
        elDriftBox.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      }
    }, 180000);
  }

  function stop() {
    running = false;
    if (tickTimerId) {
      clearTimeout(tickTimerId);
      tickTimerId = null;
    }
    if (driftTimerId) {
      clearInterval(driftTimerId);
      driftTimerId = null;
    }
  }

  return { start, stop };
}
