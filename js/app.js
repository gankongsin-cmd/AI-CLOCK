import {
  DEFAULT_CONFIG,
  MAX_FIXED_MEMORIES,
  getDefaultLlmModel,
  getLlmModelsForProvider,
  loadConfig,
  resolveSttMode,
  sanitizeFixedMemories,
  saveConfig,
} from './config.js';
import {
  createClockController,
  formatChineseClockPhrase,
  isBirthdayToday,
  isWithinNightWindow,
} from './clock.js';
import { createLive2DStage } from './live2d.js';
import { createAudioEngine, uploadSiliconFlowVoice } from './audio.js';
import {
  createAlarmAudioStore,
  extractTrackNameFromUrl,
  formatTrackBytes,
  isCustomAlarmTrackUrl,
  normalizeTrackUrl,
} from './alarm-audio-store.js';
import { formatBytesCompact } from './tts-cache.js';
import { createHandsFreeListener } from './listener.js';
import { createBrainController } from './brain.js';
import { createWeatherController, geocodeCity } from './weather.js';
import { getPersonalityPreset } from './personalities.js';
import { detectDinoRelayTask, getAllPersonalityDinoCallouts } from './dino.js';
import { createDinoStage } from './dino-stage.js';
import { createTimerController, formatDurationChinese, parseTimerCommand } from './timer.js';
import { createAlarmController, detectSnoozeCommand, formatAlarmSpokenPhrase, parseAlarmCommand } from './alarm.js';
import {
  createBondController,
  detectDailyFortuneTrigger,
  detectDinoJealousyTrigger,
  detectGoodMorningTrigger,
  detectGoodnightTrigger,
  drawDailyFortune,
  getDinoJealousySkit,
  pickHighBondTapLine,
} from './companion.js';
import { createAmbientSoundController, parseAmbientVoiceCommand } from './ambient.js';
import { createChatLogController } from './chat-log.js';

const TOP_BAR_IDLE_MS = 10000;
const PROACTIVE_BATTERY_COOLDOWN_MS = 45 * 60 * 1000;
const PROACTIVE_RAIN_COOLDOWN_MS = 2 * 60 * 60 * 1000;

let config = loadConfig();
let busy = false;
let wakeLockSentinel = null;
let lastTapSpeakAt = 0;
let lastChimedHourKey = '';
let lastAutoSleepDateKey = '';
let lastAutoWakeDateKey = '';
let manualDeepSleepUntil = 0;
let lastThresholdPct = -1;
let modeAlertTimer = null;
let wakeLockAlertTimer = null;
let statusFlashTimer = null;
let topBarHideTimer = null;
let alarmBannerAutoHideTimer = null;
let activeRingingMeta = null;
let draftFixedMemories = [];
let pendingOverdueAlarm = null;
let micSuspendedForNight = false;
let manualNightMicOverride = false;
let lastKnownWeatherRain = null;
let lastProactiveBatteryAt = 0;
let lastProactiveRainAt = 0;
let discoveredAlarmTracks = [];

// Core DOM nodes
const topBar = document.getElementById('top-bar');
const avatarPane = document.getElementById('avatar-pane');
const sleepZzzEl = document.getElementById('sleep-zzz');
const alarmRingBanner = document.getElementById('alarm-ring-banner');
const alarmRingTitle = document.getElementById('alarm-ring-title');
const btnAlarmDismiss = document.getElementById('btn-alarm-dismiss');
const btnAlarmSnooze = document.getElementById('btn-alarm-snooze');
const bondLevelText = document.getElementById('bond-level-text');
const bondMetaText = document.getElementById('bond-meta-text');
const bondBarFill = document.getElementById('bond-bar-fill');
const clockHero = document.getElementById('clock-hero');
const clockSubrow = document.getElementById('clock-subrow');
const clockBottomRow = document.getElementById('clock-bottom-row');
const weatherRowEl = document.getElementById('weather-row');
const stateDot = document.getElementById('state-dot');
const stateText = document.getElementById('state-text');
const perfBadge = document.getElementById('perf-badge');
const metaRow = document.getElementById('meta-row');
const modeIndicator = document.getElementById('mode-indicator');
const wakelockIndicator = document.getElementById('wakelock-indicator');
const voiceStrip = document.getElementById('voice-strip');
const micIndicator = document.getElementById('mic-indicator');
const micMeterFill = document.getElementById('mic-meter-fill');
const micThresholdMark = document.getElementById('mic-threshold-mark');

const wakeOverlay = document.getElementById('wake-overlay');
const wakeAlarmNotice = document.getElementById('wake-alarm-notice');
const btnStartHandsfree = document.getElementById('btn-start-handsfree');
const btnStartSilent = document.getElementById('btn-start-silent');
const btnWakeSettings = document.getElementById('btn-wake-settings');

const btnHandsfree = document.getElementById('btn-handsfree');
const btnMute = document.getElementById('btn-mute');
const btnGreet = document.getElementById('btn-greet');
const btnFullscreen = document.getElementById('btn-fullscreen');
const btnSettings = document.getElementById('btn-settings');

const settingsDialog = document.getElementById('settings-dialog');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnCancelSettings = document.getElementById('btn-cancel-settings');
const btnResetSettings = document.getElementById('btn-reset-settings');
const btnRefreshAlarmTracks = document.getElementById('btn-refresh-alarm-tracks');
const btnTestAlarm = document.getElementById('btn-test-alarm');
const btnCacheAlarm = document.getElementById('btn-cache-alarm');
const btnClearAlarmCache = document.getElementById('btn-clear-alarm-cache');
const alarmTrackHint = document.getElementById('alarm-track-hint');
const alarmCacheMeta = document.getElementById('alarm-cache-meta');
const btnTestTts = document.getElementById('btn-test-tts');
const btnRefreshDinoVoices = document.getElementById('btn-refresh-dino-voices');
const dinoVoiceHint = document.getElementById('dino-voice-hint');
const btnTestDino = document.getElementById('btn-test-dino');
const btnPreviewDino = document.getElementById('btn-preview-dino');
const ttsCacheMeta = document.getElementById('tts-cache-meta');
const btnClearTtsCache = document.getElementById('btn-clear-tts-cache');
const btnLocateWeather = document.getElementById('btn-locate-weather');
const weatherLocateHint = document.getElementById('weather-locate-hint');
const btnUploadClone = document.getElementById('btn-upload-clone');
const cloneAudioFile = document.getElementById('clone-audio-file');
const cloneVoiceName = document.getElementById('clone-voice-name');
const cloneAudioText = document.getElementById('clone-audio-text');
const cloneStatusHint = document.getElementById('clone-status-hint');
const fixedMemoryListEl = document.getElementById('fixed-memory-list');
const newMemoryInput = document.getElementById('new-memory-input');
const btnAddMemory = document.getElementById('btn-add-memory');
const contextMemoryMeta = document.getElementById('context-memory-meta');
const btnClearContext = document.getElementById('btn-clear-context');
const chatLogMeta = document.getElementById('chat-log-meta');
const btnExportChatLog = document.getElementById('btn-export-chat-log');
const btnClearChatLog = document.getElementById('btn-clear-chat-log');
const pwaOfflineStatus = document.getElementById('pwa-offline-status');

// Controllers
const clock = createClockController(config.timeFormat, {
  personalityPreset: config.personalityPreset,
  onMinuteChange: (now) => {
    syncNightMode(now);
    checkDailySleepWakeRoutines(now);
    maybeTriggerHourlyChime(now);
    maybeRunProactiveCheck(now);
  },
});
const weather = createWeatherController();
const ambient = createAmbientSoundController();
const alarmAudioStore = createAlarmAudioStore();
const audio = createAudioEngine({
  alarmStore: alarmAudioStore,
  onDuckChange: (isDucked) => ambient.setDucking(isDucked),
});
const dinoStage = createDinoStage();
const bond = createBondController();
const brain = createBrainController(config);
const chatLog = createChatLogController();
const timer = createTimerController({
  onExpire: (expired) => handleTimerExpired(expired),
  onCancel: (prev) => {
    flashStatusMessage(`⏱️ 已取消${prev.label ? `「${prev.label}」` : ''}倒计时`, 3000);
  },
});
const alarm = createAlarmController({
  onTrigger: (triggered) => handleAlarmTriggered(triggered),
  onCancel: (prev) => {
    flashStatusMessage(`⏰ 已取消${prev.label ? `「${prev.label}」` : ''}闹钟`, 3000);
  },
});

