import {
  DEFAULT_CONFIG,
  LLM_ENDPOINTS,
  MAX_FIXED_MEMORIES,
  loadConfig,
  resolveSttMode,
  sanitizeFixedMemories,
  saveConfig,
} from './config.js?v=20261210f';
import {
  createClockController,
  formatChineseClockPhrase,
  isBirthdayToday,
  isWithinNightWindow,
} from './clock.js?v=20261210f';
import { createLive2DStage } from './live2d.js?v=20261210f';
import { createAudioEngine } from './audio.js?v=20261210f';
import { createHandsFreeListener } from './listener.js?v=20261210f';
import { createBrainController } from './brain.js?v=20261210f';
import { createWeatherController, geocodeCity } from './weather.js?v=20261210f';

const BODY_TAP_LINES = {
  head_pat: {
    normal: [
      { emotion: 'happy', text: '嘿嘿，被{master}摸头好舒服呀，感觉充满电了呢！' },
      { emotion: 'shy', text: '嗯嗯~ {master}的手暖暖的，再多摸一会儿也可以哦。' },
      { emotion: 'happy', text: '哇，是摸头杀！{name}今天也是最乖的桌面小助手哦！' },
    ],
    combo: [
      { emotion: 'shy', text: '呜哇，{master}一直摸头的话，头发都要被揉成小鸟窝啦，嘿嘿~' },
      { emotion: 'sleepy', text: '唔……被{master}摸得太舒服，都快要眯着眼睛打瞌睡啦~' },
    ],
  },
  cheek: {
    normal: [
      { emotion: 'shy', text: '呀！{master}干嘛突然戳我的脸蛋呀，软软的很好捏吗？' },
      { emotion: 'surprised', text: '呜哇，偷袭脸颊犯规啦！脸都要被{master}戳红了呢！' },
      { emotion: 'shy', text: '嘿嘿，{master}是不是觉得我脸颊鼓鼓的很可爱呀？' },
    ],
    combo: [
      { emotion: 'shy', text: '喂——{master}别一直戳啦，再戳脸蛋真的要变包子啦！' },
      { emotion: 'happy', text: '好啦好啦，看在是{master}的份上，今天特许你多捏两下哦！' },
    ],
  },
  hair_side: {
    normal: [
      { emotion: 'shy', text: '呀，耳朵旁边好痒呀！{master}不要偷偷碰我头发啦~' },
      { emotion: 'happy', text: '嘿嘿，是在帮{name}整理刘海吗？{master}真温柔呀！' },
      { emotion: 'surprised', text: '唔嗯！轻轻撩头发会让我心跳加速的啦！' },
    ],
    combo: [
      { emotion: 'shy', text: '呜哇，耳朵真的超级怕痒的，{master}你肯定是故意的吧！' },
    ],
  },
  shoulder: {
    normal: [
      { emotion: 'happy', text: '我在呢我在呢！{master}拍我肩膀是有什么事想聊天吗？' },
      { emotion: 'surprised', text: '嗯？{master}叫我吗？直接开口说话我就能听到哦！' },
      { emotion: 'happy', text: '收到召唤！{name}随时在桌面上陪着{master}呢！' },
    ],
    combo: [
      { emotion: 'happy', text: '哈哈，不用一直拍啦{master}，我一直都有乖乖看着你哦！' },
    ],
  },
  wing: {
    normal: [
      { emotion: 'shy', text: '呀！小翅膀毛茸茸的很敏感的，{master}轻轻摸就好啦~' },
      { emotion: 'happy', text: '嘿嘿，天使翅膀是不是软乎乎的？只有{master}才可以碰哦！' },
      { emotion: 'surprised', text: '呜哇，挠翅膀的话羽毛都要炸开啦！' },
    ],
    combo: [
      { emotion: 'shy', text: '唔~ 一直顺着翅膀毛摸的话，我真的会舒服到飞起来哦{master}！' },
    ],
  },
  chest: {
    normal: [
      { emotion: 'shy', text: '呀！{master}不可以乱戳领结啦，会害羞的！' },
      { emotion: 'surprised', text: '呜哇！突然点哪里呢，{name}都要脸红冒烟啦！' },
      { emotion: 'shy', text: '喂——这个领结我系了好久的，{master}不许把它弄歪哦！' },
    ],
    combo: [
      { emotion: 'shy', text: '哼！{master}再这样欺负人的话，我可要假装生气三秒钟啦！' },
      { emotion: 'surprised', text: '呜呜，{master}是大坏蛋，明明知道人家会害羞还一直戳！' },
    ],
  },
  hand: {
    normal: [
      { emotion: 'happy', text: '嘿嘿，牵到{master}的手啦！要一直陪着我哦~' },
      { emotion: 'shy', text: '拉着我的袖子，{master}是在跟我撒娇吗？真可爱呀！' },
      { emotion: 'happy', text: '和{master}拉钩钩，今天也要开心度过每一分钟哦！' },
    ],
    combo: [
      { emotion: 'shy', text: '唔~ 一直牵着手不放开的话，我会变得更黏人的哦{master}！' },
    ],
  },
  waist: {
    normal: [
      { emotion: 'surprised', text: '哈哈哈哈好痒呀！{master}快停手，腰这里最怕痒啦！' },
      { emotion: 'shy', text: '呀！不要突然戳肚子啦，刚吃饱会笑岔气的！' },
      { emotion: 'surprised', text: '呜哇，{master}怎么发现我的痒痒肉了，救命呀哈哈！' },
    ],
    combo: [
      { emotion: 'happy', text: '哈哈哈哈投降投降啦！{master}饶命呀，肚子都要笑酸啦！' },
    ],
  },
  skirt: {
    normal: [
      { emotion: 'surprised', text: '诶？！{master}不许偷偷扯我的裙角啦！' },
      { emotion: 'shy', text: '呜哇，抓裙子干嘛呀，真是拿调皮的{master}没办法呢！' },
    ],
    combo: [
      { emotion: 'shy', text: '喂——再扯裙摆的话，我就要把你的小秘密记在小本本里啦！' },
    ],
  },
};

