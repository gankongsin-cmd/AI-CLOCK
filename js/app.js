import {
  DEFAULT_CONFIG,
  LLM_ENDPOINTS,
  getEffectiveAudioKey,
  hasCloudLlm,
  loadConfig,
  resetConfig,
  resolveSttMode,
  saveConfig,
} from './config.js';
import { createClockController } from './clock.js';
import { createLive2DStage } from './live2d.js';
import { createAudioEngine } from './audio.js';
import { createHandsFreeListener } from './listener.js';
import { createBrainController } from './brain.js';

const TAP_GREETINGS = [
  { emotion: 'shy', text: '呀！突然戳我干嘛呀，会害羞的啦~' },
  { emotion: 'happy', text: '嘿嘿，主人想找我聊天吗？直接开口说话就好哦！' },
  { emotion: 'happy', text: '我在呢我在呢，桌面小助手随时待命！' },
  { emotion: 'surprised', text: '呜哇，被你偷袭成功了，快说有什么吩咐吧！' },
];

let config = loadConfig();
let busy = false;
let wakeLockSentinel = null;

// Core DOM nodes
const stateDot = document.getElementById('state-dot');
const stateText = document.getElementById('state-text');
const perfBadge = document.getElementById('perf-badge');
const modeIndicator = document.getElementById('mode-indicator');
const wakelockIndicator = document.getElementById('wakelock-indicator');
const aiSpeakerTag = document.getElementById('ai-speaker-tag');
const userTranscriptRow = document.getElementById('user-transcript-row');
const userTranscriptEl = document.getElementById('user-transcript');
const aiReplyEl = document.getElementById('ai-reply');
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

const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');

const settingsDialog = document.getElementById('settings-dialog');
const settingsForm = document.getElementById('settings-form');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnResetSettings = document.getElementById('btn-reset-settings');
const btnTestTts = document.getElementById('btn-test-tts');

// Controllers
const clock = createClockController();
const audio = createAudioEngine();
const brain = createBrainController();
let lastTapAt = 0;

const stage = createLive2DStage({
  onTap: () => {
    const now = Date.now();
    if (busy || now - lastTapAt < 2500) return;
    lastTapAt = now;
    const item = TAP_GREETINGS[Math.floor(Math.random() * TAP_GREETINGS.length)];
    speakDirect(item.text, item.emotion);
  },
});

const listener = createHandsFreeListener({
  onTranscript: async (text) => {
    await handleUserUtterance(text);
  },
  onInterim: (interim) => {
    setUserCaption(interim);
  },
  onLevel: (rms, threshold) => {
    const pct = Math.min(100, Math.round((rms / 0.14) * 100));
    const thPct = Math.min(92, Math.max(8, Math.round((threshold / 0.14) * 100)));
    micMeterFill.style.width = `${pct}%`;
    micThresholdMark.style.left = `${thPct}%`;
  },
  onStatus: (state, label) => {
    if (!busy) {
      setVisualState(state, label);
    }
  },
  onError: (msg) => {
    setAiCaption(msg);
    setVisualState('sleep', msg);
    syncHandsFreeButton();
  },
});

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

function setUserCaption(text) {
  const clean = String(text || '').trim();
  if (!clean) {
    userTranscriptRow.classList.add('is-empty');
    userTranscriptEl.textContent = '';
  } else {
    userTranscriptRow.classList.remove('is-empty');
    userTranscriptEl.textContent = clean;
  }
}

function setAiCaption(text) {
  aiReplyEl.textContent = text;
}

function syncHandsFreeButton() {
  const on = listener.isActive();
  btnHandsfree.setAttribute('aria-pressed', String(on));
  btnHandsfree.querySelector('.btn-label').textContent = on ? '监听中' : '开麦';
}

function applyAppearance(cfg) {
  document.documentElement.dataset.theme = cfg.theme || 'midnight';
  document.documentElement.dataset.lowPower = String(Boolean(cfg.lowPower));
  perfBadge.textContent = cfg.lowPower ? '2GB 省电' : '标准画质';
  aiSpeakerTag.textContent = cfg.name || '爱莉';

  const llmOk = hasCloudLlm(cfg);
  const sttMode = resolveSttMode(cfg);
  const ttsLabel =
    cfg.ttsProvider === 'browser'
      ? '浏览器可爱女声'
      : getEffectiveAudioKey(cfg) || cfg.proxyUrl
        ? '云端可爱女声'
        : '浏览器兜底女声';
  const sttLabel =
    sttMode === 'siliconflow'
      ? '云端 SenseVoice'
      : sttMode === 'groq'
        ? '云端 Groq'
        : '浏览器语音';

  modeIndicator.textContent = llmOk
    ? `云端 AI · ${sttLabel} · ${ttsLabel}`
    : `免 Key 演示模式 · ${sttLabel} · ${ttsLabel}`;
}