function getCurrentLocalClockStamp() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${formatChineseClockPhrase(now, config.timeFormat)} (${hh}:${mm}:${ss})`;
}

function recordDiagnosticTurn({
  scene = '语音对话',
  userInput = '',
  dinoSpeech = '',
  llmResult = null,
  pipeline = null,
  aiRaw = '',
  aiSpoken = '',
  ttsInput = '',
  emotion = '',
  ttsSource = '',
  model = '',
  note = '',
} = {}) {
  const trace = pipeline && typeof pipeline.getTrace === 'function' ? pipeline.getTrace() : null;
  const effectiveModel =
    model ||
    (llmResult
      ? llmResult.fellBackToDemo
        ? 'demo-fallback'
        : config.llmModel || getDefaultLlmModel(config.llmProvider, config.siliconflowRegion)
      : 'local');
  const extraNotes = [];
  if (note) extraNotes.push(note);
  if (llmResult?.fallbackReason) extraNotes.push(`LLM兜底:${llmResult.fallbackReason}`);
  if (llmResult?.partialError) extraNotes.push(`流式中断:${llmResult.partialError}`);

  chatLog.add({
    scene,
    localClock: getCurrentLocalClockStamp(),
    userInput,
    dinoSpeech,
    aiRaw: aiRaw || llmResult?.rawText || '',
    aiSpoken: aiSpoken || trace?.spokenText || llmResult?.text || '',
    ttsInput: ttsInput || trace?.sentInput || '',
    emotion: emotion || llmResult?.emotion || '',
    ttsSource: ttsSource || trace?.ttsSource || '',
    model: effectiveModel,
    note: extraNotes.join(' | '),
  });
  if (settingsDialog?.open) {
    syncChatLogDisplay();
  }
}

function formatLine(template) {
  return String(template || '')
    .replaceAll('{master}', config.masterName || '主人')
    .replaceAll('{name}', config.name || '爱莉');
}

function pickTapReaction(part, combo) {
  const bondSnap = bond.getSnapshot();
  const highBondLine = pickHighBondTapLine(config.personalityPreset, part, bondSnap.level);
  if (highBondLine) {
    return {
      emotion: highBondLine.emotion,
      text: formatLine(highBondLine.text),
    };
  }
  const preset = getPersonalityPreset(config.personalityPreset);
  const bank = preset.tapLines[part] || preset.tapLines.shoulder;
  const pool = combo >= 3 && bank.combo && bank.combo.length > 0 ? bank.combo : bank.normal;
  const item = pool[Math.floor(Math.random() * pool.length)];
  return {
    emotion: item.emotion,
    text: formatLine(item.text),
  };
}

function awardBondXp(source, amount) {
  const res = bond.addXp(source, amount);
  if (res.leveledUp) {
    flashStatusMessage(`💗 亲密度升级！Lv.${res.level} · ${res.title}`, 5200);
  }
  return res;
}

const stage = createLive2DStage({
  onTap: ({ part, label, combo, angelOverride }) => {
    const now = Date.now();
    // Do not let accidental character taps steal the 10-second Command Mode window
    if (busy || listener.isInCommandMode() || now - lastTapSpeakAt < 2000) return;
    lastTapSpeakAt = now;
    awardBondXp('tap', 2);
    const reaction = pickTapReaction(part, combo);
    const effectiveOverride = reaction.emotion === 'jealous' ? null : angelOverride;
    const effectiveBadge = reaction.emotion === 'jealous' ? '🖤 吃醋中' : label;
    speakDirect(reaction.text, reaction.emotion, effectiveBadge, effectiveOverride, { cacheable: true });
  },
});

const listener = createHandsFreeListener({
  onTranscript: async (text) => {
    await handleUserUtterance(text);
  },
  onWakeOnly: async () => {
    await handleWakeOnlyCall();
  },
  onHotExit: () => {
    flashStatusMessage(`💤 已结束热待机，喊「${config.name || '爱莉'}」再次唤醒`, 3200);
  },
  onCommandModeEnter: async () => {
    await handleCommandModeEnter();
  },
  onCommandInput: async (cmdText) => {
    await handleCommandInput(cmdText);
  },
  onCommandModeExit: (reason) => {
    handleCommandModeExit(reason);
  },
  onLevel: (rms, threshold) => {
    const ratio = Math.min(1, Math.max(0, rms / 0.14));
    micMeterFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    const thPct = Math.min(92, Math.max(8, Math.round((threshold / 0.14) * 100)));
    if (thPct !== lastThresholdPct) {
      lastThresholdPct = thPct;
      micThresholdMark.style.left = `${thPct}%`;
    }
  },
  onStatus: (state, label) => {
    if (!busy) {
      setVisualState(state, label);
    }
  },
  onError: (msg) => {
    setVisualState('sleep', msg);
    showModeAlert(msg, 6500);
    revealTopBar();
    syncHandsFreeButton();
  },
});

function syncMetaRowVisibility() {
  const anyVisible = !modeIndicator.hidden || !wakelockIndicator.hidden;
  metaRow.classList.toggle('is-empty', !anyVisible);
}

function showModeAlert(notice, durationMs = 6000) {
  if (!notice) return;
  if (modeAlertTimer) clearTimeout(modeAlertTimer);
  modeIndicator.textContent = notice;
  modeIndicator.hidden = false;
  syncMetaRowVisibility();
  modeAlertTimer = setTimeout(() => {
    modeAlertTimer = null;
    modeIndicator.hidden = true;
    modeIndicator.textContent = '';
    syncMetaRowVisibility();
  }, durationMs);
}

function showWakeLockAlert(notice, durationMs = 6000) {
  if (!notice) return;
  if (wakeLockAlertTimer) clearTimeout(wakeLockAlertTimer);
  wakelockIndicator.textContent = notice;
  wakelockIndicator.hidden = false;
  syncMetaRowVisibility();
  wakeLockAlertTimer = setTimeout(() => {
    wakeLockAlertTimer = null;
    wakelockIndicator.hidden = true;
    wakelockIndicator.textContent = '';
    syncMetaRowVisibility();
  }, durationMs);
}

function clearWakeLockAlert() {
  if (wakeLockAlertTimer) {
    clearTimeout(wakeLockAlertTimer);
    wakeLockAlertTimer = null;
  }
  wakelockIndicator.hidden = true;
  wakelockIndicator.textContent = '';
  syncMetaRowVisibility();
}

function scheduleTopBarHide() {
  if (topBarHideTimer) {
    clearTimeout(topBarHideTimer);
    topBarHideTimer = null;
  }
  if (!wakeOverlay.hidden || settingsDialog.open || listener.isInCommandMode()) {
    topBar.classList.remove('is-hidden');
    return;
  }
  topBarHideTimer = setTimeout(() => {
    topBarHideTimer = null;
    if (wakeOverlay.hidden && !settingsDialog.open && !listener.isInCommandMode()) {
      topBar.classList.add('is-hidden');
    }
  }, TOP_BAR_IDLE_MS);
}

function revealTopBar() {
  topBar.classList.remove('is-hidden');
  scheduleTopBarHide();
}

function getSleepIdleLabel() {
  if (document.documentElement.dataset.deepSleep === 'true') {
    const wakeHour = String(config.nightDimEnd ?? 7).padStart(2, '0');
    return `💤 深度休眠中（${wakeHour}:00 自动早安唤醒）`;
  }
  return micSuspendedForNight
    ? '🌙 夜间护眠已暂停监听（早间自动恢复）'
    : '待机中 · 点击「开麦」启动免手动监听';
}

function getNextWakeTimestamp(now = new Date()) {
  const endHour = Number.isFinite(Number(config.nightDimEnd)) ? Number(config.nightDimEnd) : 7;
  const target = new Date(now.getTime());
  target.setHours(endHour, 0, 0, 0);
  if (target.getTime() <= now.getTime() + 60000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

function makeDateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function syncNightMode(now = new Date()) {
  const inScheduledNight =
    Boolean(config.nightDimEnabled) &&
    isWithinNightWindow(now.getHours(), config.nightDimStart, config.nightDimEnd);
  if (!inScheduledNight && manualDeepSleepUntil > 0 && now.getTime() >= manualDeepSleepUntil) {
    manualDeepSleepUntil = 0;
  }

  const isManualSleeping = now.getTime() < manualDeepSleepUntil;
  const isNight = inScheduledNight || isManualSleeping;
  const isDeepSleep = isManualSleeping || (inScheduledNight && Boolean(config.autoSleepEnabled));

  document.documentElement.dataset.nightMode = String(isNight);
  document.documentElement.dataset.deepSleep = String(isDeepSleep);
  if (sleepZzzEl) {
    sleepZzzEl.hidden = !isDeepSleep;
  }
  stage.setDefaultIdleEmotion(isNight ? 'sleepy' : 'normal');
  stage.setNightMode(isNight);
  stage.setDeepSleep(isDeepSleep);

  // Auto-suspend hands-free mic during night/deep-sleep window to prevent Android WebSpeech restart beeps overnight
  if (isNight && config.nightMuteMic && !manualNightMicOverride) {
    if (listener.isActive() && !busy) {
      micSuspendedForNight = true;
      listener.stop();
      syncHandsFreeButton();
      setVisualState('sleep', getSleepIdleLabel());
    }
  } else {
    manualNightMicOverride = false;
    if (micSuspendedForNight && wakeOverlay.hidden) {
      micSuspendedForNight = false;
      enableHandsFree().catch(() => {});
    }
  }
}

function showAlarmRingBanner(titleText, meta = {}) {
  if (!alarmRingBanner) return;
  activeRingingMeta = meta;
  if (alarmRingTitle) {
    alarmRingTitle.textContent = titleText;
  }
  alarmRingBanner.hidden = false;
  if (alarmBannerAutoHideTimer) clearTimeout(alarmBannerAutoHideTimer);
  alarmBannerAutoHideTimer = setTimeout(() => {
    hideAlarmRingBanner();
  }, 45000);
}

function hideAlarmRingBanner() {
  activeRingingMeta = null;
  if (alarmBannerAutoHideTimer) {
    clearTimeout(alarmBannerAutoHideTimer);
    alarmBannerAutoHideTimer = null;
  }
  if (alarmRingBanner) {
    alarmRingBanner.hidden = true;
  }
}

function snoozeActiveAlarm(minutes = 5) {
  const prevLabel = activeRingingMeta?.label || (activeRingingMeta?.isDailyWake ? '早安贪睡' : '贪睡唤醒');
  hideAlarmRingBanner();
  audio.stop((v) => stage.setMouthOpen(v));
  dinoStage.hideImmediate();
  alarm.setAlarm(Date.now() + minutes * 60 * 1000, prevLabel);
  flashStatusMessage(`💤 已贪睡 ${minutes} 分钟，稍后再叫你！`, 4500);
}

function dismissActiveAlarm() {
  hideAlarmRingBanner();
  audio.stop((v) => stage.setMouthOpen(v));
  dinoStage.hideImmediate();
  manualDeepSleepUntil = 0;
  syncNightMode(new Date());
  flashStatusMessage('☀️ 闹钟已关闭，元气满满开启新一天！', 4000);
}

if (btnAlarmDismiss) {
  btnAlarmDismiss.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissActiveAlarm();
  });
}

if (btnAlarmSnooze) {
  btnAlarmSnooze.addEventListener('click', (e) => {
    e.stopPropagation();
    snoozeActiveAlarm(5);
  });
}

function buildMorningDinoFact(master) {
  const now = new Date();
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const datePart = `今天是${now.getMonth() + 1}月${now.getDate()}日，${weekdays[now.getDay()]}`;
  const w = weather.getSnapshot();
  if (!w) {
    return `嗷呜！早安${master}！${datePart}，祝你今天元气满满！`;
  }
  const range =
    Number.isFinite(w.todayMin) && Number.isFinite(w.todayMax)
      ? `，气温${w.todayMin}到${w.todayMax}度`
      : `，当前${w.temp}度`;
  const rain = Number.isFinite(w.todayRainMax) ? `，降雨概率百分之${w.todayRainMax}` : '';
  return `嗷呜！早安${master}！${datePart}，${w.city}${w.text}${range}${rain}！`;
}

async function checkDailySleepWakeRoutines(now = new Date()) {
  if (!config.nightDimEnabled || now.getMinutes() !== 0) return;
  const dateKey = makeDateKey(now);
  const h = now.getHours();

  // 1) Automatic midnight / scheduled deep sleep announcement (default 00:00)
  if (config.autoSleepEnabled && h === config.nightDimStart && dateKey !== lastAutoSleepDateKey) {
    lastAutoSleepDateKey = dateKey;
    if (wakeOverlay.hidden && !busy && !audio.isMuted() && now.getTime() >= manualDeepSleepUntil) {
      const wakeH = Number.isFinite(Number(config.nightDimEnd)) ? Number(config.nightDimEnd) : 7;
      const sleepLine = `已经到休眠时间啦${config.masterName || '主人'}，我也闭上眼睛进入休眠陪着你，明早${wakeH}点准时叫你哦，晚安~`;
      await speakDirect(sleepLine, 'sleepy', '💤 自动休眠', null, { cacheable: true });
      syncNightMode(new Date());
    }
    return;
  }

  // 2) Automatic daily morning wake-up alarm (default 07:00)
  if (config.autoWakeEnabled && h === config.nightDimEnd && dateKey !== lastAutoWakeDateKey) {
    lastAutoWakeDateKey = dateKey;
    manualDeepSleepUntil = 0;
    syncNightMode(now);
    await handleAlarmTriggered({ label: '早安唤醒', isDailyWake: true });
  }
}

async function maybeRunProactiveCheck(now = new Date()) {
  const wSnap = weather.getSnapshot();
  if (wSnap) {
    ambient.setWeatherRaining(Boolean(wSnap.isRain));
  }
  if (!config.proactiveEnabled || !wakeOverlay.hidden || busy || audio.isMuted()) return;
  if (document.documentElement.dataset.nightMode === 'true') return;

  const ts = now.getTime();
  // 1) Sudden rain transition alert (at most once per 2 hours)
  if (wSnap) {
    const isRainNow = Boolean(wSnap.isRain);
    if (lastKnownWeatherRain === false && isRainNow && ts - lastProactiveRainAt >= PROACTIVE_RAIN_COOLDOWN_MS) {
      lastProactiveRainAt = ts;
      lastKnownWeatherRain = isRainNow;
      await speakDirect(
        `${config.masterName || '主人'}，外面${wSnap.city}好像开始下雨啦，记得关好窗户，出门别忘带伞哦！`,
        'surprised',
        '🌧️ 下雨提醒',
        null,
        { cacheable: false }
      );
      return;
    }
    lastKnownWeatherRain = isRainNow;
  }

  // 2) Low battery alert (<= 15% and unplugged, at most once per 45 minutes)
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.getBattery === 'function' &&
    ts - lastProactiveBatteryAt >= PROACTIVE_BATTERY_COOLDOWN_MS
  ) {
    try {
      const bat = await navigator.getBattery();
      if (bat && !bat.charging && Number.isFinite(bat.level) && bat.level <= 0.15) {
        lastProactiveBatteryAt = ts;
        const pct = Math.round(bat.level * 100);
        busy = true;
        listener.setPaused(true);
        try {
          stage.setEmotion('sad', 7000, `🪫 电量 ${pct}%`);
          setVisualState('speaking', `🪫 低电量提醒 (${pct}%)`);
          revealTopBar();
          await speakDinoWithStage(
            `嗷呜！报告${config.masterName || '主人'}，平板电量只剩百分之${pct}啦，快帮我们插上电源线吧！`,
            { badge: `🪫 电量仅剩 ${pct}%` }
          );
        } finally {
          finishSpeakingTurn();
        }
      }
    } catch {
      // Ignore battery API errors
    }
  }
}

function setVisualState(state, text) {
  stateDot.className = `state-dot state-${state}`;
  stateText.textContent = text;

  if (state === 'listening' || state === 'capturing') {
    stage.setStageAura('listening');
    micIndicator.textContent =
      state === 'capturing' ? '收音中...' : listener.isInCommandMode() ? '功能模式' : '监听中';
  } else if (state === 'thinking') {
    stage.setStageAura('thinking');
    micIndicator.textContent = '思考中';
  } else if (state === 'speaking') {
    stage.setStageAura('speaking');
    micIndicator.textContent = '回应中';
  } else {
    stage.setStageAura('idle');
    micIndicator.textContent = '未开麦';
  }
}

function flashStatusMessage(text, durationMs = 4200) {
  if (statusFlashTimer) clearTimeout(statusFlashTimer);
  stateText.textContent = text;
  revealTopBar();
  statusFlashTimer = setTimeout(() => {
    statusFlashTimer = null;
    if (!busy) {
      if (listener.isActive()) {
        setVisualState('listening', listener.getIdleListeningLabel());
      } else {
        setVisualState('sleep', getSleepIdleLabel());
      }
    }
  }, durationMs);
}

function finishSpeakingTurn({ armCommand = false } = {}) {
  busy = false;
  stage.setMouthOpen(0);
  if (listener.isActive()) {
    if (armCommand) {
      listener.armCommandMode();
    }
    listener.setPaused(false);
    setVisualState('listening', listener.getIdleListeningLabel());
    if (armCommand) {
      revealTopBar();
    }
  } else {
    setVisualState('sleep', getSleepIdleLabel());
  }
  // If night window began while a turn was mid-speech, honor night mic pause right after finishing
  if (!armCommand) {
    syncNightMode(new Date());
  }
}

function syncHandsFreeButton() {
  const on = listener.isActive();
  btnHandsfree.setAttribute('aria-pressed', String(on));
  btnHandsfree.querySelector('.btn-label').textContent = on ? '监听中' : '开麦';
  voiceStrip.hidden = !on;
}

function resolveEffectiveLayout(layoutMode = 'auto') {
  if (layoutMode === 'phone') return 'phone';
  if (layoutMode === 'tablet') return 'tablet';
  // Auto-detect phone landscape screens via both matchMedia and viewport metrics
  if (typeof window.matchMedia === 'function') {
    if (
      window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches ||
      window.matchMedia('(orientation: landscape) and (min-aspect-ratio: 19/10)').matches
    ) {
      return 'phone';
    }
  }
  const w = Math.min(window.innerWidth || 1024, document.documentElement.clientWidth || 1024);
  const h = Math.min(window.innerHeight || 600, document.documentElement.clientHeight || 600);
  if (w <= h) return 'tablet';
  return h <= 520 || w / Math.max(1, h) >= 1.9 ? 'phone' : 'tablet';
}

function syncClockBottomRowVisibility() {
  if (!clockBottomRow) return;
  const hasVisibleChild = Array.from(clockBottomRow.children).some((node) => !node.hidden);
  clockBottomRow.classList.toggle('is-empty', !hasVisibleChild);
}

function syncLayoutMode(cfg = config) {
  const prevLayout = document.documentElement.dataset.layout;
  const effective = resolveEffectiveLayout(cfg?.layoutMode || 'auto');
  document.documentElement.dataset.layout = effective;

  if (clockSubrow && clockHero && clockBottomRow) {
    if (effective === 'phone') {
      if (clockSubrow.parentElement !== clockBottomRow) {
        clockBottomRow.appendChild(clockSubrow);
      }
    } else if (clockSubrow.parentElement !== clockHero) {
      clockHero.appendChild(clockSubrow);
    }
  }
  syncClockBottomRowVisibility();
  if (prevLayout && prevLayout !== effective) {
    requestAnimationFrame(() => stage.resize());
  }
}

function applyAppearance(cfg) {
  const prevWaifuOnly = document.documentElement.dataset.waifuOnly;
  const nextWaifuOnly = String(Boolean(cfg.waifuOnlyMode));
  document.documentElement.dataset.theme = cfg.theme || 'midnight';
  document.documentElement.dataset.lowPower = String(Boolean(cfg.lowPower));
  document.documentElement.dataset.waifuOnly = nextWaifuOnly;
  perfBadge.textContent = cfg.lowPower ? '2GB 省电' : '标准画质';
  clock.setFormat(cfg.timeFormat);
  clock.setPersonality(cfg.personalityPreset);
  alarm.setFormat(cfg.timeFormat);
  ambient.configure(
    { mode: cfg.ambientSound, volume: cfg.ambientVolume },
    { allowStartContext: wakeOverlay.hidden }
  );
  syncLayoutMode(cfg);
  syncNightMode(new Date());
  if (prevWaifuOnly && prevWaifuOnly !== nextWaifuOnly) {
    requestAnimationFrame(() => stage.resize());
    if (cfg.waifuOnlyMode && wakeOverlay.hidden) {
      flashStatusMessage('✨ 已进入纯老婆模式 · 点屏幕顶部或两侧空白可呼出菜单', 4500);
    }
  }
}

async function requestScreenWakeLock() {
  if (!('wakeLock' in navigator)) {
    showWakeLockAlert('屏幕常亮不可用，建议开启平板充电常亮', 6000);
    return;
  }
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    return;
  }
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel = sentinel;
    clearWakeLockAlert();
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
      }
      if (!document.hidden) {
        showWakeLockAlert('屏幕常亮已中断，点击屏幕或重开全屏恢复', 6000);
      }
    });
  } catch {
    wakeLockSentinel = null;
    showWakeLockAlert('屏幕常亮启动失败，建议在平板开启充电常亮', 6000);
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!wakeLockSentinel || wakeLockSentinel.released) && wakeOverlay.hidden) {
    requestScreenWakeLock();
  }
});

async function speakDirect(
  text,
  emotion = 'happy',
  badgeOverride = '',
  angelOverride = null,
  { cacheable = false } = {}
) {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  stage.setEmotion(emotion, 6000, badgeOverride, angelOverride);
  if (!badgeOverride) {
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
  }
  setVisualState('speaking', `${config.name || '爱莉'} 正在说话...`);

  try {
    const speakRes = await audio.speak(text, config, {
      emotion,
      cacheable,
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });
    recordDiagnosticTurn({
      scene: badgeOverride || '直接播报',
      aiSpoken: text,
      ttsInput: speakRes?.sentInput || text,
      emotion,
      ttsSource: speakRes?.source || '',
      model: 'local',
    });
  } finally {
    finishSpeakingTurn();
  }
}

function getHourlyLineSlot(hour) {
  if (hour >= 6 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 21) return 'evening';
  return 'night';
}

function makeHourKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}-${date.getHours()}`;
}