const TOP_BAR_IDLE_MS = 10000;

let config = loadConfig();
let busy = false;
let wakeLockSentinel = null;
let lastTapSpeakAt = 0;
let lastThresholdPct = -1;
let modeAlertTimer = null;
let wakeLockAlertTimer = null;
let statusFlashTimer = null;
let topBarHideTimer = null;
let draftFixedMemories = [];

// Core DOM nodes
const topBar = document.getElementById('top-bar');
const avatarPane = document.getElementById('avatar-pane');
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
const btnTestTts = document.getElementById('btn-test-tts');
const btnLocateWeather = document.getElementById('btn-locate-weather');
const weatherLocateHint = document.getElementById('weather-locate-hint');
const fixedMemoryListEl = document.getElementById('fixed-memory-list');
const newMemoryInput = document.getElementById('new-memory-input');
const btnAddMemory = document.getElementById('btn-add-memory');
const contextMemoryMeta = document.getElementById('context-memory-meta');
const btnClearContext = document.getElementById('btn-clear-context');

// Controllers
const clock = createClockController(config.timeFormat, {
  onMinuteChange: (now) => syncNightMode(now),
});
const weather = createWeatherController();
const audio = createAudioEngine();
const brain = createBrainController(config);

function formatLine(template) {
  return String(template || '')
    .replaceAll('{master}', config.masterName || '主人')
    .replaceAll('{name}', config.name || '爱莉');
}

function pickTapReaction(part, combo) {
  const bank = BODY_TAP_LINES[part] || BODY_TAP_LINES.shoulder;
  const pool = combo >= 3 && bank.combo && bank.combo.length > 0 ? bank.combo : bank.normal;
  const item = pool[Math.floor(Math.random() * pool.length)];
  return {
    emotion: item.emotion,
    text: formatLine(item.text),
  };
}

const stage = createLive2DStage({
  onTap: ({ part, label, combo, angelOverride }) => {
    const now = Date.now();
    if (busy || now - lastTapSpeakAt < 2000) return;
    lastTapSpeakAt = now;
    const reaction = pickTapReaction(part, combo);
    speakDirect(reaction.text, reaction.emotion, label, angelOverride);
  },
});

