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
import { formatBytesCompact } from './tts-cache.js';
import { createHandsFreeListener } from './listener.js';
import { createBrainController } from './brain.js';
import { createWeatherController, geocodeCity } from './weather.js';
import { getPersonalityPreset } from './personalities.js';
import { detectDinoRelayTask, getAllPersonalityDinoCallouts } from './dino.js';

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

// Controllers
const clock = createClockController(config.timeFormat, {
  personalityPreset: config.personalityPreset,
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
  const preset = getPersonalityPreset(config.personalityPreset);
  const bank = preset.tapLines[part] || preset.tapLines.shoulder;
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
    const effectiveOverride = reaction.emotion === 'jealous' ? null : angelOverride;
    const effectiveBadge = reaction.emotion === 'jealous' ? '🖤 吃醋中' : label;
    speakDirect(reaction.text, reaction.emotion, effectiveBadge, effectiveOverride, { cacheable: true });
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
  clock.setPersonality(cfg.personalityPreset);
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
    await audio.speak(text, config, {
      emotion,
      cacheable,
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
  let emotionApplied = false;
  const preset = getPersonalityPreset(config.personalityPreset);
  const weatherSnapshot = weather.getSnapshot();
  const weatherSummary = weather.getPromptSummary();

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

      // 3) Foreground Phase B: Little Dinosaur reports accurately with 0ms local pet voice
      stage.setMouthOpen(0);
      stage.setEmotion('happy', 6500, dinoTask.badge);
      setVisualState('speaking', `${dinoTask.badge}...`);
      await audio.speakDinoLocal(dinoTask.dinoSpeech);

      // Brief natural handoff breath before Angel's pre-synthesized voice jumps in
      await new Promise((r) => setTimeout(r, 120));

      // 4) Foreground Phase C: Release Angel's pre-synthesized CosyVoice2 follow-up with 0ms gap!
      stage.setEmotion(followUpEmotion, 8000);
      setVisualState('speaking', `${config.name || '爱莉'} 正在接话...`);
      followUpPipeline.releasePlayback();

      const { emotion, newMemories } = await llmPromise;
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
    } catch (err) {
      followUpPipeline.abort();
      console.error('[App] Dino relay error:', err);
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
    const { emotion, newMemories } = await brain.askStream(clean, config, {
      weatherSummary,
      weatherSnapshot,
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
  } catch (err) {
    pipeline.abort();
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
  await audio.unlock();
  await requestScreenWakeLock();

  // Probe real microphone permission during the click gesture before speaking,
  // avoiding premature rec.abort() on Chrome's first-time WebSpeech prompt.
  const perm = await listener.probeMicrophonePermission();
  if (!perm.ok && perm.reason) {
    showModeAlert(perm.reason, 6500);
    setVisualState('sleep', perm.reason);
    revealTopBar();
  }

  await speakDirect(buildWakeGreeting(perm.ok), 'happy', '', null, { cacheable: true });

  if (perm.ok) {
    await enableHandsFree();
  }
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
  fastFillerEnabled: 'cfg-fast-filler',
  dinoRelayEnabled: 'cfg-dino-relay',
  sttProvider: 'cfg-stt-provider',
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

function syncContextStatusDisplay() {
  const snap = brain.getMemorySnapshot();
  contextMemoryMeta.textContent = `已记住 ${snap.turnCount} 轮对话`;
  el('cfg-context-summary').value = snap.summary;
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

function syncConditionalSettingsFields() {
  el('cfg-custom-model-wrap').hidden = el('cfg-model-preset').value !== 'custom';
  const nightDisabled = !el('cfg-night-dim-enabled').checked;
  el('cfg-night-start-wrap').hidden = nightDisabled;
  el('cfg-night-end-wrap').hidden = nightDisabled;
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
  el('cfg-fast-filler-wrap').hidden = isBrowserTts;

  const sttProvider = el(fieldIds.sttProvider).value;
  const region = el(fieldIds.siliconflowRegion).value;
  const showVadThreshold = sttProvider === 'siliconflow' && region === 'cn';
  el('cfg-vad-threshold-wrap').hidden = !showVadThreshold;
  // Silence commit slider applies to BOTH WebSpeech (auto-finalize) and Cloud VAD!
  el('cfg-vad-silence-wrap').hidden = false;
  el('stt-region-hint').hidden = !(sttProvider === 'siliconflow' && region !== 'cn');

  el('out-context-turns').textContent = String(el('cfg-context-turns').value);
  el('out-tts-speed').textContent = Number(el('cfg-tts-speed').value).toFixed(2);
  el('out-tts-pitch').textContent = Number(el('cfg-tts-pitch').value).toFixed(2);
  el('out-vad-threshold').textContent = Number(el('cfg-vad-threshold').value).toFixed(3);
  el('out-vad-silence').textContent = Number(el('cfg-vad-silence').value).toFixed(1);
}

function populateSettingsForm(cfg) {
  el(fieldIds.name).value = cfg.name;
  el(fieldIds.personalityPreset).value = cfg.personalityPreset;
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
  el(fieldIds.fastFillerEnabled).checked = cfg.fastFillerEnabled !== false;
  el(fieldIds.dinoRelayEnabled).checked = cfg.dinoRelayEnabled !== false;

  el(fieldIds.sttProvider).value = cfg.sttProvider;
  el(fieldIds.wakeWords).value = cfg.wakeWords;
  el(fieldIds.vadThreshold).value = cfg.vadThreshold;
  el(fieldIds.vadSilenceSec).value = cfg.vadSilenceSec;

  syncContextStatusDisplay();
  syncTtsCacheDisplay();
  syncConditionalSettingsFields();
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
    timeFormat: el(fieldIds.timeFormat).value,
    lowPower: el(fieldIds.lowPower).checked,
    nightDimEnabled: el(fieldIds.nightDimEnabled).checked,
    nightDimStart: Number(el(fieldIds.nightDimStart).value),
    nightDimEnd: Number(el(fieldIds.nightDimEnd).value),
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
    fastFillerEnabled: el(fieldIds.fastFillerEnabled).checked,
    dinoRelayEnabled: el(fieldIds.dinoRelayEnabled).checked,
    sttProvider: el(fieldIds.sttProvider).value,
    wakeWords: el(fieldIds.wakeWords).value.trim(),
    vadThreshold: Number(el(fieldIds.vadThreshold).value) || 0.035,
    vadSilenceSec: Number(el(fieldIds.vadSilenceSec).value) || 1.1,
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
  'cfg-weather-enabled',
  'cfg-context-turns',
  'cfg-llm-model-preset',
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
  weather.updateConfig(config);
  listener.updateConfig(config);
  brain.setSummary(el('cfg-context-summary').value, config);
  brain.syncPersistence(config);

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