async function handleWakeOnlyCall() {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  const preset = getPersonalityPreset(config.personalityPreset);
  const replyText = formatLine(preset.wakeReply || '我在呢{master}！直接说有什么事就好啦！');
  let warmTarget = null;

  try {
    stage.setEmotion('happy', 5000, '✨ 我在呢');
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', `${config.name || '爱莉'} 正在回应...`);
    const res = await audio.speakCalloutInstant(replyText, config, {
      emotion: 'happy',
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: 'happy', text: replyText };
    }
  } finally {
    finishSpeakingTurn();
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

async function handleCommandModeEnter() {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  const master = config.masterName || '主人';
  const ackText = `${master}，在！`;
  let warmTarget = null;

  try {
    stage.setEmotion('happy', 12000, '🛠️ 功能模式');
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', `🛠️ ${config.name || '爱莉'}：${ackText}`);
    revealTopBar();

    const res = await audio.speakCalloutInstant(ackText, config, {
      emotion: 'happy',
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: 'happy', text: ackText };
    }
  } finally {
    finishSpeakingTurn({ armCommand: true });
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

function handleCommandModeExit(reason) {
  if (reason === 'cancelled') {
    stage.setEmotion('normal', 2500);
    flashStatusMessage('🛠️ 已退出功能模式，回到正常聊天', 2800);
  } else {
    stage.setEmotion('normal', 1500);
    scheduleTopBarHide();
  }
}

async function speakDinoWithStage(
  text,
  { cfg = config, badge = '🦖 小恐龙', ignoreMute = false, forcePopup = false, minVisibleMs = 0 } = {}
) {
  const showVisual = forcePopup || cfg?.dinoPopupEnabled !== false;
  if (showVisual && (!audio.isMuted() || ignoreMute || forcePopup)) {
    dinoStage.show({ badgeText: badge, speaking: true });
  }
  const startedAt = Date.now();
  try {
    await audio.speakDinoLocal(text, { cfg, ignoreMute });
    if (minVisibleMs > 0) {
      const elapsed = Date.now() - startedAt;
      if (elapsed < minVisibleMs) {
        await new Promise((r) => setTimeout(r, minVisibleMs - elapsed));
      }
    }
  } finally {
    if (showVisual) {
      dinoStage.hide({ delayMs: 260 });
    }
  }
}

// Fast zero-wait Command Mode confirmation:
// Plays Angel's cached CosyVoice2 "已经完成啦！" (<15ms once cached) + instant local detail,
// instead of waiting 2-5s for cloud synthesis of a dynamic timestamp string.
async function speakFastCommandConfirmation({ angelAck, detailSpeech, fullSpeech, dinoBadge = '🦖 小恐龙收到' }) {
  let warmTarget = null;
  if (config.dinoRelayEnabled && angelAck && detailSpeech) {
    const res = await audio.speakCalloutInstant(angelAck, config, {
      emotion: 'happy',
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: 'happy', text: angelAck };
    }
    stage.setMouthOpen(0);
    await speakDinoWithStage(detailSpeech, { badge: dinoBadge });
  } else {
    await audio.speak(fullSpeech, config, {
      emotion: 'happy',
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });
  }
  return warmTarget;
}

async function handleCommandInput(cmdText) {
  const clean = String(cmdText || '').trim();
  if (!clean || busy) return;

  // 1) Try One-Time Alarm command first ("6点半叫我", "明天，下午3点开会", "明晚8点", "取消闹钟", "查看闹钟")
  const alarmCmd = parseAlarmCommand(clean);
  if (alarmCmd) {
    busy = true;
    listener.setPaused(true);
    const master = config.masterName || '主人';
    let warmTarget = null;
    try {
      let badge = '⏰ 闹钟';
      let angelAck = '';
      let detailSpeech = '';
      let fullSpeech = '';

      if (alarmCmd.action === 'set') {
        const saved = alarm.setAlarm(alarmCmd.targetAt, alarmCmd.label);
        const whenPhrase = formatAlarmSpokenPhrase(new Date(saved.targetAt), config.timeFormat);
        const taskPart = saved.label ? `叫你${saved.label}` : '叫你';
        const verb = saved.replacedPrevious ? '闹钟已改到' : '';
        badge = `⏰ ${whenPhrase}`;
        angelAck = '已经完成啦！';
        detailSpeech = `嗷呜！收到${master}，${verb}${whenPhrase}${taskPart}！`;
        fullSpeech = `已经完成啦，${verb}${whenPhrase}${taskPart}哦！`;
      } else if (alarmCmd.action === 'query') {
        const st = alarm.getStatus();
        if (st) {
          const whenPhrase = formatAlarmSpokenPhrase(new Date(st.targetAt), config.timeFormat);
          const taskPart = st.label ? `${st.label}` : '';
          badge = '⏰ 查看闹钟';
          fullSpeech = `${master}，你设了${whenPhrase}的${taskPart}闹钟哦！`;
          detailSpeech = `嗷呜！报告${master}，你设了${whenPhrase}的${taskPart}闹钟！`;
        } else {
          badge = '⏰ 无闹钟';
          fullSpeech = `${master}，目前还没有设定闹钟哦！`;
          detailSpeech = `嗷呜！报告${master}，目前还没有设定闹钟哦！`;
        }
      } else if (alarmCmd.action === 'cancel') {
        const cancelled = alarm.cancel({ silent: true });
        badge = '⏰ 已取消';
        if (cancelled) {
          angelAck = '已经完成啦！';
          detailSpeech = `嗷呜！收到${master}，闹钟已经取消啦！`;
          fullSpeech = `已经完成啦，闹钟已经帮你取消了哦！`;
        } else {
          fullSpeech = `${master}，目前没有设定中的闹钟哦！`;
          detailSpeech = `嗷呜！${master}，目前没有设定中的闹钟哦！`;
        }
      }

      stage.setEmotion('happy', 6000, badge);
      stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
      setVisualState('speaking', badge);
      revealTopBar();

      if (angelAck) {
        warmTarget = await speakFastCommandConfirmation({ angelAck, detailSpeech, fullSpeech, dinoBadge: badge });
      } else if (config.dinoRelayEnabled && detailSpeech) {
        await speakDinoWithStage(detailSpeech, { badge });
      } else {
        await audio.speak(fullSpeech, config, {
          emotion: 'happy',
          onMouth: (level) => stage.setMouthOpen(level),
          onFallbackNotice: (notice) => showModeAlert(notice, 6000),
        });
      }
    } finally {
      finishSpeakingTurn();
      if (warmTarget) {
        audio.warmOneFillerClip([warmTarget], config);
      }
    }
    return;
  }

  // 2) Try Ambient White Noise voice command ("打开雨声", "壁炉声", "关闭白噪音")
  const ambientCmd = parseAmbientVoiceCommand(clean);
  if (ambientCmd) {
    busy = true;
    listener.setPaused(true);
    let warmTarget = null;
    try {
      config = saveConfig({ ...config, ambientSound: ambientCmd.mode });
      ambient.configure({ mode: config.ambientSound, volume: config.ambientVolume }, { allowStartContext: true });
      const badge = ambientCmd.mode === 'off' ? '🔇 白噪音已关' : `🌧️ ${ambientCmd.label}`;
      stage.setEmotion('happy', 5000, badge);
      setVisualState('speaking', badge);
      revealTopBar();
      warmTarget = await speakFastCommandConfirmation({
        angelAck: '已经完成啦！',
        detailSpeech: `嗷呜！收到，已经为你${ambientCmd.mode === 'off' ? '关闭氛围白噪音' : `打开${ambientCmd.label}`}啦！`,
        fullSpeech: `已经完成啦，${ambientCmd.mode === 'off' ? '氛围白噪音已经关掉啦' : `已经为你打开${ambientCmd.label}哦`}！`,
        dinoBadge: badge,
      });
    } finally {
      finishSpeakingTurn();
      if (warmTarget) audio.warmOneFillerClip([warmTarget], config);
    }
    return;
  }

  // 3) Try Daily Omikuji Fortune ("抽今天运势", "抽个签")
  const fortuneCmd = detectDailyFortuneTrigger(clean);
  if (fortuneCmd) {
    await handleDailyFortune(fortuneCmd);
    return;
  }

  // 4) Try Countdown Timer & Pomodoro command ("倒计时3分钟泡面", "专注25分钟", "番茄钟", "取消倒计时")
  const timerCmd = parseTimerCommand(clean, { inCommandMode: true });
  if (timerCmd) {
    await handleTimerCommand(timerCmd, { fromCommandMode: true });
    return;
  }

  // 5) Unrecognized command inside Command Mode: guide briefly & re-arm 10s window
  busy = true;
  listener.setPaused(true);
  const guideText = '没听清指令哦，可以说6点半叫我、专注25分钟，或者抽今天运势！';
  let warmTarget = null;
  try {
    stage.setEmotion('thinking', 5000, '🛠️ 请再说一次指令');
    setVisualState('speaking', '🛠️ 请说闹钟或倒计时指令...');
    revealTopBar();
    const res = await audio.speakCalloutInstant(guideText, config, {
      emotion: 'normal',
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: 'normal', text: guideText };
    }
  } finally {
    finishSpeakingTurn({ armCommand: true });
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

async function handleAlarmTriggered(triggered) {
  // If tablet reloaded overnight and is waiting behind wakeOverlay (audio locked),
  // hold the alarm visibly on wakeOverlay so it plays immediately on first tap instead of vanishing silently!
  if (!wakeOverlay.hidden) {
    pendingOverdueAlarm = triggered;
    if (wakeAlarmNotice) {
      const label = triggered?.label ? `「${triggered.label}」` : '';
      wakeAlarmNotice.textContent = `⏰ ${label}闹钟已到点！点击下方任意按钮立即响铃播报`;
      wakeAlarmNotice.hidden = false;
    }
    return;
  }

  // Never drop an alarm if another turn is in progress: wait cleanly up to 60s for busy to clear
  const waitDeadline = Date.now() + 60000;
  while (busy && Date.now() < waitDeadline) {
    await new Promise((r) => setTimeout(r, 300));
  }
  if (busy) {
    // Last-resort preemption so a hung turn can never swallow a wake-up alarm
    audio.stop((v) => stage.setMouthOpen(v));
  }

  // NOTE: Intentionally rings EVEN during night auto-dim window (e.g. 6:30am wake-up alarm!)
  busy = true;
  listener.setPaused(true);
  const master = config.masterName || '主人';
  const now = new Date();
  const timePhrase = formatChineseClockPhrase(now, config.timeFormat).replace(/00分$/, '整');
  const isDailyWake = Boolean(triggered?.isDailyWake);
  const label = triggered?.label || '';
  const badgeText = isDailyWake
    ? `☀️ ${timePhrase} 早安唤醒`
    : label
      ? `⏰ ${label}时间到！`
      : `⏰ ${timePhrase}闹钟响啦！`;

  showAlarmRingBanner(badgeText, { label, isDailyWake });
  if (isDailyWake) {
    awardBondXp('morning', 8);
  }

  if (audio.isMuted()) {
    stage.setEmotion('surprised', 9000, badgeText);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    revealTopBar();
    flashStatusMessage(`${badgeText}（当前已静音）`, 6500);
    finishSpeakingTurn();
    return;
  }

  let followUpEmotion = 'happy';
  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();
  const dinoAlertText = isDailyWake
    ? buildMorningDinoFact(master)
    : label
      ? `嗷呜！闹钟响啦！报告${master}，现在是${timePhrase}，该${label}啦！`
      : `嗷呜！闹钟响啦！报告${master}，现在是${timePhrase}！`;
  const followUpPipeline = audio.createSpeechPipeline(config, {
    startPaused: true, // Synthesize DeepSeek + CosyVoice2 silently in parallel while ringtone & Dino play!
    onMouth: (level) => stage.setMouthOpen(level),
    onFirstPlay: () => {
      setVisualState('speaking', `${config.name || '爱莉'} 正在叫你...`);
    },
    onFallbackNotice: (notice) => showModeAlert(notice, 6000),
  });

  try {
    // 0) Fire DeepSeek streaming + CosyVoice2 pre-synthesis IMMEDIATELY at t=0 in background
    const promptUserMsg = isDailyWake
      ? `早上好！现在是${timePhrase}，每日早安闹钟响了，给我来一段早安叫醒和简短鼓励吧`
      : label
        ? `现在是${timePhrase}，我设定的「${label}」闹钟响了，叫我一下吧`
        : `现在是${timePhrase}，我设定的闹钟响了，叫我一下吧`;

    const llmPromise = brain.askStream(promptUserMsg, config, {
      weatherSummary,
      weatherSnapshot,
      bondSnapshot: bond.getSnapshot(),
      alarmContext: isDailyWake ? null : { timePhrase, label },
      ritualContext: isDailyWake ? { kind: 'morning', dinoFact: dinoAlertText } : null,
      onEmotion: (em) => {
        followUpEmotion = em || 'happy';
      },
      onSentence: (sentence, em) => {
        followUpPipeline.enqueue(sentence, em);
      },
      onFallbackNotice: (notice) => showModeAlert(notice, 6500),
    });

    // 1) Ring selected repo alarm MP3 (offline cached first, or synthetic fallback chime) with smooth fade-out
    const ringDurationMs = isCustomAlarmTrackUrl(config.alarmSound)
      ? Math.max(9000, (Number(config.alarmRingSec) || 10) * 1000 + 1000)
      : 9000;
    stage.setEmotion('surprised', ringDurationMs, badgeText);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', badgeText);
    revealTopBar();
    await audio.playAlarmRingtone(config);
    if (audio.isMuted() || !activeRingingMeta) {
      followUpPipeline.abort();
      return;
    }

    // 2) Little Dinosaur instant local time / morning weather report (with large pop-out!)
    stage.setEmotion('happy', 7000, isDailyWake ? '🦖 早安简报' : '🦖 小恐龙报时');
    setVisualState('speaking', isDailyWake ? `🦖 小恐龙早安简报` : `🦖 小恐龙报时 · ${timePhrase}`);
    await speakDinoWithStage(dinoAlertText, { badge: isDailyWake ? '🦖 早安天气简报' : '🦖 小恐龙报时' });
    if (audio.isMuted() || !activeRingingMeta) {
      followUpPipeline.abort();
      return;
    }

    // Brief breath pause before Angel's pre-synthesized DeepSeek voice jumps in with 0ms gap
    await new Promise((r) => setTimeout(r, 120));
    if (!activeRingingMeta) {
      followUpPipeline.abort();
      return;
    }

    // 3) Release Angel's DeepSeek + CosyVoice2 wake-up / morning briefing seamlessly
    stage.setEmotion(followUpEmotion, 8500);
    setVisualState('speaking', `${config.name || '爱莉'} 正在叫你...`);
    followUpPipeline.releasePlayback();

    const llmRes = await llmPromise;
    if (llmRes?.emotion && llmRes.emotion !== followUpEmotion) {
      stage.setEmotion(llmRes.emotion, 8500);
    }

    await followUpPipeline.finish();
    recordDiagnosticTurn({
      scene: isDailyWake ? '每日早安闹钟' : '一次性闹钟',
      userInput: promptUserMsg,
      dinoSpeech: dinoAlertText,
      llmResult: llmRes,
      pipeline: followUpPipeline,
      emotion: llmRes?.emotion || followUpEmotion,
    });
  } catch (err) {
    followUpPipeline.abort();
    console.error('[App] Alarm relay error:', err);
    recordDiagnosticTurn({
      scene: isDailyWake ? '每日早安闹钟' : '一次性闹钟',
      userInput: promptUserMsg,
      dinoSpeech: dinoAlertText,
      note: `异常:${err?.message || err}`,
    });
  } finally {
    finishSpeakingTurn();
  }
}

async function handleGoodnightRitual(userText = '晚安') {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  awardBondXp('goodnight', 8);

  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();
  const pipeline = audio.createSpeechPipeline(config, {
    onMouth: (level) => stage.setMouthOpen(level),
    onFirstPlay: () => {
      setVisualState('speaking', `🌙 ${config.name || '爱莉'} 正在道晚安...`);
    },
    onFallbackNotice: (notice) => showModeAlert(notice, 6000),
  });

  try {
    stage.setEmotion('sleepy', 9000, '🌙 晚安仪式');
    setVisualState('thinking', '🌙 正在准备晚安祝福...');
    revealTopBar();

    const llmRes = await brain.askStream(userText, config, {
      weatherSummary,
      weatherSnapshot,
      bondSnapshot: bond.getSnapshot(),
      ritualContext: { kind: 'goodnight' },
      onEmotion: (em) => stage.setEmotion(em || 'sleepy', 9000, '🌙 晚安'),
      onSentence: (sentence, em) => pipeline.enqueue(sentence, em || 'sleepy'),
      onFallbackNotice: (notice) => showModeAlert(notice, 6500),
    });

    await pipeline.finish();
    recordDiagnosticTurn({
      scene: '晚安仪式',
      userInput: userText,
      llmResult: llmRes,
      pipeline,
    });
    // Enter deep sleep ZZZ smoothly until next morning wake-up hour!
    manualDeepSleepUntil = getNextWakeTimestamp(new Date());
    manualNightMicOverride = false;
  } catch (err) {
    pipeline.abort();
    console.error('[App] Goodnight ritual error:', err);
  } finally {
    finishSpeakingTurn();
    syncNightMode(new Date());
  }
}

async function handleMorningBriefing(userText = '早安') {
  if (busy) return;
  manualDeepSleepUntil = 0;
  syncNightMode(new Date());
  busy = true;
  listener.setPaused(true);
  awardBondXp('morning', 8);

  const master = config.masterName || '主人';
  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();
  const dinoFact = buildMorningDinoFact(master);
  let followUpEmotion = 'happy';
  const followUpPipeline = audio.createSpeechPipeline(config, {
    startPaused: true,
    onMouth: (level) => stage.setMouthOpen(level),
    onFirstPlay: () => {
      setVisualState('speaking', `☀️ ${config.name || '爱莉'} 早安简报...`);
    },
    onFallbackNotice: (notice) => showModeAlert(notice, 6000),
  });

  try {
    const llmPromise = brain.askStream(userText, config, {
      weatherSummary,
      weatherSnapshot,
      bondSnapshot: bond.getSnapshot(),
      ritualContext: { kind: 'morning', dinoFact },
      onEmotion: (em) => {
        followUpEmotion = em || 'happy';
      },
      onSentence: (sentence, em) => followUpPipeline.enqueue(sentence, em),
      onFallbackNotice: (notice) => showModeAlert(notice, 6500),
    });

    stage.setEmotion('happy', 8000, '☀️ 早安简报');
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', '🦖 小恐龙早安播报...');
    revealTopBar();
    await speakDinoWithStage(dinoFact, { badge: '🦖 早安天气简报' });

    await new Promise((r) => setTimeout(r, 120));
    stage.setEmotion(followUpEmotion, 8000);
    followUpPipeline.releasePlayback();

    const llmRes = await llmPromise;
    await followUpPipeline.finish();
    recordDiagnosticTurn({
      scene: '早安简报',
      userInput: userText,
      dinoSpeech: dinoFact,
      llmResult: llmRes,
      pipeline: followUpPipeline,
    });
  } catch (err) {
    followUpPipeline.abort();
    console.error('[App] Morning briefing error:', err);
  } finally {
    finishSpeakingTurn();
  }
}

async function handleDailyFortune({ forceRedraw = false } = {}) {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  awardBondXp('fortune', 4);

  const master = config.masterName || '主人';
  const fortune = drawDailyFortune({ forceRedraw });
  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();
  let followUpEmotion = 'happy';
  const followUpPipeline = audio.createSpeechPipeline(config, {
    startPaused: true,
    onMouth: (level) => stage.setMouthOpen(level),
    onFirstPlay: () => {
      setVisualState('speaking', `${fortune.emoji} ${config.name || '爱莉'} 正在解签...`);
    },
    onFallbackNotice: (notice) => showModeAlert(notice, 6000),
  });

  try {
    const llmPromise = brain.askStream(
      `帮我解一下今天的运势签：${fortune.tier}，幸运物是${fortune.luckyItem}`,
      config,
      {
        weatherSummary,
        weatherSnapshot,
        bondSnapshot: bond.getSnapshot(),
        ritualContext: { kind: 'fortune', tier: fortune.tier, luckyItem: fortune.luckyItem },
        onEmotion: (em) => {
          followUpEmotion = em || 'happy';
        },
        onSentence: (sentence, em) => followUpPipeline.enqueue(sentence, em),
        onFallbackNotice: (notice) => showModeAlert(notice, 6500),
      }
    );

    stage.setEmotion('surprised', 7500, `${fortune.emoji} 摇签中...`);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', '🎋 正在摇今日运势签...');
    revealTopBar();
    await audio.playChime('fortune');

    const dinoLine = `嗷呜！摇出啦！${master}今天是——${fortune.tier}！幸运物是${fortune.luckyItem}！`;
    stage.setEmotion('happy', 7500, `${fortune.emoji} 今日${fortune.tier}`);
    setVisualState('speaking', `${fortune.emoji} 今日运势：${fortune.tier} · ${fortune.luckyItem}`);
    await speakDinoWithStage(dinoLine, { badge: `${fortune.emoji} 今日${fortune.tier}` });

    await new Promise((r) => setTimeout(r, 120));
    stage.setEmotion(followUpEmotion, 8500, `${fortune.emoji} ${fortune.tier}`);
    followUpPipeline.releasePlayback();

    const llmRes = await llmPromise;
    await followUpPipeline.finish();
    recordDiagnosticTurn({
      scene: '每日运势',
      userInput: '抽今日运势',
      dinoSpeech: dinoLine,
      llmResult: llmRes,
      pipeline: followUpPipeline,
      note: `${fortune.tier}/${fortune.luckyItem}`,
    });
  } catch (err) {
    followUpPipeline.abort();
    console.error('[App] Daily fortune error:', err);
  } finally {
    finishSpeakingTurn();
  }
}

async function handleDinoJealousySkit() {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  awardBondXp('chat', 3);

  const skit = getDinoJealousySkit(config.personalityPreset, config);
  let warmTarget = null;
  try {
    revealTopBar();
    // 1) Little Dinosaur pops out proudly!
    stage.setEmotion('surprised', 5000);
    setVisualState('speaking', '🦖 小恐龙得意中...');
    dinoStage.show({ badgeText: '🦖 嘿嘿被夸啦', speaking: true });
    await audio.speakDinoLocal(skit.dinoHappy, { cfg: config });

    // 2) Angel gets hilariously jealous while Dino is still on stage!
    stage.setEmotion(skit.angelEmotion, 7000, skit.angelBadge);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', skit.angelBadge);
    const res = await audio.speakCalloutInstant(skit.angelLine, config, {
      emotion: skit.angelEmotion,
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: skit.angelEmotion, text: skit.angelLine };
    }

    // 3) Little Dinosaur squeaks and retreats smoothly!
    stage.setMouthOpen(0);
    setVisualState('speaking', '🦖 小恐龙光速撤退...');
    dinoStage.show({ badgeText: '🦖 战略撤退！', speaking: true });
    await audio.speakDinoLocal(skit.dinoRetreat, { cfg: config });
  } finally {
    dinoStage.hide({ delayMs: 120 });
    finishSpeakingTurn();
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

async function handleTimerCommand(cmd, { fromCommandMode = false } = {}) {
  busy = true;
  listener.setPaused(true);
  const master = config.masterName || '主人';
  let warmTarget = null;

  try {
    let badge = '⏱️ 倒计时';
    let angelAck = '';
    let detailSpeech = '';
    let fullSpeech = '';

    if (cmd.action === 'start') {
      const mode = cmd.mode || 'normal';
      const started = timer.start(cmd.durationSec, cmd.label, { mode });
      const durText = formatDurationChinese(started.durationSec);
      const labelPart = started.label ? `${started.label}` : '';
      const isPomodoro = mode === 'pomodoro_focus';
      badge = isPomodoro ? `🍅 ${labelPart || '番茄专注'}` : `⏱️ ${labelPart || '计时开始'}`;
      angelAck = fromCommandMode ? '已经完成啦！' : '';
      detailSpeech = isPomodoro
        ? `嗷呜！收到${master}，${durText}${labelPart}开始，我会安安静静陪着你哦！`
        : `嗷呜！收到${master}，${durText}${labelPart}倒计时开始啦！`;
      fullSpeech = isPomodoro
        ? `已经完成啦，${durText}${labelPart}开始，加油哦${master}！`
        : fromCommandMode
          ? `已经完成啦，${durText}${labelPart}倒计时开始啦！`
          : `好呀${master}，${durText}${labelPart}倒计时已经开始啦！`;
    } else if (cmd.action === 'query') {
      const st = timer.getStatus();
      if (st) {
        const remText = formatDurationChinese(st.remainingSec);
        const labelPart = st.label ? `${st.label}` : '';
        badge = '⏱️ 查询倒计时';
        detailSpeech = `嗷呜！报告${master}，${labelPart}倒计时还剩${remText}！`;
        fullSpeech = `${master}，${labelPart}倒计时还剩${remText}哦！`;
      } else {
        badge = '⏱️ 无倒计时';
        detailSpeech = `嗷呜！报告${master}，现在没有正在运行的倒计时哦！`;
        fullSpeech = `${master}，现在还没有设置倒计时呢！`;
      }
    } else if (cmd.action === 'cancel') {
      const cancelled = timer.cancel({ silent: true });
      badge = '⏱️ 已取消';
      if (cancelled) {
        angelAck = fromCommandMode ? '已经完成啦！' : '';
        detailSpeech = `嗷呜！收到${master}，倒计时已经取消啦！`;
        fullSpeech = fromCommandMode
          ? `已经完成啦，倒计时已经帮你取消啦！`
          : `好呀${master}，倒计时已经帮你取消啦！`;
      } else {
        detailSpeech = `嗷呜！${master}，现在本来就没有倒计时在跑哦！`;
        fullSpeech = `${master}，现在没有正在运行的倒计时哦！`;
      }
    }

    stage.setEmotion('happy', 5000, badge);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', badge);
    revealTopBar();

    if (angelAck) {
      warmTarget = await speakFastCommandConfirmation({ angelAck, detailSpeech, fullSpeech, dinoBadge: badge });
    } else if (config.dinoRelayEnabled && detailSpeech) {
      await speakDinoWithStage(detailSpeech, { badge });
    } else {
      await audio.speak(fullSpeech, config, {
        emotion: 'happy',
        onMouth: (level) => stage.setMouthOpen(level),
        onFallbackNotice: (notice) => showModeAlert(notice, 6000),
      });
    }
  } finally {
    finishSpeakingTurn();
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

async function handleTimerExpired(expired) {
  // Wait cleanly if currently speaking so reminder never collides mid-sentence or gets dropped
  const waitDeadline = Date.now() + 45000;
  while (busy && Date.now() < waitDeadline) {
    await new Promise((r) => setTimeout(r, 300));
  }
  if (busy) return;

  busy = true;
  listener.setPaused(true);
  const master = config.masterName || '主人';
  const isPomodoroFocus = expired?.mode === 'pomodoro_focus';
  const isPomodoroBreak = expired?.mode === 'pomodoro_break';

  if (isPomodoroFocus) {
    awardBondXp('pomodoro', 12);
    const focusMin = Math.max(1, Math.round((expired.durationSec || 1500) / 60));
    const weatherSnapshot = weather.getSnapshot();
    const weatherSummary = weather.getPromptSummary();
    let followUpEmotion = 'happy';
    const followUpPipeline = audio.createSpeechPipeline(config, {
      startPaused: true,
      onMouth: (level) => stage.setMouthOpen(level),
      onFirstPlay: () => setVisualState('speaking', `🍅 ${config.name || '爱莉'} 正在夸你...`),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });
    try {
      const llmPromise = brain.askStream(
        `我刚完成了${focusMin}分钟的专注学习，夸夸我吧`,
        config,
        {
          weatherSummary,
          weatherSnapshot,
          bondSnapshot: bond.getSnapshot(),
          ritualContext: { kind: 'pomodoro', minutes: focusMin },
          onEmotion: (em) => {
            followUpEmotion = em || 'happy';
          },
          onSentence: (s, em) => followUpPipeline.enqueue(s, em),
        }
      );

      stage.setEmotion('happy', 9000, '🍅 专注完成！');
      stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
      setVisualState('speaking', `🍅 ${focusMin} 分钟专注圆满完成！`);
      revealTopBar();

      if (!audio.isMuted()) {
        if (config.timerUseAlarmSound && isCustomAlarmTrackUrl(config.alarmSound)) {
          await audio.playAlarmRingtone(config, { maxSecOverride: 5, fallbackChimeKind: 'pomodoro' });
        } else {
          await audio.playChime('pomodoro');
        }
        if (!audio.isMuted()) {
          await speakDinoWithStage(
            `嗷呜！太厉害啦${master}！${focusMin}分钟专注圆满完成，现在帮你开启5分钟休息倒计时！`,
            { badge: '🍅 专注完成！' }
          );
          await new Promise((r) => setTimeout(r, 120));
          stage.setEmotion(followUpEmotion, 8500);
          followUpPipeline.releasePlayback();
          await llmPromise;
          await followUpPipeline.finish();
        }
      }
      // Auto-start cozy 5-minute break timer!
      timer.start(5 * 60, '专注休息', { mode: 'pomodoro_break' });
    } catch (err) {
      followUpPipeline.abort();
      console.error('[App] Pomodoro completion error:', err);
    } finally {
      finishSpeakingTurn();
    }
    return;
  }

  const labelText = isPomodoroBreak
    ? '，5分钟休息时间结束啦，准备继续加油吧'
    : expired?.label
      ? `，你的${expired.label}时间到啦`
      : '';
  const alertSpeech = config.dinoRelayEnabled
    ? `嗷呜！时间到啦${master}${labelText}！`
    : `叮咚！倒计时时间到啦${master}${labelText}！`;

  try {
    const badge = isPomodoroBreak ? '☕ 休息结束！' : `⏱️ ${expired?.label || '时间到啦'}！`;
    stage.setEmotion('surprised', 8000, badge);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', badge);
    revealTopBar();

    if (!audio.isMuted()) {
      if (config.timerUseAlarmSound && isCustomAlarmTrackUrl(config.alarmSound)) {
        await audio.playAlarmRingtone(config, { maxSecOverride: 5, fallbackChimeKind: 'timer' });
      } else {
        await audio.playChime('timer');
      }
      if (audio.isMuted()) return;
      if (config.dinoRelayEnabled) {
        await speakDinoWithStage(alertSpeech, { badge: `🦖 ${expired?.label || '时间到啦'}！` });
      } else {
        await audio.speak(alertSpeech, config, {
          emotion: 'happy',
          onMouth: (level) => stage.setMouthOpen(level),
        });
      }
    }
  } finally {
    finishSpeakingTurn();
  }
}

async function maybeTriggerHourlyChime(now = new Date()) {
  if (!config.hourlyChimeEnabled) return;
  if (now.getMinutes() !== 0) return;

  const hourKey = makeHourKey(now);
  if (hourKey === lastChimedHourKey) return;
  lastChimedHourKey = hourKey;

  // Respect wake lock overlay, mute, active conversation, and night Do-Not-Disturb window!
  if (!wakeOverlay.hidden || audio.isMuted() || busy) return;
  if (config.nightDimEnabled && isWithinNightWindow(now.getHours(), config.nightDimStart, config.nightDimEnd)) {
    return;
  }

  busy = true;
  listener.setPaused(true);
  const preset = getPersonalityPreset(config.personalityPreset);
  const slot = getHourlyLineSlot(now.getHours());
  const angelLine = formatLine(
    preset.hourlyLines?.[slot] || '整点啦{master}，记得喝口水休息一下哦！'
  );
  const hourPhrase = formatChineseClockPhrase(now, config.timeFormat).replace(/00分$/, '整');
  let warmTarget = null;

  try {
    stage.setEmotion('happy', 7000, `🔔 ${hourPhrase}`);
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    setVisualState('speaking', `🔔 整点报时 · ${hourPhrase}`);

    await audio.playChime('hourly');
    if (audio.isMuted()) return;

    if (config.dinoRelayEnabled) {
      await speakDinoWithStage(`嗷呜！整点报时，现在是${hourPhrase}！`, { badge: `🦖 ${hourPhrase}` });
      if (audio.isMuted()) return;
      await new Promise((r) => setTimeout(r, 120));
    }

    const res = await audio.speakCalloutInstant(angelLine, config, {
      emotion: 'happy',
      onMouth: (level) => stage.setMouthOpen(level),
    });
    if (res?.needsWarmCache) {
      warmTarget = { emotion: 'happy', text: angelLine };
    }
  } finally {
    finishSpeakingTurn();
    if (warmTarget) {
      audio.warmOneFillerClip([warmTarget], config);
    }
  }
}

async function handleUserUtterance(userText) {
  const clean = String(userText || '').trim();
  if (!clean || busy) return;

  // Voice snooze when alarm banner is actively ringing
  if (alarmRingBanner && !alarmRingBanner.hidden && detectSnoozeCommand(clean)) {
    snoozeActiveAlarm(5);
    return;
  }

  // Dual-character jealousy comedy skit when user praises Little Dinosaur!
  if (config.dinoRelayEnabled && detectDinoJealousyTrigger(clean)) {
    await handleDinoJealousySkit();
    return;
  }

  // Daily fortune omikuji ("抽今天运势" / "抽个签")
  const fortuneCmd = detectDailyFortuneTrigger(clean);
  if (fortuneCmd) {
    await handleDailyFortune(fortuneCmd);
    return;
  }

  // Goodnight ritual -> sleepy farewell + auto enter Deep Sleep ZZZ until morning
  if (detectGoodnightTrigger(clean)) {
    await handleGoodnightRitual(clean);
    return;
  }

  // Morning briefing -> wake from sleep + Dino weather report + Angel cheer
  if (detectGoodMorningTrigger(clean)) {
    await handleMorningBriefing(clean);
    return;
  }

  // Functional commands (alarms / countdown timers / Pomodoro / white noise) are strictly gated inside 10s "功能模式"
  // so normal conversation never accidentally sets or cancels tools.

  busy = true;
  listener.setPaused(true);
  stage.setEmotion('thinking', 0);
  setVisualState('thinking', `${config.name || '爱莉'} 正在思考...`);

  let rememberedNotice = '';
  let emotionApplied = false;
  const preset = getPersonalityPreset(config.personalityPreset);
  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();
  const bondSnapshot = bond.getSnapshot();

  // Check if this is a fast fixed-fact query (time / date / weather / battery) for Little Dinosaur relay
  const dinoTask = config.dinoRelayEnabled
    ? await detectDinoRelayTask(clean, config, { weatherSnapshot })
    : null;

  if (dinoTask) {
    let followUpEmotion = 'happy';
    let calloutWarmTarget = null;
    const followUpPipeline = audio.createSpeechPipeline(config, {
      startPaused: true, // Synthesize DeepSeek + CosyVoice2 silently in parallel while Dino speaks!
      onMouth: (level) => stage.setMouthOpen(level),
      onFirstPlay: () => {
        setVisualState('speaking', `${config.name || '爱莉'} 正在接话...`);
      },
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });

    try {
      // 1) Fire DeepSeek streaming + CosyVoice2 follow-up synthesis IMMEDIATELY at t=0 in background
      const llmPromise = brain.askStream(clean, config, {
        weatherSummary,
        weatherSnapshot,
        bondSnapshot,
        dinoContext: { kind: dinoTask.kind, factText: dinoTask.dinoSpeech },
        onEmotion: (em) => {
          followUpEmotion = em || 'happy';
        },
        onSentence: (sentence, em) => {
          followUpPipeline.enqueue(sentence, em);
        },
        onFallbackNotice: (notice) => showModeAlert(notice, 6500),
      });

      // 2) Foreground Phase A: Angel calls out to Little Dinosaur (0ms if cached in IndexedDB)
      stage.setEmotion(dinoTask.calloutEmotion, 5000);
      stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
      setVisualState('speaking', `${config.name || '爱莉'} 正在喊小恐龙...`);
      const calloutRes = await audio.speakCalloutInstant(dinoTask.calloutText, config, {
        emotion: dinoTask.calloutEmotion,
        onMouth: (level) => stage.setMouthOpen(level),
      });
      if (calloutRes?.needsWarmCache) {
        calloutWarmTarget = { emotion: dinoTask.calloutEmotion, text: dinoTask.calloutText };
      }

      // 3) Foreground Phase B: Little Dinosaur pops out and reports accurately with 0ms local pet voice
      stage.setMouthOpen(0);
      stage.setEmotion('happy', 6500, dinoTask.badge);
      setVisualState('speaking', `${dinoTask.badge}...`);
      await speakDinoWithStage(dinoTask.dinoSpeech, { badge: dinoTask.badge });

      // Brief natural handoff breath before Angel's pre-synthesized voice jumps in
      await new Promise((r) => setTimeout(r, 120));

      // 4) Foreground Phase C: Release Angel's pre-synthesized CosyVoice2 follow-up with 0ms gap!
      stage.setEmotion(followUpEmotion, 8000);
      setVisualState('speaking', `${config.name || '爱莉'} 正在接话...`);
      followUpPipeline.releasePlayback();

      const llmRes = await llmPromise;
      const { emotion, newMemories } = llmRes;
      if (emotion && emotion !== followUpEmotion) {
        stage.setEmotion(emotion, 8000);
      }

      if (config.autoRemember && Array.isArray(newMemories) && newMemories.length > 0) {
        const merged = sanitizeFixedMemories([...config.fixedMemories, ...newMemories]);
        if (merged.length > config.fixedMemories.length) {
          config = saveConfig({ ...config, fixedMemories: merged });
          rememberedNotice = `已记入固定记忆：${newMemories[0]}`;
        }
      }

      await followUpPipeline.finish();
      recordDiagnosticTurn({
        scene: `小恐龙接力(${dinoTask.kind})`,
        userInput: clean,
        dinoSpeech: dinoTask.dinoSpeech,
        llmResult: llmRes,
        pipeline: followUpPipeline,
        emotion: emotion || followUpEmotion,
      });
      awardBondXp('chat', 3);
    } catch (err) {
      followUpPipeline.abort();
      console.error('[App] Dino relay error:', err);
      recordDiagnosticTurn({
        scene: `小恐龙接力(${dinoTask.kind})`,
        userInput: clean,
        dinoSpeech: dinoTask.dinoSpeech,
        pipeline: followUpPipeline,
        note: `异常:${err?.message || err}`,
      });
      stage.setEmotion('sad', 5000);
      const errMsg = `对话异常：${err.message || err}`;
      showModeAlert(errMsg, 6500);
      flashStatusMessage(errMsg, 5000);
    } finally {
      finishSpeakingTurn();
      if (rememberedNotice) {
        flashStatusMessage(`🧠 ${rememberedNotice}`, 4500);
      }
      // Cache this exact Angel callout (or 1 remaining callout) silently in background for <15ms next time
      const warmQueue = calloutWarmTarget
        ? [calloutWarmTarget, ...getAllPersonalityDinoCallouts(config)]
        : getAllPersonalityDinoCallouts(config);
      audio.warmOneFillerClip(warmQueue, config);
    }
    return;
  }

  const pipeline = audio.createSpeechPipeline(config, {
    onMouth: (level) => stage.setMouthOpen(level),
    onFirstPlay: () => {
      setVisualState('speaking', `${config.name || '爱莉'} 正在回应...`);
    },
    onFallbackNotice: (notice) => showModeAlert(notice, 6000),
  });

  // Zero-latency cached backchannel plays in <15ms if already in IndexedDB
  if (config.fastFillerEnabled && !audio.isMuted()) {
    pipeline.tryEnqueueCachedFiller(preset.fillers);
  }

  try {
    const llmRes = await brain.askStream(clean, config, {
      weatherSummary,
      weatherSnapshot,
      bondSnapshot,
      onEmotion: (em) => {
        if (emotionApplied) return;
        emotionApplied = true;
        stage.setEmotion(em, 8000);
        if (em === 'happy' || em === 'surprised' || em === 'shy') {
          stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
        }
      },
      onSentence: (sentence, em) => {
        pipeline.enqueue(sentence, em);
      },
      onFallbackNotice: (notice) => showModeAlert(notice, 6500),
    });
    const { emotion, newMemories } = llmRes;

    if (!emotionApplied) {
      stage.setEmotion(emotion, 8000);
    }

    if (config.autoRemember && Array.isArray(newMemories) && newMemories.length > 0) {
      const merged = sanitizeFixedMemories([...config.fixedMemories, ...newMemories]);
      if (merged.length > config.fixedMemories.length) {
        config = saveConfig({ ...config, fixedMemories: merged });
        rememberedNotice = `已记入固定记忆：${newMemories[0]}`;
      }
    }

    await pipeline.finish();
    recordDiagnosticTurn({
      scene: '语音对话',
      userInput: clean,
      llmResult: llmRes,
      pipeline,
      emotion,
    });
    awardBondXp('chat', 3);
  } catch (err) {
    pipeline.abort();
    console.error('[App] Reply error:', err);
    recordDiagnosticTurn({
      scene: '语音对话',
      userInput: clean,
      pipeline,
      note: `异常:${err?.message || err}`,
    });
    stage.setEmotion('sad', 5000);
    const errMsg = `对话异常：${err.message || err}`;
    showModeAlert(errMsg, 6500);
    flashStatusMessage(errMsg, 5000);
  } finally {
    finishSpeakingTurn();
    if (rememberedNotice) {
      flashStatusMessage(`🧠 ${rememberedNotice}`, 4500);
    }
    // Lazily cache 1 tiny filler or dino callout clip in background
    if (config.fastFillerEnabled) {
      audio.warmOneFillerClip(preset.fillers, config);
    }
  }
}

async function enableHandsFree() {
  await audio.unlock();
  await requestScreenWakeLock();
  try {
    await listener.start(config);
    syncHandsFreeButton();
    return true;
  } catch (err) {
    syncHandsFreeButton();
    const errMsg = `开麦失败：${err.message || err}`;
    setVisualState('sleep', errMsg);
    showModeAlert(errMsg, 6500);
    revealTopBar();
    return false;
  }
}

function disableHandsFree() {
  listener.stop();
  syncHandsFreeButton();
  setVisualState('sleep', '已暂停监听 · 点击「开麦」恢复');
}

function buildWakeGreeting(micReady) {
  const preset = getPersonalityPreset(config.personalityPreset);
  const master = config.masterName || '主人';
  const name = config.name || '爱莉';
  const bday = isBirthdayToday(config.masterBirthday) ? `今天还是你的生日呢，生日快乐呀！` : '';
  return preset.wakeText({ master, name, bday, micReady });
}

// ==========================================================================
// Wake Overlay, Top Bar Auto-Hide & Top Bar Events
// ==========================================================================
document.addEventListener('pointerdown', (event) => {
  if (!wakeOverlay.hidden || settingsDialog.open) return;
  const target = event.target;
  if (topBar && topBar.contains(target)) {
    revealTopBar();
    return;
  }
  if (config.waifuOnlyMode) {
    // In Pure Waifu Mode, reveal floating top bar when tapping top edge, portrait bottom blank space,
    // or landscape outer margins
    const w = window.innerWidth || 1024;
    const h = window.innerHeight || 600;
    const inTopBand = event.clientY <= 80;
    const inOuterMargin = w > h && (event.clientX <= w * 0.18 || event.clientX >= w * 0.82);
    const inPortraitBottom = w <= h && event.clientY >= h - 76;
    if (inTopBand || inOuterMargin || inPortraitBottom) {
      revealTopBar();
    }
    return;
  }
  // Tapping blank space / clock pane reveals the top bar & resets 10s hide timer;
  // tapping the character itself keeps the clean desk stage undisturbed.
  if (avatarPane && avatarPane.contains(target)) {
    return;
  }
  revealTopBar();
});

function consumePendingOverdueAlarm() {
  if (wakeAlarmNotice) {
    wakeAlarmNotice.hidden = true;
    wakeAlarmNotice.textContent = '';
  }
  const due = pendingOverdueAlarm;
  pendingOverdueAlarm = null;
  return due;
}

btnStartHandsfree.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  scheduleTopBarHide();
  await audio.unlock();
  ambient.unlock();
  await requestScreenWakeLock();

  // Probe real microphone permission during the click gesture before speaking,
  // avoiding premature rec.abort() on Chrome's first-time WebSpeech prompt.
  const perm = await listener.probeMicrophonePermission();
  if (!perm.ok && perm.reason) {
    showModeAlert(perm.reason, 6500);
    setVisualState('sleep', perm.reason);
    revealTopBar();
  }

  const overdue = consumePendingOverdueAlarm();
  if (overdue) {
    await handleAlarmTriggered(overdue);
  } else {
    await speakDirect(buildWakeGreeting(perm.ok), 'happy', '', null, { cacheable: true });
  }

  if (perm.ok) {
    const isNightNow =
      Boolean(config.nightDimEnabled) &&
      isWithinNightWindow(new Date().getHours(), config.nightDimStart, config.nightDimEnd);
    if (isNightNow && config.nightMuteMic) {
      manualNightMicOverride = true;
    }
    await enableHandsFree();
  }
});

btnStartSilent.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  scheduleTopBarHide();
  await audio.unlock();
  ambient.unlock();
  await requestScreenWakeLock();
  const overdue = consumePendingOverdueAlarm();
  if (overdue) {
    await handleAlarmTriggered(overdue);
  } else {
    setVisualState('sleep', '时钟待机中 · 随时可点右上角开麦');
  }
});

btnWakeSettings.addEventListener('click', () => {
  openSettingsModal();
});

btnHandsfree.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  ambient.unlock();
  const overdue = consumePendingOverdueAlarm();
  if (listener.isActive()) {
    micSuspendedForNight = false;
    manualNightMicOverride = false;
    disableHandsFree();
  } else {
    micSuspendedForNight = false;
    manualDeepSleepUntil = 0;
    const isNightNow =
      Boolean(config.nightDimEnabled) &&
      isWithinNightWindow(new Date().getHours(), config.nightDimStart, config.nightDimEnd);
    if (isNightNow && config.nightMuteMic) {
      manualNightMicOverride = true;
    }
    syncNightMode(new Date());
    await enableHandsFree();
  }
  if (overdue) {
    await handleAlarmTriggered(overdue);
  }
});

btnMute.addEventListener('click', () => {
  const nextMuted = !audio.isMuted();
  audio.setMuted(nextMuted, (v) => stage.setMouthOpen(v));
  ambient.setMuted(nextMuted);
  if (nextMuted) {
    dinoStage.hideImmediate();
    hideAlarmRingBanner();
  }
  btnMute.setAttribute('aria-pressed', String(nextMuted));
  btnMute.querySelector('.btn-icon').textContent = nextMuted ? '🔇' : '🔊';
  btnMute.querySelector('.btn-label').textContent = nextMuted ? '已静音' : '语音';
});

btnGreet.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  await audio.unlock();
  const preset = getPersonalityPreset(config.personalityPreset);
  const master = config.masterName || '主人';
  const timePhrase = formatChineseClockPhrase(new Date(), config.timeFormat);
  const w = weather.getSnapshot();
  const weatherTip =
    w && (w.isRain || (Number.isFinite(w.next3hRainProb) && w.next3hRainProb >= 50))
      ? `外面${w.city}${w.text}，出门记得带伞哦！`
      : '';
  const isBirthday = isBirthdayToday(config.masterBirthday);
  const text = preset.greetText({ master, timePhrase, weatherTip, isBirthday });
  const greetEmotion = config.personalityPreset === 'yandere' && !isBirthday ? 'shy' : 'happy';
  await speakDirect(text, greetEmotion);
});

btnFullscreen.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      await requestScreenWakeLock();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    // Some iOS/old webviews don't allow fullscreen API
  }
});