const listener = createHandsFreeListener({
  onTranscript: async (text) => {
    await handleUserUtterance(text);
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
  if (!wakeOverlay.hidden || settingsDialog.open) {
    topBar.classList.remove('is-hidden');
    return;
  }
  topBarHideTimer = setTimeout(() => {
    topBarHideTimer = null;
    if (wakeOverlay.hidden && !settingsDialog.open) {
      topBar.classList.add('is-hidden');
    }
  }, TOP_BAR_IDLE_MS);
}

function revealTopBar() {
  topBar.classList.remove('is-hidden');
  scheduleTopBarHide();
}

function syncNightMode(now = new Date()) {
  const isNight =
    Boolean(config.nightDimEnabled) &&
    isWithinNightWindow(now.getHours(), config.nightDimStart, config.nightDimEnd);
  document.documentElement.dataset.nightMode = String(isNight);
  stage.setDefaultIdleEmotion(isNight ? 'sleepy' : 'normal');
}

function setVisualState(state, text) {
  stateDot.className = `state-dot state-${state}`;
  stateText.textContent = text;

  if (state === 'listening' || state === 'capturing') {
    stage.setStageAura('listening');
    micIndicator.textContent = state === 'capturing' ? '收音中...' : '监听中';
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
        setVisualState('listening', '免手动监听中 · 随时对我说话');
      } else {
        setVisualState('sleep', '待机中 · 点击「开麦」启动免手动监听');
      }
    }
  }, durationMs);
}

function syncHandsFreeButton() {
  const on = listener.isActive();
  btnHandsfree.setAttribute('aria-pressed', String(on));
  btnHandsfree.querySelector('.btn-label').textContent = on ? '监听中' : '开麦';
  voiceStrip.hidden = !on;
}

function applyAppearance(cfg) {
  document.documentElement.dataset.theme = cfg.theme || 'midnight';
  document.documentElement.dataset.lowPower = String(Boolean(cfg.lowPower));
  perfBadge.textContent = cfg.lowPower ? '2GB 省电' : '标准画质';
  clock.setFormat(cfg.timeFormat);
  syncNightMode(new Date());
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

async function speakDirect(text, emotion = 'happy', badgeOverride = '', angelOverride = null) {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  stage.setEmotion(emotion, 6000, badgeOverride, angelOverride);
  if (!badgeOverride) {
    stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
  }
  setVisualState('speaking', `${config.name || '爱莉'} 正在说话...`);

  try {
    await audio.speak(text, config, {
      emotion,
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });
  } finally {
    busy = false;
    stage.setMouthOpen(0);
    if (listener.isActive()) {
      listener.setPaused(false);
      setVisualState('listening', '免手动监听中 · 随时对我说话');
    } else {
      setVisualState('sleep', '待机中 · 点击「开麦」启动免手动监听');
    }
  }
}

async function handleUserUtterance(userText) {
  const clean = String(userText || '').trim();
  if (!clean || busy) return;

  busy = true;
  listener.setPaused(true);
  stage.setEmotion('thinking', 0);
  setVisualState('thinking', `${config.name || '爱莉'} 正在思考...`);

  let rememberedNotice = '';

  try {
    const { emotion, text, newMemories } = await brain.ask(clean, config, {
      weatherSummary: weather.getPromptSummary(),
      weatherSnapshot: weather.getSnapshot(),
    });

    if (config.autoRemember && Array.isArray(newMemories) && newMemories.length > 0) {
      const merged = sanitizeFixedMemories([...config.fixedMemories, ...newMemories]);
      if (merged.length > config.fixedMemories.length) {
        config = saveConfig({ ...config, fixedMemories: merged });
        rememberedNotice = `已记入固定记忆：${newMemories[0]}`;
      }
    }

    stage.setEmotion(emotion, 8000);
    if (emotion === 'happy' || emotion === 'surprised' || emotion === 'shy') {
      stage.triggerMotion(['TapBody', 'Tap', 'Flick']);
    }

    setVisualState('speaking', `${config.name || '爱莉'} 正在回应...`);
    await audio.speak(text, config, {
      emotion,
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => showModeAlert(notice, 6000),
    });
  } catch (err) {
    console.error('[App] Reply error:', err);
    stage.setEmotion('sad', 5000);
    const errMsg = `对话异常：${err.message || err}`;
    showModeAlert(errMsg, 6500);
    flashStatusMessage(errMsg, 5000);
  } finally {
    busy = false;
    stage.setMouthOpen(0);
    if (listener.isActive()) {
      listener.setPaused(false);
      setVisualState('listening', '免手动监听中 · 随时对我说话');
    } else {
      setVisualState('sleep', '待机中 · 点击「开麦」启动免手动监听');
    }
    if (rememberedNotice) {
      flashStatusMessage(`🧠 ${rememberedNotice}`, 4500);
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
  const master = config.masterName || '主人';
  const name = config.name || '爱莉';
  const bday = isBirthdayToday(config.masterBirthday) ? `今天还是你的生日呢，生日快乐呀！` : '';
  if (micReady) {
    return `${master}好呀！${bday}我是${name}，已经帮你开启免手动监听啦，随时对我说话吧！`;
  }
  return `${master}好呀！${bday}我是${name}，麦克风暂时没连上，不过点点我也能陪你玩哦！`;
}

// ==========================================================================
// Wake Overlay, Top Bar Auto-Hide & Top Bar Events
// ==========================================================================
document.addEventListener('pointerdown', (event) => {
  if (!wakeOverlay.hidden || settingsDialog.open) return;
  const target = event.target;
  // Tapping blank space / clock pane / top bar reveals the top bar & resets 10s hide timer;
  // tapping the character itself keeps the clean desk stage undisturbed.
  if (avatarPane && avatarPane.contains(target)) {
    return;
  }
  revealTopBar();
});

btnStartHandsfree.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  scheduleTopBarHide();
  // Request microphone permission immediately while user gesture is still active
  const micReady = await enableHandsFree();
  if (micReady) {
    listener.setPaused(true);
  }
  await speakDirect(buildWakeGreeting(micReady), 'happy');
});

btnStartSilent.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  scheduleTopBarHide();
  await audio.unlock();
  await requestScreenWakeLock();
  setVisualState('sleep', '时钟待机中 · 随时可点右上角开麦');
});