async function requestScreenWakeLock() {
  if (!('wakeLock' in navigator)) {
    wakelockIndicator.textContent = '建议在平板开启充电常亮';
    return;
  }
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakelockIndicator.textContent = '屏幕常亮已开启';
    wakeLockSentinel.addEventListener('release', () => {
      wakelockIndicator.textContent = '屏幕常亮待恢复';
    });
  } catch {
    wakelockIndicator.textContent = '建议在平板开启充电常亮';
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !wakeLockSentinel && wakeOverlay.hidden) {
    requestScreenWakeLock();
  }
});

async function speakDirect(text, emotion = 'happy') {
  if (busy) return;
  busy = true;
  listener.setPaused(true);
  stage.setEmotion(emotion, 6000);
  stage.triggerMotion('TapBody');
  setAiCaption(text);
  setVisualState('speaking', `${config.name || '爱莉'} 正在说话...`);

  try {
    await audio.speak(text, config, {
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => {
        modeIndicator.textContent = notice;
      },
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
  setUserCaption(clean);
  stage.setEmotion('thinking', 0);
  setVisualState('thinking', `${config.name || '爱莉'} 正在思考...`);

  try {
    const { emotion, text } = await brain.ask(clean, config);
    setAiCaption(text);
    stage.setEmotion(emotion, 8000);
    if (emotion === 'happy' || emotion === 'surprised' || emotion === 'shy') {
      stage.triggerMotion('TapBody');
    }

    setVisualState('speaking', `${config.name || '爱莉'} 正在回应...`);
    await audio.speak(text, config, {
      onMouth: (level) => stage.setMouthOpen(level),
      onFallbackNotice: (notice) => {
        modeIndicator.textContent = notice;
      },
    });
  } catch (err) {
    console.error('[App] Reply error:', err);
    stage.setEmotion('sad', 5000);
    setAiCaption(`哎呀出错啦：${err.message || err}`);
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

async function enableHandsFree() {
  await audio.unlock();
  await requestScreenWakeLock();
  try {
    await listener.start(config);
    syncHandsFreeButton();
  } catch (err) {
    syncHandsFreeButton();
    setVisualState('sleep', `开麦失败：${err.message || err}`);
    setAiCaption(`无法启动麦克风：${err.message || err}`);
  }
}

function disableHandsFree() {
  listener.stop();
  syncHandsFreeButton();
  setVisualState('sleep', '已暂停监听 · 点击「开麦」恢复');
}

// ==========================================================================
// Wake Overlay & Top Bar Events
// ==========================================================================
btnStartHandsfree.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
  await audio.unlock();
  await requestScreenWakeLock();
  await speakDirect(
    `主人好呀！我是${config.name || '爱莉'}，已经帮你开启免手动监听啦，随时对我说话吧！`,
    'happy'
  );
  await enableHandsFree();
});

btnStartSilent.addEventListener('click', async () => {
  wakeOverlay.hidden = true;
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
  const h = new Date().getHours();
  const hh = String(h).padStart(2, '0');
  const mm = String(new Date().getMinutes()).padStart(2, '0');
  await speakDirect(`现在是${hh}点${mm}分啦，主人今天过得开心吗？有事随时叫我哦！`, 'happy');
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
// Quick Text Chat Form (IME-safe Enter handling per modern-web-guidance)
// ==========================================================================
chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    // Block submission while IME composition is active (including Safari keyCode 229)
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (typeof chatForm.requestSubmit === 'function') {
      chatForm.requestSubmit();
    } else {
      chatForm.dispatchEvent(new Event('submit', { cancelable: true }));
    }
  }
});

chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  wakeOverlay.hidden = true;
  await audio.unlock();
  await handleUserUtterance(text);
});