btnSettings.addEventListener('click', () => {
  openSettingsModal();
});

// ==========================================================================
// Native Settings Modal (<dialog closedby="any"> + fallback)
// ==========================================================================
const fieldIds = {
  name: 'cfg-name',
  personalityPreset: 'cfg-personality-preset',
  modelPreset: 'cfg-model-preset',
  customModelUrl: 'cfg-custom-model-url',
  theme: 'cfg-theme',
  layoutMode: 'cfg-layout-mode',
  waifuOnlyMode: 'cfg-waifu-only',
  timeFormat: 'cfg-time-format',
  lowPower: 'cfg-low-power',
  nightDimEnabled: 'cfg-night-dim-enabled',
  nightDimStart: 'cfg-night-dim-start',
  nightDimEnd: 'cfg-night-dim-end',
  autoSleepEnabled: 'cfg-auto-sleep',
  autoWakeEnabled: 'cfg-auto-wake',
  nightMuteMic: 'cfg-night-mute-mic',
  hourlyChimeEnabled: 'cfg-hourly-chime',
  proactiveEnabled: 'cfg-proactive',
  alarmSound: 'cfg-alarm-sound',
  alarmRingSec: 'cfg-alarm-ring-sec',
  timerUseAlarmSound: 'cfg-timer-use-alarm',
  alarmAudioRepo: 'cfg-alarm-audio-repo',
  ambientSound: 'cfg-ambient-sound',
  ambientVolume: 'cfg-ambient-volume',
  weatherEnabled: 'cfg-weather-enabled',
  weatherCity: 'cfg-weather-city',
  weatherLat: 'cfg-weather-lat',
  weatherLon: 'cfg-weather-lon',
  masterName: 'cfg-master-name',
  masterBirthday: 'cfg-master-birthday',
  masterBio: 'cfg-master-bio',
  autoRemember: 'cfg-auto-remember',
  contextTurns: 'cfg-context-turns',
  persistContext: 'cfg-persist-context',
  autoSummarize: 'cfg-auto-summarize',
  siliconflowRegion: 'cfg-siliconflow-region',
  llmProvider: 'cfg-llm-provider',
  llmModelPreset: 'cfg-llm-model-preset',
  llmModel: 'cfg-llm-model',
  llmKey: 'cfg-llm-key',
  persona: 'cfg-persona',
  audioKey: 'cfg-audio-key',
  ttsProvider: 'cfg-tts-provider',
  ttsVoice: 'cfg-tts-voice',
  ttsCustomVoice: 'cfg-tts-custom-voice',
  ttsSpeed: 'cfg-tts-speed',
  ttsPitch: 'cfg-tts-pitch',
  ttsEmotionPromptEnabled: 'cfg-tts-emotion-prompt',
  fastFillerEnabled: 'cfg-fast-filler',
  dinoRelayEnabled: 'cfg-dino-relay',
  dinoPopupEnabled: 'cfg-dino-popup',
  dinoVoiceUri: 'cfg-dino-voice',
  dinoSpeed: 'cfg-dino-speed',
  dinoPitch: 'cfg-dino-pitch',
  sttProvider: 'cfg-stt-provider',
  listenMode: 'cfg-listen-mode',
  hotStandbySec: 'cfg-hot-standby-sec',
  wakeWords: 'cfg-wake-words',
  vadThreshold: 'cfg-vad-threshold',
  vadSilenceSec: 'cfg-vad-silence',
};