btnWakeSettings.addEventListener('click', () => {
  openSettingsModal();
});

btnHandsfree.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  if (listener.isActive()) {
    disableHandsFree();
  } else {
    await enableHandsFree();
  }
});

btnMute.addEventListener('click', () => {
  const nextMuted = !audio.isMuted();
  audio.setMuted(nextMuted, (v) => stage.setMouthOpen(v));
  btnMute.setAttribute('aria-pressed', String(nextMuted));
  btnMute.querySelector('.btn-icon').textContent = nextMuted ? '🔇' : '🔊';
  btnMute.querySelector('.btn-label').textContent = nextMuted ? '已静音' : '语音';
});

btnGreet.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  await audio.unlock();
  const master = config.masterName || '主人';
  const timePhrase = formatChineseClockPhrase(new Date(), config.timeFormat);
  const w = weather.getSnapshot();
  const weatherTip =
    w && (w.isRain || (Number.isFinite(w.next3hRainProb) && w.next3hRainProb >= 50))
      ? `外面${w.city}${w.text}，出门记得带伞哦！`
      : '';
  const text = isBirthdayToday(config.masterBirthday)
    ? `现在是${timePhrase}啦，祝${master}生日快乐！今天也要超级开心哦！`
    : `现在是${timePhrase}啦，${weatherTip}${master}今天过得开心吗？有事随时叫我哦！`;
  await speakDirect(text, 'happy');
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
  modelPreset: 'cfg-model-preset',
  customModelUrl: 'cfg-custom-model-url',
  theme: 'cfg-theme',
  timeFormat: 'cfg-time-format',
  lowPower: 'cfg-low-power',
  nightDimEnabled: 'cfg-night-dim-enabled',
  nightDimStart: 'cfg-night-dim-start',
  nightDimEnd: 'cfg-night-dim-end',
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
  proxyUrl: 'cfg-proxy-url',
  proxyToken: 'cfg-proxy-token',
  llmProvider: 'cfg-llm-provider',
  llmModel: 'cfg-llm-model',
  llmCustomUrl: 'cfg-llm-url',
  llmKey: 'cfg-llm-key',
  persona: 'cfg-persona',
  ttsProvider: 'cfg-tts-provider',
  ttsVoice: 'cfg-tts-voice',
  ttsCustomVoice: 'cfg-tts-custom-voice',
  ttsCustomUrl: 'cfg-tts-url',
  audioKey: 'cfg-audio-key',
  azureKey: 'cfg-azure-key',
  azureRegion: 'cfg-azure-region',
  azureVoice: 'cfg-azure-voice',
  ttsSpeed: 'cfg-tts-speed',
  ttsPitch: 'cfg-tts-pitch',
  sttProvider: 'cfg-stt-provider',
  wakeWords: 'cfg-wake-words',
  vadThreshold: 'cfg-vad-threshold',
  vadSilenceSec: 'cfg-vad-silence',
  groqKey: 'cfg-groq-key',
};