// ==========================================================================
// Native Settings Modal (<dialog closedby="any"> + fallback)
// ==========================================================================
const fieldIds = {
  name: 'cfg-name',
  modelPreset: 'cfg-model-preset',
  customModelUrl: 'cfg-custom-model-url',
  theme: 'cfg-theme',
  lowPower: 'cfg-low-power',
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
  ttsSpeed: 'cfg-tts-speed',
  ttsPitch: 'cfg-tts-pitch',
  sttProvider: 'cfg-stt-provider',
  wakeWords: 'cfg-wake-words',
  vadThreshold: 'cfg-vad-threshold',
  vadSilenceSec: 'cfg-vad-silence',
  groqKey: 'cfg-groq-key',
};

const el = (id) => document.getElementById(id);

function syncConditionalSettingsFields() {
  el('cfg-custom-model-wrap').hidden = el('cfg-model-preset').value !== 'custom';
  el('cfg-llm-url-wrap').hidden = el('cfg-llm-provider').value !== 'custom';
  el('cfg-tts-custom-voice-wrap').hidden = el('cfg-tts-voice').value !== 'custom';
  el('cfg-tts-url-wrap').hidden = el('cfg-tts-provider').value !== 'openai';
  el('cfg-groq-key-wrap').hidden = el('cfg-stt-provider').value !== 'groq';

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
  el(fieldIds.lowPower).checked = Boolean(cfg.lowPower);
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
  el(fieldIds.ttsSpeed).value = cfg.ttsSpeed;
  el(fieldIds.ttsPitch).value = cfg.ttsPitch;
  el(fieldIds.sttProvider).value = cfg.sttProvider;
  el(fieldIds.wakeWords).value = cfg.wakeWords;
  el(fieldIds.vadThreshold).value = cfg.vadThreshold;
  el(fieldIds.vadSilenceSec).value = cfg.vadSilenceSec;
  el(fieldIds.groqKey).value = cfg.groqKey;
  syncConditionalSettingsFields();
}

function readSettingsForm() {
  return {
    name: el(fieldIds.name).value.trim() || DEFAULT_CONFIG.name,
    modelPreset: el(fieldIds.modelPreset).value,
    customModelUrl: el(fieldIds.customModelUrl).value.trim(),
    theme: el(fieldIds.theme).value,
    lowPower: el(fieldIds.lowPower).checked,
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
  populateSettingsForm(config);
  if (typeof settingsDialog.showModal === 'function') {
    if (!settingsDialog.open) settingsDialog.showModal();
  } else {
    settingsDialog.setAttribute('open', '');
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

btnCloseSettings.addEventListener('click', () => {
  settingsDialog.close('cancel');
});

btnResetSettings.addEventListener('click', () => {
  populateSettingsForm(resetConfig());
});

btnTestTts.addEventListener('click', async () => {
  const draft = readSettingsForm();
  await audio.unlock();
  btnTestTts.disabled = true;
  btnTestTts.textContent = '🔊 正在试听...';
  try {
    await audio.speak(
      `主人你好呀，我是${draft.name}，这个声音听起来可爱吗？`,
      draft,
      { onMouth: (v) => stage.setMouthOpen(v) }
    );
  } finally {
    stage.setMouthOpen(0);
    btnTestTts.disabled = false;
    btnTestTts.textContent = '🔊 试听当前可爱语音';
  }
});

settingsDialog.addEventListener('close', async () => {
  const action = settingsDialog.returnValue;
  settingsDialog.returnValue = ''; // Reset stale returnValue per modern-web-guidance
  if (action !== 'save') return;

  const prevModel = config.modelPreset;
  const prevCustomUrl = config.customModelUrl;
  const prevLowPower = config.lowPower;
  const prevSttMode = resolveSttMode(config);
  const wasListening = listener.isActive();

  config = saveConfig(readSettingsForm());
  applyAppearance(config);
  listener.updateConfig(config);
  brain.resetHistory();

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
      settingsDialog.close('cancel');
    }
  });
}

// ==========================================================================
// Boot Application
// ==========================================================================
function boot() {
  applyAppearance(config);
  clock.start();
  stage.loadModel({
    modelPreset: config.modelPreset,
    customModelUrl: config.customModelUrl,
    lowPower: config.lowPower,
  });

  // Ensure initial mic threshold marker matches saved config
  const thPct = Math.min(92, Math.max(8, Math.round(((Number(config.vadThreshold) || 0.035) / 0.14) * 100)));
  micThresholdMark.style.left = `${thPct}%`;
}

boot();