const el = (id) => document.getElementById(id);

function populateLlmModelSelect(llmProvider, region, selectedModel) {
  const selectEl = el(fieldIds.llmModelPreset);
  const models = getLlmModelsForProvider(llmProvider, region);
  selectEl.textContent = '';
  for (const item of models) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.label;
    selectEl.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = '自定义模型名称...';
  selectEl.appendChild(customOpt);

  const normalized = String(selectedModel || '').trim() || getDefaultLlmModel(llmProvider, region);
  const matched = models.some((m) => m.id === normalized);
  selectEl.value = matched ? normalized : 'custom';
  el(fieldIds.llmModel).value = normalized;
}

function renderFixedMemoryList() {
  fixedMemoryListEl.textContent = '';
  if (draftFixedMemories.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'memory-empty';
    empty.textContent = '暂无固定记忆，可在下方添加，或直接语音说「记住……」';
    fixedMemoryListEl.appendChild(empty);
    return;
  }

  draftFixedMemories.forEach((text, index) => {
    const chip = document.createElement('span');
    chip.className = 'memory-item';

    const span = document.createElement('span');
    span.className = 'memory-item-text';
    span.textContent = text;
    span.title = text;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'memory-remove-btn';
    btn.setAttribute('aria-label', `删除记忆：${text}`);
    btn.textContent = '×';
    btn.addEventListener('click', () => {
      draftFixedMemories.splice(index, 1);
      renderFixedMemoryList();
    });

    chip.appendChild(span);
    chip.appendChild(btn);
    fixedMemoryListEl.appendChild(chip);
  });
}