const el = (id) => document.getElementById(id);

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

function syncContextStatusDisplay() {
  const snap = brain.getMemorySnapshot();
  contextMemoryMeta.textContent = `已记住 ${snap.turnCount} 轮对话`;
  el('cfg-context-summary').value = snap.summary;
}

function syncConditionalSettingsFields() {
  el('cfg-custom-model-wrap').hidden = el('cfg-model-preset').value !== 'custom';
  const nightDisabled = !el('cfg-night-dim-enabled').checked;
  el('cfg-night-start-wrap').hidden = nightDisabled;
  el('cfg-night-end-wrap').hidden = nightDisabled;
  const weatherDisabled = !el('cfg-weather-enabled').checked;
  el('cfg-weather-city-wrap').hidden = weatherDisabled;
  el('cfg-weather-lat-wrap').hidden = weatherDisabled;
  el('cfg-weather-lon-wrap').hidden = weatherDisabled;
  el('cfg-llm-url-wrap').hidden = el('cfg-llm-provider').value !== 'custom';
  const ttsProvider = el('cfg-tts-provider').value;
  const isAzure = ttsProvider === 'azure';
  const isBrowserTts = ttsProvider === 'browser';
  el('cfg-tts-voice-wrap').hidden = isAzure || isBrowserTts;
  el('cfg-tts-custom-voice-wrap').hidden = isAzure || isBrowserTts || el('cfg-tts-voice').value !== 'custom';
  el('cfg-tts-url-wrap').hidden = ttsProvider !== 'openai';
  el('cfg-audio-key-wrap').hidden = isAzure || isBrowserTts;
  el('cfg-azure-voice-wrap').hidden = !isAzure;
  el('cfg-azure-region-wrap').hidden = !isAzure;
  el('cfg-azure-key-wrap').hidden = !isAzure;
  el('cfg-groq-key-wrap').hidden = el('cfg-stt-provider').value !== 'groq';

  el('out-context-turns').textContent = String(el('cfg-context-turns').value);
  el('out-tts-speed').textContent = Number(el('cfg-tts-speed').value).toFixed(2);
  el('out-tts-pitch').textContent = Number(el('cfg-tts-pitch').value).toFixed(2);
  el('out-vad-threshold').textContent = Number(el('cfg-vad-threshold').value).toFixed(3);
  el('out-vad-silence').textContent = Number(el('cfg-vad-silence').value).toFixed(1);
}

function populateSettingsForm(cfg) {
  el(fieldIds.name).value = cfg.name;
  el(fieldIds.modelPreset).value = cfg.modelPreset;
  el(fieldIds.customModelUrl).value = cfg.customModelUrl;
  el(fieldIds.theme).value = cfg.theme;
  el(fieldIds.timeFormat).value = cfg.timeFormat;
  el(fieldIds.lowPower).checked = Boolean(cfg.lowPower);
  el(fieldIds.nightDimEnabled).checked = cfg.nightDimEnabled !== false;
  el(fieldIds.nightDimStart).value = String(cfg.nightDimStart);
  el(fieldIds.nightDimEnd).value = String(cfg.nightDimEnd);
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

  el(fieldIds.proxyUrl).value = cfg.proxyUrl;
  el(fieldIds.proxyToken).value = cfg.proxyToken;
  el(fieldIds.llmProvider).value = cfg.llmProvider;
  el(fieldIds.llmModel).value = cfg.llmModel;
  el(fieldIds.llmCustomUrl).value = cfg.llmCustomUrl;
  el(fieldIds.llmKey).value = cfg.llmKey;
  el(fieldIds.persona).value = cfg.persona;
  el(fieldIds.ttsProvider).value = cfg.ttsProvider;
  el(fieldIds.ttsVoice).value = cfg.ttsVoice;
  el(fieldIds.ttsCustomVoice).value = cfg.ttsCustomVoice;
  el(fieldIds.ttsCustomUrl).value = cfg.ttsCustomUrl;
  el(fieldIds.audioKey).value = cfg.audioKey;
  el(fieldIds.azureKey).value = cfg.azureKey;
  el(fieldIds.azureRegion).value = cfg.azureRegion;
  el(fieldIds.azureVoice).value = cfg.azureVoice;
  el(fieldIds.ttsSpeed).value = cfg.ttsSpeed;
  el(fieldIds.ttsPitch).value = cfg.ttsPitch;
  el(fieldIds.sttProvider).value = cfg.sttProvider;
  el(fieldIds.wakeWords).value = cfg.wakeWords;
  el(fieldIds.vadThreshold).value = cfg.vadThreshold;
  el(fieldIds.vadSilenceSec).value = cfg.vadSilenceSec;
  el(fieldIds.groqKey).value = cfg.groqKey;

  syncContextStatusDisplay();
  syncConditionalSettingsFields();
}

function readSettingsForm() {
  // Commit any typed but un-clicked memory input smoothly
  const pendingMem = newMemoryInput.value.replace(/\s+/g, ' ').trim();
  const memories = pendingMem
    ? sanitizeFixedMemories([...draftFixedMemories, pendingMem])
    : sanitizeFixedMemories(draftFixedMemories);

  return {
    name: el(fieldIds.name).value.trim() || DEFAULT_CONFIG.name,
    modelPreset: el(fieldIds.modelPreset).value,
    customModelUrl: el(fieldIds.customModelUrl).value.trim(),
    theme: el(fieldIds.theme).value,
    timeFormat: el(fieldIds.timeFormat).value,
    lowPower: el(fieldIds.lowPower).checked,
    nightDimEnabled: el(fieldIds.nightDimEnabled).checked,
    nightDimStart: Number(el(fieldIds.nightDimStart).value),
    nightDimEnd: Number(el(fieldIds.nightDimEnd).value),
    weatherEnabled: el(fieldIds.weatherEnabled).checked,
    weatherCity: el(fieldIds.weatherCity).value.trim() || DEFAULT_CONFIG.weatherCity,
    weatherLat: Number(el(fieldIds.weatherLat).value),
    weatherLon: Number(el(fieldIds.weatherLon).value),
    masterName: el(fieldIds.masterName).value.trim() || DEFAULT_CONFIG.masterName,
    masterBirthday: el(fieldIds.masterBirthday).value.trim(),
    masterBio: el(fieldIds.masterBio).value.trim(),
    fixedMemories: memories,
    autoRemember: el(fieldIds.autoRemember).checked,
    contextTurns: Number(el(fieldIds.contextTurns).value) || DEFAULT_CONFIG.contextTurns,
    persistContext: el(fieldIds.persistContext).checked,
    autoSummarize: el(fieldIds.autoSummarize).checked,
    proxyUrl: el(fieldIds.proxyUrl).value.trim(),
    proxyToken: el(fieldIds.proxyToken).value.trim(),
    llmProvider: el(fieldIds.llmProvider).value,
    llmModel: el(fieldIds.llmModel).value.trim(),
    llmCustomUrl: el(fieldIds.llmCustomUrl).value.trim(),
    llmKey: el(fieldIds.llmKey).value.trim(),
    persona: el(fieldIds.persona).value.trim() || DEFAULT_CONFIG.persona,
    ttsProvider: el(fieldIds.ttsProvider).value,
    ttsVoice: el(fieldIds.ttsVoice).value,
    ttsCustomVoice: el(fieldIds.ttsCustomVoice).value.trim(),
    ttsCustomUrl: el(fieldIds.ttsCustomUrl).value.trim(),
    audioKey: el(fieldIds.audioKey).value.trim(),
    azureKey: el(fieldIds.azureKey).value.trim(),
    azureRegion: el(fieldIds.azureRegion).value.trim() || DEFAULT_CONFIG.azureRegion,
    azureVoice: el(fieldIds.azureVoice).value,
    ttsSpeed: Number(el(fieldIds.ttsSpeed).value) || 1.08,
    ttsPitch: Number(el(fieldIds.ttsPitch).value) || 1.22,
    sttProvider: el(fieldIds.sttProvider).value,
    wakeWords: el(fieldIds.wakeWords).value.trim(),
    vadThreshold: Number(el(fieldIds.vadThreshold).value) || 0.035,
    vadSilenceSec: Number(el(fieldIds.vadSilenceSec).value) || 1.1,
    groqKey: el(fieldIds.groqKey).value.trim(),
  };
}