function addDraftMemory() {
  const val = newMemoryInput.value.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!val) return;
  if (draftFixedMemories.length >= MAX_FIXED_MEMORIES) {
    newMemoryInput.value = '';
    return;
  }
  draftFixedMemories = sanitizeFixedMemories([...draftFixedMemories, val]);
  newMemoryInput.value = '';
  renderFixedMemoryList();
}

function syncBondDisplay() {
  const snap = bond.getSnapshot();
  if (bondLevelText) {
    const streak = snap.streakDays > 0 ? ` · 陪伴 ${snap.streakDays} 天` : '';
    bondLevelText.textContent = `💗 亲密度 Lv.${snap.level} · ${snap.title}${streak}`;
  }
  if (bondMetaText) {
    bondMetaText.textContent = snap.nextMinXp ? `${snap.xp} / ${snap.nextMinXp} pt` : `${snap.xp} pt (MAX)`;
  }
  if (bondBarFill) {
    const pct = snap.nextMinXp ? Math.min(100, Math.round((snap.xp / snap.nextMinXp) * 100)) : 100;
    bondBarFill.style.width = `${pct}%`;
  }
}

function syncChatLogDisplay() {
  if (!chatLogMeta) return;
  const st = chatLog.getStats();
  chatLogMeta.textContent =
    st.count > 0 ? `已记录 ${st.count} / ${st.max} 条（最新：${st.lastTime.slice(5, 16)}）` : '已记录 0 条日志';
  if (btnExportChatLog) {
    btnExportChatLog.disabled = st.count === 0;
  }
}

function syncContextStatusDisplay() {
  const snap = brain.getMemorySnapshot();
  contextMemoryMeta.textContent = `已记住 ${snap.turnCount} 轮对话`;
  el('cfg-context-summary').value = snap.summary;
  syncBondDisplay();
  syncChatLogDisplay();
}

async function syncAlarmCacheMetaDisplay(selectedUrl = '') {
  if (!alarmCacheMeta) return;
  try {
    const stats = await alarmAudioStore.getCacheStats();
    const target = normalizeTrackUrl(selectedUrl || el(fieldIds.alarmSound)?.value || config.alarmSound);
    const isCustom = isCustomAlarmTrackUrl(target);
    if (btnCacheAlarm) {
      btnCacheAlarm.disabled = !isCustom;
    }
    if (isCustom) {
      const rec = await alarmAudioStore.getCachedRecord(target);
      const trackInfo = discoveredAlarmTracks.find((t) => t.url === target);
      if (rec && rec.blob) {
        const outdated = Boolean(trackInfo?.version && rec.version && trackInfo.version !== rec.version);
        const sz = formatTrackBytes(rec.size || rec.blob.size);
        alarmCacheMeta.textContent = outdated
          ? `本地缓存版本较旧（${sz}）· 仓库文件已更新，点保存或立即缓存将同步最新版`
          : `✅ 当前铃声已离线缓存（${sz} · 断网也能秒响 · 共缓存 ${stats.count} 首）`;
        return;
      }
      alarmCacheMeta.textContent =
        stats.count > 0
          ? `当前所选铃声尚未离线缓存（点保存或试听自动缓存 · 已有 ${stats.count} 首缓存）`
          : '当前所选铃声尚未离线缓存（点保存、试听或右侧按钮立即缓存）';
      return;
    }
    alarmCacheMeta.textContent =
      stats.count > 0
        ? `当前使用内置合成铃声（本地仍保留 ${stats.count} 首已缓存铃声，${formatTrackBytes(stats.totalBytes)}）`
        : '当前使用内置清脆合成铃声（0 流量、无需缓存）';
  } catch {
    alarmCacheMeta.textContent = '本地铃声缓存就绪';
  }
}

function renderAlarmTrackSelectOptions(tracks, selectedUrl) {
  const selectEl = el(fieldIds.alarmSound);
  if (!selectEl) return;
  const target = normalizeTrackUrl(selectedUrl);
  selectEl.textContent = '';

  const list = Array.isArray(tracks) ? tracks : [];
  for (const t of list) {
    const opt = document.createElement('option');
    opt.value = t.url;
    const tags = [];
    if (t.url === './audio/angel_morning.mp3') tags.push('默认');
    const sizeText = formatTrackBytes(t.size);
    if (sizeText) tags.push(sizeText);
    if (t.cached) tags.push('已缓存');
    else if (t.staleCache) tags.push('有更新');
    if (t.source === 'cache-only') tags.push('仅本地缓存');
    opt.textContent = `🎵 ${t.name}${tags.length > 0 ? `（${tags.join(' · ')}）` : ''}`;
    selectEl.appendChild(opt);
  }

  if (isCustomAlarmTrackUrl(target) && !list.some((t) => t.url === target)) {
    const savedOpt = document.createElement('option');
    savedOpt.value = target;
    savedOpt.textContent = `🎵 ${extractTrackNameFromUrl(target)}（已保存）`;
    selectEl.appendChild(savedOpt);
  }

  const synthOpt = document.createElement('option');
  synthOpt.value = 'synth';
  synthOpt.textContent = '🔔 内置清脆合成铃声（0 流量 · 1.5 秒）';
  selectEl.appendChild(synthOpt);

  selectEl.value = target;
}

async function refreshAlarmTrackList({ selectedUrl = '', repoSlug = '', forceRefresh = false } = {}) {
  const target = normalizeTrackUrl(selectedUrl || el(fieldIds.alarmSound)?.value || config.alarmSound);
  if (alarmTrackHint && forceRefresh) {
    alarmTrackHint.textContent = '正在扫描仓库 audio/ 目录中的音频文件...';
  }
  if (btnRefreshAlarmTracks) btnRefreshAlarmTracks.disabled = true;
  try {
    const result = await alarmAudioStore.discoverTracks({
      forceRefresh,
      repoSlug: repoSlug || el(fieldIds.alarmAudioRepo)?.value || config.alarmAudioRepo,
    });
    discoveredAlarmTracks = result.tracks;
    // If previously selected track was renamed/removed from repo (not in live repo listing and not cached),
    // smoothly auto-select the first available repo track instead of leaving a dead 404 entry.
    let resolvedTarget = target;
    const isAuthoritative = result.source === 'local' || result.source === 'github' || result.source === 'manifest';
    if (isAuthoritative && isCustomAlarmTrackUrl(target)) {
      const matched = result.tracks.find((t) => t.url === target);
      if (!matched || matched.source === 'cache-only') {
        const firstLive = result.tracks.find((t) => t.source !== 'cache-only');
        if (firstLive && !matched) {
          resolvedTarget = firstLive.url;
        }
      }
    }
    renderAlarmTrackSelectOptions(result.tracks, resolvedTarget);
    syncConditionalSettingsFields();

    if (alarmTrackHint) {
      const n = result.tracks.length;
      if (result.source === 'local') {
        alarmTrackHint.textContent = `已从本地 audio/ 目录自动检测到 ${n} 首铃声`;
      } else if (result.source === 'github') {
        alarmTrackHint.textContent = `已从 GitHub 仓库（${result.repo}）自动检测到 ${n} 首铃声`;
      } else if (result.source === 'manifest') {
        alarmTrackHint.textContent = `已从 audio/manifest.json 检测到 ${n} 首铃声`;
      } else if (result.source === 'cached-list' || result.source === 'stale-list') {
        const repoTip = result.repo ? ` · ${result.repo}` : '';
        alarmTrackHint.textContent = `已加载 ${n} 首仓库铃声${repoTip}（上传新 MP3 后点「🔄 扫描铃声」立即刷新）`;
      } else {
        alarmTrackHint.textContent = result.repo
          ? `暂未在 ${result.repo} 的 audio/ 检测到更多文件，当前保留默认与本地缓存铃声`
          : '当前使用默认与本地缓存铃声（部署到 GitHub Pages 后会自动扫描仓库 audio/ 目录）';
      }
    }
    await syncAlarmCacheMetaDisplay(el(fieldIds.alarmSound)?.value || target);
    return result;
  } finally {
    if (btnRefreshAlarmTracks) btnRefreshAlarmTracks.disabled = false;
  }
}

async function warmActiveAlarmCacheInBackground(cfg = config) {
  let target = normalizeTrackUrl(cfg?.alarmSound);
  if (!isCustomAlarmTrackUrl(target)) return;
  try {
    const discovery = await alarmAudioStore.discoverTracks({
      forceRefresh: false,
      repoSlug: cfg?.alarmAudioRepo || '',
    });
    discoveredAlarmTracks = discovery.tracks;
    let matched = discovery.tracks.find((t) => t.url === target);
    // Auto-heal if the saved track was renamed/deleted in repo and isn't cached locally
    if (!matched && discovery.tracks.length > 0) {
      const firstLive = discovery.tracks.find((t) => t.source !== 'cache-only') || discovery.tracks[0];
      if (firstLive && isCustomAlarmTrackUrl(firstLive.url)) {
        target = firstLive.url;
        matched = firstLive;
        config = saveConfig({ ...config, alarmSound: target });
      }
    }
    await alarmAudioStore.ensureCached(matched || target, { protectedUrls: [target] });
  } catch {
    // Best-effort offline pre-caching; playback still falls back to direct URL or chime
  }
}

async function syncTtsCacheDisplay() {
  if (!ttsCacheMeta) return;
  try {
    const stats = await audio.getCacheStats();
    if (stats.count > 0) {
      ttsCacheMeta.textContent = `本地互动缓存：${stats.count} 条（${formatBytesCompact(stats.totalBytes)} · 零消耗秒播）`;
    } else {
      ttsCacheMeta.textContent = '本地互动缓存：0 条（戳身体部位后自动永久缓存）';
    }
  } catch {
    ttsCacheMeta.textContent = '本地互动缓存：0 条';
  }
}

function populateDinoVoiceSelect(selectedUri = '') {
  const selectEl = el(fieldIds.dinoVoiceUri);
  if (!selectEl) return;

  const voices = audio.getBrowserVoices();
  const zhVoices = voices.filter((v) => v.isChinese);
  const otherVoices = voices.filter((v) => !v.isChinese);
  const target = String(selectedUri || '').trim();

  selectEl.textContent = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = '自动选择（推荐 · 优先可爱中文音色）';
  selectEl.appendChild(autoOpt);

  if (zhVoices.length > 0) {
    const zhGroup = document.createElement('optgroup');
    zhGroup.label = `中文音色（${zhVoices.length} 个 · 推荐）`;
    for (const v of zhVoices) {
      const opt = document.createElement('option');
      opt.value = v.uri;
      opt.textContent = v.label;
      zhGroup.appendChild(opt);
    }
    selectEl.appendChild(zhGroup);
  }

  if (otherVoices.length > 0) {
    const otherGroup = document.createElement('optgroup');
    otherGroup.label = `其他浏览器内置音色（${otherVoices.length} 个）`;
    for (const v of otherVoices) {
      const opt = document.createElement('option');
      opt.value = v.uri;
      opt.textContent = v.label;
      otherGroup.appendChild(opt);
    }
    selectEl.appendChild(otherGroup);
  }

  if (target && !voices.some((v) => v.uri === target || v.name === target)) {
    const savedOpt = document.createElement('option');
    savedOpt.value = target;
    savedOpt.textContent = `${target}（已保存 · 等待本机加载）`;
    selectEl.appendChild(savedOpt);
  }

  selectEl.value = target;

  if (dinoVoiceHint) {
    if (voices.length > 0) {
      dinoVoiceHint.textContent = `已检测到 ${zhVoices.length} 个中文音色（本机浏览器共 ${voices.length} 个可用音色）`;
    } else {
      dinoVoiceHint.textContent = '暂未检测到浏览器内置音色，可点击「重新检测」或确认系统语音引擎已启用';
    }
  }
}

function syncConditionalSettingsFields() {
  el('cfg-custom-model-wrap').hidden = el('cfg-model-preset').value !== 'custom';
  const nightDisabled = !el('cfg-night-dim-enabled').checked;
  el('cfg-night-start-wrap').hidden = nightDisabled;
  el('cfg-night-end-wrap').hidden = nightDisabled;
  el('cfg-auto-sleep-wrap').hidden = nightDisabled;
  el('cfg-auto-wake-wrap').hidden = nightDisabled;
  el('cfg-night-mute-mic-wrap').hidden = nightDisabled;
  const isCustomAlarm = isCustomAlarmTrackUrl(el('cfg-alarm-sound').value);
  el('cfg-alarm-ring-sec-wrap').hidden = !isCustomAlarm;
  el('cfg-timer-alarm-wrap').hidden = !isCustomAlarm;
  if (btnCacheAlarm) btnCacheAlarm.disabled = !isCustomAlarm;
  el('cfg-ambient-volume-wrap').hidden = el('cfg-ambient-sound').value === 'off';
  const weatherDisabled = !el('cfg-weather-enabled').checked;
  el('cfg-weather-city-wrap').hidden = weatherDisabled;
  el('cfg-weather-lat-wrap').hidden = weatherDisabled;
  el('cfg-weather-lon-wrap').hidden = weatherDisabled;

  el('cfg-llm-custom-model-wrap').hidden = el(fieldIds.llmModelPreset).value !== 'custom';

  const ttsProvider = el(fieldIds.ttsProvider).value;
  const isBrowserTts = ttsProvider === 'browser';
  el('cfg-audio-key-wrap').hidden = isBrowserTts && el(fieldIds.sttProvider).value !== 'siliconflow';
  el('cfg-tts-voice-wrap').hidden = isBrowserTts;
  el('cfg-tts-custom-voice-wrap').hidden = isBrowserTts || el(fieldIds.ttsVoice).value !== 'custom';
  el('cfg-clone-wrap').hidden = isBrowserTts;
  el('cfg-tts-emotion-prompt-wrap').hidden = isBrowserTts;
  el('cfg-fast-filler-wrap').hidden = isBrowserTts;

  const sttProvider = el(fieldIds.sttProvider).value;
  const region = el(fieldIds.siliconflowRegion).value;
  const listenMode = el(fieldIds.listenMode).value;
  const showVadThreshold = sttProvider === 'siliconflow' && region === 'cn';
  el('cfg-vad-threshold-wrap').hidden = !showVadThreshold;
  // Silence commit slider applies to BOTH WebSpeech (auto-finalize) and Cloud VAD!
  el('cfg-vad-silence-wrap').hidden = false;
  el('cfg-hot-standby-wrap').hidden = listenMode !== 'wake_hot';
  el('cfg-wake-words-wrap').hidden = listenMode === 'free';
  el('stt-region-hint').hidden = !(sttProvider === 'siliconflow' && region !== 'cn');

  el('out-context-turns').textContent = String(el('cfg-context-turns').value);
  el('out-alarm-ring-sec').textContent = String(el('cfg-alarm-ring-sec').value);
  el('out-ambient-volume').textContent = String(Math.round((Number(el('cfg-ambient-volume').value) || 0.22) * 100));
  el('out-tts-speed').textContent = Number(el('cfg-tts-speed').value).toFixed(2);
  el('out-tts-pitch').textContent = Number(el('cfg-tts-pitch').value).toFixed(2);
  el('out-dino-speed').textContent = Number(el('cfg-dino-speed').value).toFixed(2);
  el('out-dino-pitch').textContent = Number(el('cfg-dino-pitch').value).toFixed(2);
  el('out-hot-standby').textContent = String(el('cfg-hot-standby-sec').value);
  el('out-vad-threshold').textContent = Number(el('cfg-vad-threshold').value).toFixed(3);
  el('out-vad-silence').textContent = Number(el('cfg-vad-silence').value).toFixed(1);
}