function openSettingsModal() {
  if (topBarHideTimer) {
    clearTimeout(topBarHideTimer);
    topBarHideTimer = null;
  }
  topBar.classList.remove('is-hidden');
  populateSettingsForm(config);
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

el('cfg-llm-provider').addEventListener('change', () => {
  const p = el('cfg-llm-provider').value;
  if (LLM_ENDPOINTS[p]) {
    el('cfg-llm-model').value = LLM_ENDPOINTS[p].defaultModel;
  }
  syncConditionalSettingsFields();
});

for (const id of [
  'cfg-model-preset',
  'cfg-night-dim-enabled',
  'cfg-weather-enabled',
  'cfg-context-turns',
  'cfg-tts-provider',
  'cfg-tts-voice',
  'cfg-stt-provider',
  'cfg-tts-speed',
  'cfg-tts-pitch',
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

btnCloseSettings.addEventListener('click', () => closeSettingsModal('cancel'));
btnCancelSettings.addEventListener('click', () => closeSettingsModal('cancel'));

// Reset only form fields; do not wipe localStorage until user confirms Save
btnResetSettings.addEventListener('click', () => {
  populateSettingsForm(DEFAULT_CONFIG);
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
    await audio.speak(
      `${draft.masterName}你好呀！我是${draft.name}，今天也超级开心能陪着你，这个声音听起来可爱吗？`,
      draft,
      {
        emotion: 'happy',
        onMouth: (v) => stage.setMouthOpen(v),
        ignoreMute: true,
      }
    );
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
  const action = settingsDialog.returnValue;
  settingsDialog.returnValue = '';
  scheduleTopBarHide();
  if (action !== 'save') return;

  const prevModel = config.modelPreset;
  const prevCustomUrl = config.customModelUrl;
  const prevLowPower = config.lowPower;
  const prevSttMode = resolveSttMode(config);
  const wasListening = listener.isActive();

  config = saveConfig(readSettingsForm());
  applyAppearance(config);
  weather.updateConfig(config);
  listener.updateConfig(config);
  brain.setSummary(el('cfg-context-summary').value, config);
  brain.syncPersistence(config);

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

// ==========================================================================
// Boot Application
// ==========================================================================
function boot() {
  populateHourSelect(el(fieldIds.nightDimStart));
  populateHourSelect(el(fieldIds.nightDimEnd));
  applyAppearance(config);
  syncHandsFreeButton();
  syncMetaRowVisibility();
  clock.start();
  weather.start(config);
  stage.loadModel({
    modelPreset: config.modelPreset,
    customModelUrl: config.customModelUrl,
    lowPower: config.lowPower,
  });

  // Ensure initial mic threshold marker matches saved config
  const thPct = Math.min(92, Math.max(8, Math.round(((Number(config.vadThreshold) || 0.035) / 0.14) * 100)));
  lastThresholdPct = thPct;
  micThresholdMark.style.left = `${thPct}%`;
}

boot();