function populateSettingsForm(cfg) {
  el(fieldIds.name).value = cfg.name;
  el(fieldIds.personalityPreset).value = cfg.personalityPreset;
  el(fieldIds.modelPreset).value = cfg.modelPreset;
  el(fieldIds.customModelUrl).value = cfg.customModelUrl;
  el(fieldIds.theme).value = cfg.theme;
  el(fieldIds.layoutMode).value = cfg.layoutMode || 'auto';
  el(fieldIds.waifuOnlyMode).checked = Boolean(cfg.waifuOnlyMode);
  el(fieldIds.timeFormat).value = cfg.timeFormat;
  el(fieldIds.lowPower).checked = Boolean(cfg.lowPower);
  el(fieldIds.nightDimEnabled).checked = cfg.nightDimEnabled !== false;
  el(fieldIds.nightDimStart).value = String(cfg.nightDimStart);
  el(fieldIds.nightDimEnd).value = String(cfg.nightDimEnd);
  el(fieldIds.autoSleepEnabled).checked = cfg.autoSleepEnabled !== false;
  el(fieldIds.autoWakeEnabled).checked = cfg.autoWakeEnabled !== false;
  el(fieldIds.nightMuteMic).checked = cfg.nightMuteMic !== false;
  el(fieldIds.hourlyChimeEnabled).checked = cfg.hourlyChimeEnabled !== false;
  el(fieldIds.proactiveEnabled).checked = cfg.proactiveEnabled !== false;
  renderAlarmTrackSelectOptions(discoveredAlarmTracks, cfg.alarmSound);
  el(fieldIds.alarmRingSec).value = cfg.alarmRingSec ?? 10;
  el(fieldIds.timerUseAlarmSound).checked = Boolean(cfg.timerUseAlarmSound);
  el(fieldIds.alarmAudioRepo).value = cfg.alarmAudioRepo || '';
  el(fieldIds.ambientSound).value = cfg.ambientSound || 'off';
  el(fieldIds.ambientVolume).value = cfg.ambientVolume ?? 0.22;
  el(fieldIds.weatherEnabled).checked = cfg.weatherEnabled !== false;
  el(fieldIds.weatherCity).value = cfg.weatherCity;
  el(fieldIds.weatherLat).value = String(cfg.weatherLat);
  el(fieldIds.weatherLon).value = String(cfg.weatherLon);
  if (weatherLocateHint) weatherLocateHint.textContent = '';

  el(fieldIds.masterName).value = cfg.masterName;
  el(fieldIds.masterBirthday).value = cfg.masterBirthday;
  el(fieldIds.masterBio).value = cfg.masterBio;
  el(fieldIds.autoRemember).checked = cfg.autoRemember !== false;
  el(fieldIds.contextTurns).value = cfg.contextTurns;
  el(fieldIds.persistContext).checked = cfg.persistContext !== false;
  el(fieldIds.autoSummarize).checked = cfg.autoSummarize !== false;
  draftFixedMemories = [...(cfg.fixedMemories || [])];
  newMemoryInput.value = '';
  renderFixedMemoryList();

  el(fieldIds.llmProvider).value = cfg.llmProvider;
  el(fieldIds.siliconflowRegion).value = cfg.siliconflowRegion;
  populateLlmModelSelect(cfg.llmProvider, cfg.siliconflowRegion, cfg.llmModel);
  el(fieldIds.llmKey).value = cfg.llmKey;
  el(fieldIds.persona).value = cfg.persona;
  el(fieldIds.audioKey).value = cfg.audioKey || '';
  if (cloneStatusHint) cloneStatusHint.textContent = '';

  el(fieldIds.ttsProvider).value = cfg.ttsProvider;
  const voiceSelect = el(fieldIds.ttsVoice);
  const validVoice = Array.from(voiceSelect.options).some((opt) => opt.value === cfg.ttsVoice);
  if (validVoice) {
    voiceSelect.value = cfg.ttsVoice;
    el(fieldIds.ttsCustomVoice).value = cfg.ttsCustomVoice || '';
  } else if (cfg.ttsVoice) {
    voiceSelect.value = 'custom';
    el(fieldIds.ttsCustomVoice).value = cfg.ttsCustomVoice || cfg.ttsVoice;
  } else {
    voiceSelect.value = DEFAULT_CONFIG.ttsVoice;
    el(fieldIds.ttsCustomVoice).value = '';
  }
  el(fieldIds.ttsSpeed).value = cfg.ttsSpeed;
  el(fieldIds.ttsPitch).value = cfg.ttsPitch;
  el(fieldIds.ttsEmotionPromptEnabled).checked = cfg.ttsEmotionPromptEnabled !== false;
  el(fieldIds.fastFillerEnabled).checked = cfg.fastFillerEnabled !== false;
  el(fieldIds.dinoRelayEnabled).checked = cfg.dinoRelayEnabled !== false;
  el(fieldIds.dinoPopupEnabled).checked = cfg.dinoPopupEnabled !== false;
  populateDinoVoiceSelect(cfg.dinoVoiceUri || '');
  el(fieldIds.dinoSpeed).value = cfg.dinoSpeed ?? 1.15;
  el(fieldIds.dinoPitch).value = cfg.dinoPitch ?? 1.48;

  el(fieldIds.sttProvider).value = cfg.sttProvider;
  el(fieldIds.listenMode).value = cfg.listenMode || 'free';
  el(fieldIds.hotStandbySec).value = cfg.hotStandbySec || 25;
  el(fieldIds.wakeWords).value = cfg.wakeWords;
  el(fieldIds.vadThreshold).value = cfg.vadThreshold;
  el(fieldIds.vadSilenceSec).value = cfg.vadSilenceSec;

  syncContextStatusDisplay();
  syncTtsCacheDisplay();
  syncConditionalSettingsFields();
  refreshAlarmTrackList({ selectedUrl: cfg.alarmSound, repoSlug: cfg.alarmAudioRepo, forceRefresh: false });
}

function readSettingsForm() {
  // Commit any typed but un-clicked memory input smoothly
  const pendingMem = newMemoryInput.value.replace(/\s+/g, ' ').trim();
  const memories = pendingMem
    ? sanitizeFixedMemories([...draftFixedMemories, pendingMem])
    : sanitizeFixedMemories(draftFixedMemories);

  const llmProvider = el(fieldIds.llmProvider).value;
  const siliconflowRegion = el(fieldIds.siliconflowRegion).value;
  const modelPreset = el(fieldIds.llmModelPreset).value;
  const llmModel =
    modelPreset === 'custom'
      ? el(fieldIds.llmModel).value.trim() || getDefaultLlmModel(llmProvider, siliconflowRegion)
      : modelPreset;

  return {
    name: el(fieldIds.name).value.trim() || DEFAULT_CONFIG.name,
    personalityPreset: el(fieldIds.personalityPreset).value,
    modelPreset: el(fieldIds.modelPreset).value,
    customModelUrl: el(fieldIds.customModelUrl).value.trim(),
    theme: el(fieldIds.theme).value,
    layoutMode: el(fieldIds.layoutMode).value,
    waifuOnlyMode: el(fieldIds.waifuOnlyMode).checked,
    timeFormat: el(fieldIds.timeFormat).value,
    lowPower: el(fieldIds.lowPower).checked,
    nightDimEnabled: el(fieldIds.nightDimEnabled).checked,
    nightDimStart: Number(el(fieldIds.nightDimStart).value),
    nightDimEnd: Number(el(fieldIds.nightDimEnd).value),
    autoSleepEnabled: el(fieldIds.autoSleepEnabled).checked,
    autoWakeEnabled: el(fieldIds.autoWakeEnabled).checked,
    nightMuteMic: el(fieldIds.nightMuteMic).checked,
    hourlyChimeEnabled: el(fieldIds.hourlyChimeEnabled).checked,
    proactiveEnabled: el(fieldIds.proactiveEnabled).checked,
    alarmSound: el(fieldIds.alarmSound).value,
    alarmRingSec: Number(el(fieldIds.alarmRingSec).value) || 10,
    timerUseAlarmSound: el(fieldIds.timerUseAlarmSound).checked,
    alarmAudioRepo: el(fieldIds.alarmAudioRepo).value.trim(),
    ambientSound: el(fieldIds.ambientSound).value,
    ambientVolume: Number(el(fieldIds.ambientVolume).value) || 0.22,
    weatherEnabled: el(fieldIds.weatherEnabled).checked,
    weatherCity: el(fieldIds.weatherCity).value.trim() || DEFAULT_CONFIG.weatherCity,
    // Keep raw trimmed strings so empty fields fall back to default coordinates instead of Number('') === 0
    weatherLat: el(fieldIds.weatherLat).value.trim(),
    weatherLon: el(fieldIds.weatherLon).value.trim(),
    masterName: el(fieldIds.masterName).value.trim() || DEFAULT_CONFIG.masterName,
    masterBirthday: el(fieldIds.masterBirthday).value.trim(),
    masterBio: el(fieldIds.masterBio).value.trim(),
    fixedMemories: memories,
    autoRemember: el(fieldIds.autoRemember).checked,
    contextTurns: Number(el(fieldIds.contextTurns).value) || DEFAULT_CONFIG.contextTurns,
    persistContext: el(fieldIds.persistContext).checked,
    autoSummarize: el(fieldIds.autoSummarize).checked,
    llmProvider,
    siliconflowRegion,
    llmModel,
    llmKey: el(fieldIds.llmKey).value.trim(),
    persona: el(fieldIds.persona).value.trim() || DEFAULT_CONFIG.persona,
    audioKey: el(fieldIds.audioKey).value.trim(),
    ttsProvider: el(fieldIds.ttsProvider).value,
    ttsVoice: el(fieldIds.ttsVoice).value,
    ttsCustomVoice: el(fieldIds.ttsCustomVoice).value.trim(),
    ttsSpeed: Number(el(fieldIds.ttsSpeed).value) || 1.0,
    ttsPitch: Number(el(fieldIds.ttsPitch).value) || 1.22,
    ttsEmotionPromptEnabled: el(fieldIds.ttsEmotionPromptEnabled).checked,
    fastFillerEnabled: el(fieldIds.fastFillerEnabled).checked,
    dinoRelayEnabled: el(fieldIds.dinoRelayEnabled).checked,
    dinoPopupEnabled: el(fieldIds.dinoPopupEnabled).checked,
    dinoVoiceUri: el(fieldIds.dinoVoiceUri).value.trim(),
    dinoSpeed: Number(el(fieldIds.dinoSpeed).value) || 1.15,
    dinoPitch: Number(el(fieldIds.dinoPitch).value) || 1.48,
    sttProvider: el(fieldIds.sttProvider).value,
    listenMode: el(fieldIds.listenMode).value,
    hotStandbySec: Number(el(fieldIds.hotStandbySec).value) || 25,
    wakeWords: el(fieldIds.wakeWords).value.trim(),
    vadThreshold: Number(el(fieldIds.vadThreshold).value) || 0.035,
    vadSilenceSec: Number(el(fieldIds.vadSilenceSec).value) || 1.1,
  };
}

function openSettingsModal({ preserveDraft = false } = {}) {
  if (topBarHideTimer) {
    clearTimeout(topBarHideTimer);
    topBarHideTimer = null;
  }
  topBar.classList.remove('is-hidden');
  if (!preserveDraft) {
    populateSettingsForm(config);
  }
  if (typeof settingsDialog.showModal === 'function') {
    if (!settingsDialog.open) settingsDialog.showModal();
  } else {
    settingsDialog.setAttribute('open', '');
  }
}

function closeSettingsModal(reason = 'cancel') {
  if (typeof settingsDialog.close === 'function') {
    if (settingsDialog.open) settingsDialog.close(reason);
  } else {
    settingsDialog.removeAttribute('open');
  }
}

el('cfg-personality-preset').addEventListener('change', () => {
  const preset = getPersonalityPreset(el('cfg-personality-preset').value);
  el('cfg-persona').value = preset.persona;
});

el('cfg-llm-provider').addEventListener('change', () => {
  const provider = el(fieldIds.llmProvider).value;
  const region = el(fieldIds.siliconflowRegion).value;
  populateLlmModelSelect(provider, region, getDefaultLlmModel(provider, region));
  syncConditionalSettingsFields();
});

el('cfg-siliconflow-region').addEventListener('change', () => {
  const provider = el(fieldIds.llmProvider).value;
  const region = el(fieldIds.siliconflowRegion).value;
  if (provider === 'siliconflow') {
    const isCustom = el(fieldIds.llmModelPreset).value === 'custom';
    const targetModel = isCustom ? el(fieldIds.llmModel).value.trim() : getDefaultLlmModel(provider, region);
    populateLlmModelSelect(provider, region, targetModel);
  }
  syncConditionalSettingsFields();
});

for (const id of [
  'cfg-model-preset',
  'cfg-night-dim-enabled',
  'cfg-alarm-sound',
  'cfg-alarm-ring-sec',
  'cfg-ambient-sound',
  'cfg-ambient-volume',
  'cfg-weather-enabled',
  'cfg-context-turns',
  'cfg-llm-model-preset',
  'cfg-tts-provider',
  'cfg-tts-voice',
  'cfg-stt-provider',
  'cfg-listen-mode',
  'cfg-hot-standby-sec',
  'cfg-tts-speed',
  'cfg-tts-pitch',
  'cfg-dino-speed',
  'cfg-dino-pitch',
  'cfg-vad-threshold',
  'cfg-vad-silence',
]) {
  el(id).addEventListener('input', syncConditionalSettingsFields);
  el(id).addEventListener('change', syncConditionalSettingsFields);
}

btnLocateWeather.addEventListener('click', async () => {
  const query = el(fieldIds.weatherCity).value.trim();
  if (!query) {
    weatherLocateHint.textContent = '请先输入城市名称（例如 Kuantan 或 关丹）';
    return;
  }
  btnLocateWeather.disabled = true;
  weatherLocateHint.textContent = '正在查询城市坐标...';
  try {
    const loc = await geocodeCity(query);
    el(fieldIds.weatherCity).value = loc.city;
    el(fieldIds.weatherLat).value = loc.lat.toFixed(4);
    el(fieldIds.weatherLon).value = loc.lon.toFixed(4);
    weatherLocateHint.textContent = `已定位：${loc.city}${loc.country ? `（${loc.country}）` : ''} · ${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`;
  } catch (err) {
    weatherLocateHint.textContent = `定位失败：${err.message || err}`;
  } finally {
    btnLocateWeather.disabled = false;
  }
});

btnUploadClone.addEventListener('click', async () => {
  const draft = readSettingsForm();
  const file = cloneAudioFile.files?.[0];
  btnUploadClone.disabled = true;
  cloneStatusHint.textContent = '正在上传音频到硅基流动并生成音色 URI...';
  try {
    const result = await uploadSiliconFlowVoice({
      file,
      customName: cloneVoiceName.value,
      text: cloneAudioText.value,
      cfg: draft,
    });
    el(fieldIds.ttsVoice).value = 'custom';
    el(fieldIds.ttsCustomVoice).value = result.uri;
    syncConditionalSettingsFields();
    cloneStatusHint.textContent = `克隆成功！已填入 ${result.uri.slice(0, 38)}...（可立即点下方试听）`;
  } catch (err) {
    cloneStatusHint.textContent = `${err.message || err}`;
  } finally {
    btnUploadClone.disabled = false;
  }
});

btnAddMemory.addEventListener('click', addDraftMemory);

newMemoryInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.isComposing || event.keyCode === 229) return;
    addDraftMemory();
  }
});

btnClearContext.addEventListener('click', () => {
  brain.clearContext();
  syncContextStatusDisplay();
});

if (btnExportChatLog) {
  btnExportChatLog.addEventListener('click', () => {
    const res = chatLog.exportCsvFile();
    flashStatusMessage(`📥 已导出 ${res.count} 条对话日志（${res.filename}）`, 4200);
  });
}

if (btnClearChatLog) {
  btnClearChatLog.addEventListener('click', () => {
    chatLog.clear();
    syncChatLogDisplay();
  });
}

btnClearTtsCache.addEventListener('click', async () => {
  btnClearTtsCache.disabled = true;
  try {
    await audio.clearCache();
    await syncTtsCacheDisplay();
  } finally {
    btnClearTtsCache.disabled = false;
  }
});

btnCloseSettings.addEventListener('click', () => closeSettingsModal('cancel'));
btnCancelSettings.addEventListener('click', () => closeSettingsModal('cancel'));

// Reset only form fields; do not wipe localStorage until user confirms Save
btnResetSettings.addEventListener('click', () => {
  populateSettingsForm(DEFAULT_CONFIG);
});

btnRefreshDinoVoices.addEventListener('click', () => {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
  }
  populateDinoVoiceSelect(el(fieldIds.dinoVoiceUri).value);
});

audio.onVoicesChanged(() => {
  if (settingsDialog.open) {
    populateDinoVoiceSelect(el(fieldIds.dinoVoiceUri).value);
  }
});

el('cfg-alarm-sound').addEventListener('change', () => {
  syncConditionalSettingsFields();
  syncAlarmCacheMetaDisplay(el('cfg-alarm-sound').value);
});

let testingAlarm = false;
if (btnRefreshAlarmTracks) {
  btnRefreshAlarmTracks.addEventListener('click', async () => {
    const selected = el(fieldIds.alarmSound).value;
    const repo = el(fieldIds.alarmAudioRepo).value.trim();
    await refreshAlarmTrackList({ selectedUrl: selected, repoSlug: repo, forceRefresh: true });
  });
}

if (btnCacheAlarm) {
  btnCacheAlarm.addEventListener('click', async () => {
    const selected = normalizeTrackUrl(el(fieldIds.alarmSound).value);
    if (!isCustomAlarmTrackUrl(selected)) return;
    btnCacheAlarm.disabled = true;
    const origText = btnCacheAlarm.textContent;
    btnCacheAlarm.textContent = '⏳ 正在缓存...';
    try {
      const matched = discoveredAlarmTracks.find((t) => t.url === selected);
      const res = await alarmAudioStore.ensureCached(matched || selected, {
        force: true,
        protectedUrls: [selected],
      });
      if (res.ok) {
        if (alarmTrackHint) {
          alarmTrackHint.textContent = `✅ 已离线缓存「${res.name || extractTrackNameFromUrl(selected)}」（${formatTrackBytes(res.size)}）`;
        }
        await refreshAlarmTrackList({
          selectedUrl: selected,
          repoSlug: el(fieldIds.alarmAudioRepo).value.trim(),
          forceRefresh: false,
        });
      } else if (alarmTrackHint) {
        alarmTrackHint.textContent = `⚠️ 缓存失败：${res.reason || '请确认文件已推送到仓库 audio/ 目录'}`;
      }
    } finally {
      btnCacheAlarm.textContent = origText;
      btnCacheAlarm.disabled = !isCustomAlarmTrackUrl(el(fieldIds.alarmSound).value);
    }
  });
}

if (btnClearAlarmCache) {
  btnClearAlarmCache.addEventListener('click', async () => {
    btnClearAlarmCache.disabled = true;
    try {
      await alarmAudioStore.clearCache();
      await refreshAlarmTrackList({
        selectedUrl: el(fieldIds.alarmSound).value,
        repoSlug: el(fieldIds.alarmAudioRepo).value.trim(),
        forceRefresh: false,
      });
    } finally {
      btnClearAlarmCache.disabled = false;
    }
  });
}

if (btnTestAlarm) {
  btnTestAlarm.addEventListener('click', async () => {
    if (testingAlarm) {
      audio.stop((v) => stage.setMouthOpen(v));
      return;
    }
    const draft = readSettingsForm();
    await audio.unlock();
    const wasActiveAndUnpaused = listener.isActive() && !listener.isPaused();
    if (wasActiveAndUnpaused) {
      listener.setPaused(true);
    }
    testingAlarm = true;
    btnTestAlarm.textContent = '⏹️ 停止';
    try {
      const res = await audio.playAlarmRingtone(draft, { ignoreMute: true });
      if (res?.source === 'synth-fallback') {
        showModeAlert(`未能播放 ${extractTrackNameFromUrl(draft.alarmSound)}，已自动使用内置合成铃声兜底`, 5500);
      } else if (isCustomAlarmTrackUrl(draft.alarmSound)) {
        const matched = discoveredAlarmTracks.find((t) => t.url === draft.alarmSound);
        await alarmAudioStore.ensureCached(matched || draft.alarmSound, { protectedUrls: [draft.alarmSound] });
        if (settingsDialog.open) {
          await syncAlarmCacheMetaDisplay(draft.alarmSound);
        }
      }
    } finally {
      testingAlarm = false;
      btnTestAlarm.textContent = '🔔 试听';
      if (wasActiveAndUnpaused && !busy && !audio.isSpeaking()) {
        listener.setPaused(false);
      }
    }
  });
}

btnTestDino.addEventListener('click', async () => {
  const draft = readSettingsForm();
  await audio.unlock();
  const wasActiveAndUnpaused = listener.isActive() && !listener.isPaused();
  if (wasActiveAndUnpaused) {
    listener.setPaused(true);
  }
  btnTestDino.disabled = true;
  btnTestDino.textContent = '🦖 正在试听...';
  try {
    const sample = `嗷呜！报告${draft.masterName || '主人'}，我是你的极速小恐龙助手，这个声音和语速你喜欢吗？`;
    await audio.speakDinoLocal(sample, { cfg: draft, ignoreMute: true });
  } finally {
    btnTestDino.disabled = false;
    btnTestDino.textContent = '🦖 试听小恐龙语音';
    if (wasActiveAndUnpaused && !busy) {
      listener.setPaused(false);
    }
  }
});

btnPreviewDino.addEventListener('click', async () => {
  const draft = readSettingsForm();
  await audio.unlock();
  const wasActiveAndUnpaused = listener.isActive() && !listener.isPaused();
  if (wasActiveAndUnpaused) {
    listener.setPaused(true);
  }
  const hadWakeOverlay = !wakeOverlay.hidden;
  if (hadWakeOverlay) wakeOverlay.hidden = true;
  closeSettingsModal('preview');
  await new Promise((r) => setTimeout(r, 150));

  try {
    const sample = `嗷呜！报告${draft.masterName || '主人'}，小恐龙大立绘闪亮登场啦！`;
    await speakDinoWithStage(sample, {
      cfg: draft,
      badge: '🦖 小恐龙登场预览',
      ignoreMute: true,
      forcePopup: true,
      minVisibleMs: 1900,
    });
    // Wait for fade-out transition to complete cleanly before returning to Settings
    await new Promise((r) => setTimeout(r, 760));
  } finally {
    if (hadWakeOverlay) wakeOverlay.hidden = false;
    openSettingsModal({ preserveDraft: true });
    if (wasActiveAndUnpaused && !busy) {
      listener.setPaused(false);
    }
  }
});

btnTestTts.addEventListener('click', async () => {
  const draft = readSettingsForm();
  await audio.unlock();
  const wasActiveAndUnpaused = listener.isActive() && !listener.isPaused();
  if (wasActiveAndUnpaused) {
    listener.setPaused(true);
  }
  btnTestTts.disabled = true;
  btnTestTts.textContent = '🔊 正在试听...';
  try {
    const sampleText =
      draft.personalityPreset === 'yandere'
        ? `${draft.masterName}，我的眼睛从头到尾都只看着你一个人哦，这个声音…你喜欢吗？`
        : draft.personalityPreset === 'tsundere'
          ? `哼，${draft.masterName}听好了，我才不是特意为你调的声音呢，不过…听起来还行吧？`
          : draft.personalityPreset === 'gentle'
            ? `${draft.masterName}你好呀，我是${draft.name}，我会一直轻声陪在你身边的。`
            : `${draft.masterName}你好呀！我是${draft.name}，今天也超级开心能陪着你，这个声音听起来可爱吗？`;
    const sampleEmotion = draft.personalityPreset === 'yandere' ? 'jealous' : 'happy';
    await audio.speak(sampleText, draft, {
      emotion: sampleEmotion,
      onMouth: (v) => stage.setMouthOpen(v),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
      ignoreMute: true,
      bypassCooldown: true,
    });
  } finally {
    stage.setMouthOpen(0);
    btnTestTts.disabled = false;
    btnTestTts.textContent = '🔊 试听当前情绪语音';
    if (wasActiveAndUnpaused && !busy) {
      listener.setPaused(false);
    }
  }
});

settingsDialog.addEventListener('close', async () => {
  if (testingAlarm || audio.isAlarmPlaying()) {
    audio.stop((v) => stage.setMouthOpen(v));
  }
  const action = settingsDialog.returnValue;
  settingsDialog.returnValue = '';
  scheduleTopBarHide();
  if (action !== 'save') return;

  const prevModel = config.modelPreset;
  const prevCustomUrl = config.customModelUrl;
  const prevLowPower = config.lowPower;
  const prevSttMode = resolveSttMode(config);
  const prevCity = config.weatherCity;
  const prevLat = config.weatherLat;
  const prevLon = config.weatherLon;
  const wasListening = listener.isActive();

  config = saveConfig(readSettingsForm());

  // If user renamed weather city without clicking "定位城市", auto-geocode so label & forecast stay in sync
  const cityRenamedWithoutCoordChange =
    config.weatherEnabled &&
    config.weatherCity !== prevCity &&
    Math.abs(config.weatherLat - prevLat) < 0.0001 &&
    Math.abs(config.weatherLon - prevLon) < 0.0001;

  audio.resetCloudCooldown();
  brain.resetCloudCooldown();
  applyAppearance(config);
  if (config.ambientSound !== 'off' && wakeOverlay.hidden) {
    ambient.unlock();
  }
  weather.updateConfig(config);
  listener.updateConfig(config);
  brain.setSummary(el('cfg-context-summary').value, config);
  brain.syncPersistence(config);

  if (isCustomAlarmTrackUrl(config.alarmSound)) {
    const matched = discoveredAlarmTracks.find((t) => t.url === config.alarmSound);
    alarmAudioStore
      .ensureCached(matched || config.alarmSound, { protectedUrls: [config.alarmSound] })
      .then((res) => {
        if (res?.ok && !res.fromCache) {
          flashStatusMessage(`💾 已离线缓存铃声「${res.name || extractTrackNameFromUrl(config.alarmSound)}」`, 4200);
        }
      })
      .catch(() => {});
  }

  if (cityRenamedWithoutCoordChange) {
    geocodeCity(config.weatherCity)
      .then((loc) => {
        config = saveConfig({
          ...config,
          weatherCity: loc.city || config.weatherCity,
          weatherLat: Number(loc.lat.toFixed(4)),
          weatherLon: Number(loc.lon.toFixed(4)),
        });
        weather.updateConfig(config);
      })
      .catch(() => {
        showModeAlert(`未能自动定位「${config.weatherCity}」，请在设置中点击定位城市`, 5500);
      });
  }

  const thPct = Math.min(92, Math.max(8, Math.round(((Number(config.vadThreshold) || 0.035) / 0.14) * 100)));
  lastThresholdPct = thPct;
  micThresholdMark.style.left = `${thPct}%`;

  const needsReloadModel =
    prevModel !== config.modelPreset ||
    prevCustomUrl !== config.customModelUrl ||
    prevLowPower !== config.lowPower;

  if (needsReloadModel) {
    await stage.loadModel({
      modelPreset: config.modelPreset,
      customModelUrl: config.customModelUrl,
      lowPower: config.lowPower,
    });
  }

  if (wasListening && prevSttMode !== resolveSttMode(config)) {
    await enableHandsFree();
  }
});

// Fallback light-dismiss for older Chrome (<134) & Safari without native closedby="any"
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  settingsDialog.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutside(e, settingsDialog);
  });
  settingsDialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutside(e, settingsDialog)) {
      closeSettingsModal('cancel');
    }
  });
}

function populateHourSelect(selectEl) {
  if (!selectEl || selectEl.options.length > 0) return;
  for (let h = 0; h < 24; h++) {
    const opt = document.createElement('option');
    opt.value = String(h);
    const h12 = h % 12 || 12;
    const ampm = h >= 12 ? 'pm' : 'am';
    opt.textContent = `${String(h).padStart(2, '0')}:00（${h12}:00 ${ampm}）`;
    selectEl.appendChild(opt);
  }
}

function registerOfflineServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    if (pwaOfflineStatus) {
      pwaOfflineStatus.textContent = '⚠️ 当前浏览器不支持离线 Service Worker（运行中断网仍可使用时钟与已缓存闹钟）';
    }
    return;
  }
  const proto = window.location?.protocol || '';
  if (proto !== 'https:' && proto !== 'http:') {
    if (pwaOfflineStatus) {
      pwaOfflineStatus.textContent = '💡 请通过 HTTPS（如 GitHub Pages）或 localhost 打开以启用离线 PWA 缓存';
    }
    return;
  }

  navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then(async (reg) => {
      if (pwaOfflineStatus) {
        pwaOfflineStatus.textContent = reg.active
          ? '✅ 离线 PWA 已就绪（断网重启也能打开白发天使、时钟与已缓存闹钟）'
          : '⏳ 正在后台缓存离线 PWA 资源（完成后断网也可直接打开）...';
      }
      await navigator.serviceWorker.ready;
      if (pwaOfflineStatus) {
        pwaOfflineStatus.textContent = '✅ 离线 PWA 已就绪（断网重启也能打开白发天使、时钟与已缓存闹钟）';
      }
    })
    .catch((err) => {
      console.warn('[PWA] Service Worker registration failed:', err);
      if (pwaOfflineStatus) {
        pwaOfflineStatus.textContent = '⚠️ 离线 PWA 注册未生效（请确认通过 HTTPS / localhost 访问）';
      }
    });
}

// ==========================================================================
// Boot Application
// ==========================================================================
function boot() {
  const bootNow = new Date();
  lastChimedHourKey = makeHourKey(bootNow);
  if (bootNow.getMinutes() === 0) {
    if (bootNow.getHours() === config.nightDimStart) {
      lastAutoSleepDateKey = makeDateKey(bootNow);
    }
    if (bootNow.getHours() === config.nightDimEnd) {
      lastAutoWakeDateKey = makeDateKey(bootNow);
    }
  }
  populateHourSelect(el(fieldIds.nightDimStart));
  populateHourSelect(el(fieldIds.nightDimEnd));
  applyAppearance(config);
  syncHandsFreeButton();
  syncMetaRowVisibility();
  clock.start();
  timer.restore();
  alarm.restore(config.timeFormat);
  weather.start(config);
  if (weatherRowEl && typeof MutationObserver === 'function') {
    new MutationObserver(syncClockBottomRowVisibility).observe(weatherRowEl, {
      attributes: true,
      attributeFilter: ['hidden'],
    });
  }
  window.addEventListener('resize', () => syncLayoutMode(config));
  syncClockBottomRowVisibility();
  stage.loadModel({
    modelPreset: config.modelPreset,
    customModelUrl: config.customModelUrl,
    lowPower: config.lowPower,
  });

  // Ensure initial mic threshold marker matches saved config
  const thPct = Math.min(92, Math.max(8, Math.round(((Number(config.vadThreshold) || 0.035) / 0.14) * 100)));
  lastThresholdPct = thPct;
  micThresholdMark.style.left = `${thPct}%`;

  // Quietly pre-cache selected custom alarm MP3 offline for reliable overnight wake-up
  warmActiveAlarmCacheInBackground(config);
  // Register offline PWA Service Worker so tablet cold-starts even without Wi-Fi
  registerOfflineServiceWorker();
}

boot();
