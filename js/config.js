import { normalizeRepoSlug, normalizeTrackUrl } from './alarm-audio-store.js';

export const STORAGE_KEY = 'airi_desk_clock_config_v1';
export const MEMORY_STORAGE_KEY = 'airi_desk_clock_memory_v1';
export const MAX_FIXED_MEMORIES = 30;

const LIVE2D_SAMPLES_CDN_BASE =
  'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@b1de66b0b1f1cb881d95fb6158622aeb6a2827bd/Samples/Resources';

export const MODEL_PRESETS = {
  angel: {
    name: '白发天使 · 曲奇小羊（本地内置）',
    url: './models/white-angel/angel.4096.model3.json',
    lowPowerUrl: './models/white-angel/angel.2048.model3.json',
    scaleBoost: 1.24,
    yRatio: 0.05,
    yZoneOffset: 0.015,
    profile: 'angel',
  },
  hiyori: {
    name: 'Hiyori 日和（AIRI 同款）',
    url: `${LIVE2D_SAMPLES_CDN_BASE}/Hiyori/Hiyori.model3.json`,
    scaleBoost: 1.32,
    yRatio: 0.06,
    yZoneOffset: 0,
  },
  mao: {
    name: 'Mao 魔法少女（超轻单贴图）',
    url: `${LIVE2D_SAMPLES_CDN_BASE}/Mao/Mao.model3.json`,
    scaleBoost: 1.18,
    yRatio: 0.07,
    yZoneOffset: 0.025,
  },
  haru: {
    name: 'Haru 春（温柔学姐）',
    url: `${LIVE2D_SAMPLES_CDN_BASE}/Haru/Haru.model3.json`,
    scaleBoost: 1.24,
    yRatio: 0.06,
    yZoneOffset: 0.01,
  },
  svg: {
    name: '极简矢量萌妹（0 WebGL）',
    url: '',
    scaleBoost: 1,
    yRatio: 0,
    yZoneOffset: 0,
  },
};

export const DEEPSEEK_MODELS = [
  { id: 'deepseek-chat', label: 'deepseek-chat（官方对话 · 低延迟推荐）' },
];

export const SILICONFLOW_MODELS = {
  intl: [
    { id: 'deepseek-ai/DeepSeek-V3.2', label: 'DeepSeek-V3.2（对话自然 · 推荐）' },
    { id: 'deepseek-ai/DeepSeek-V4.1-Flash', label: 'DeepSeek-V4.1-Flash（更低延迟）' },
    { id: 'zai-org/GLM-5.3-Flash', label: 'GLM-5.3-Flash（极速省额度）' },
    { id: 'Qwen/Qwen3.8-27B', label: 'Qwen3.8-27B（中文细腻）' },
  ],
  cn: [
    { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek-V3（国内版推荐）' },
    { id: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen2.5-7B（轻量快速）' },
  ],
};

export function getSiliconFlowBaseUrl(cfg) {
  return cfg?.siliconflowRegion === 'cn'
    ? 'https://api.siliconflow.cn'
    : 'https://api.siliconflow.com';
}

export function getLlmModelsForProvider(llmProvider = 'deepseek', siliconflowRegion = 'intl') {
  if (llmProvider === 'siliconflow') {
    return SILICONFLOW_MODELS[siliconflowRegion === 'cn' ? 'cn' : 'intl'] || SILICONFLOW_MODELS.intl;
  }
  return DEEPSEEK_MODELS;
}

export function getDefaultLlmModel(llmProvider = 'deepseek', siliconflowRegion = 'intl') {
  if (llmProvider === 'siliconflow') {
    return siliconflowRegion === 'cn' ? 'deepseek-ai/DeepSeek-V3' : 'deepseek-ai/DeepSeek-V3.2';
  }
  return 'deepseek-chat';
}

export function getLlmEndpoint(cfg) {
  if (cfg?.llmProvider === 'siliconflow') {
    return `${getSiliconFlowBaseUrl(cfg)}/v1/chat/completions`;
  }
  return 'https://api.deepseek.com/v1/chat/completions';
}

export const DEFAULT_CONFIG = {
  name: '爱莉',
  personalityPreset: 'genki', // genki | yandere | gentle | tsundere
  modelPreset: 'angel',
  customModelUrl: '',
  theme: 'midnight',
  layoutMode: 'auto', // 'auto' | 'tablet' | 'phone'
  waifuOnlyMode: false,
  timeFormat: '12h', // '12h' | '24h'
  lowPower: true,
  nightDimEnabled: true,
  nightDimStart: 0, // Default 00:00 (midnight ZZZ)
  nightDimEnd: 7,   // Default 07:00 (morning wake-up)
  autoSleepEnabled: true,
  autoWakeEnabled: true,
  nightMuteMic: true,
  hourlyChimeEnabled: true,
  proactiveEnabled: true,
  alarmSound: './audio/angel_morning.mp3', // './audio/<file>' | 'synth' (legacy 'custom_file' migrates automatically)
  alarmRingSec: 10,                // seconds before fading out into Dino + Angel wake-up (4..60)
  timerUseAlarmSound: false,       // optional: also ring selected custom MP3 briefly (5s) on countdown end
  alarmAudioRepo: '',              // optional GitHub owner/repo (auto-detected on *.github.io)
  ambientSound: 'off', // off | rain | cafe | fire | auto_rain
  ambientVolume: 0.22,

  // Local Weather (Open-Meteo, free & no API key)
  weatherEnabled: true,
  weatherCity: '关丹',
  weatherLat: 3.8168,
  weatherLon: 103.3222,

  // Master Profile & Memory
  masterName: '主人',
  masterBirthday: '',
  masterBio: '',
  fixedMemories: [],
  autoRemember: true,
  contextTurns: 8,
  persistContext: true,
  autoSummarize: true,

  // Cloud Brain (supports official DeepSeek API OR SiliconFlow unified API)
  llmProvider: 'deepseek', // deepseek | siliconflow
  llmKey: '',
  llmModel: 'deepseek-chat',
  persona:
    '你是住在桌面上的元气可爱、软萌贴心的二次元看板娘，性格开朗活泼，语气轻快甜美，偶尔用“呀、呢、啦、嘿嘿”。',

  // SiliconFlow Emotional TTS (CosyVoice2 + Voice Cloning; auto-reuses llmKey when llmProvider=siliconflow)
  siliconflowRegion: 'intl', // intl (api.siliconflow.com) | cn (api.siliconflow.cn)
  audioKey: '',
  ttsProvider: 'siliconflow', // siliconflow | browser
  ttsVoice: 'FunAudioLLM/CosyVoice2-0.5B:claire',
  ttsCustomVoice: '',
  ttsSpeed: 1.0,
  ttsPitch: 1.22,
  ttsEmotionPromptEnabled: true,
  fastFillerEnabled: true,
  dinoRelayEnabled: true,
  dinoPopupEnabled: true,
  dinoVoiceUri: '',
  dinoSpeed: 1.15,
  dinoPitch: 1.48,

  // Hands-free STT & Listen Trigger Modes
  sttProvider: 'webspeech', // webspeech | siliconflow (cn only)
  listenMode: 'free', // free | wake_hot | wake_strict
  hotStandbySec: 25,
  wakeWords: '',
  vadThreshold: 0.035,
  vadSilenceSec: 1.1,
};

export function sanitizeFixedMemories(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_FIXED_MEMORIES) break;
  }
  return out;
}

function parseCoordinate(rawValue, min, max, fallback) {
  const str = String(rawValue ?? '').trim();
  if (str === '') return fallback;
  const num = Number(str);
  return Number.isFinite(num) && num >= min && num <= max ? num : fallback;
}

function inferLlmProvider(raw) {
  if (raw?.llmProvider === 'deepseek' || raw?.llmProvider === 'siliconflow') {
    return raw.llmProvider;
  }
  const key = String(raw?.llmKey || '').trim();
  const model = String(raw?.llmModel || '').trim();
  if (key.startsWith('pk-') || model.includes('/')) {
    return 'siliconflow';
  }
  return 'deepseek';
}

function normalizeConfig(raw) {
  const merged = { ...DEFAULT_CONFIG, ...(raw || {}) };
  merged.name = String(merged.name || '').trim() || DEFAULT_CONFIG.name;
  merged.personalityPreset = ['genki', 'yandere', 'gentle', 'tsundere'].includes(merged.personalityPreset)
    ? merged.personalityPreset
    : 'genki';
  merged.siliconflowRegion = merged.siliconflowRegion === 'cn' ? 'cn' : 'intl';
  merged.layoutMode = ['auto', 'tablet', 'phone'].includes(merged.layoutMode) ? merged.layoutMode : 'auto';
  merged.waifuOnlyMode = Boolean(merged.waifuOnlyMode);
  merged.timeFormat = merged.timeFormat === '24h' ? '24h' : '12h';
  merged.nightDimEnabled = merged.nightDimEnabled !== false;
  merged.autoSleepEnabled = merged.autoSleepEnabled !== false;
  merged.autoWakeEnabled = merged.autoWakeEnabled !== false;
  merged.nightMuteMic = merged.nightMuteMic !== false;
  merged.hourlyChimeEnabled = merged.hourlyChimeEnabled !== false;
  merged.proactiveEnabled = merged.proactiveEnabled !== false;
  merged.alarmSound = normalizeTrackUrl(merged.alarmSound);
  const ringSec = Number(merged.alarmRingSec);
  merged.alarmRingSec = Number.isFinite(ringSec) ? Math.max(4, Math.min(60, Math.round(ringSec))) : 10;
  merged.timerUseAlarmSound = Boolean(merged.timerUseAlarmSound);
  merged.alarmAudioRepo = normalizeRepoSlug(merged.alarmAudioRepo);
  merged.ambientSound = ['off', 'rain', 'cafe', 'fire', 'auto_rain'].includes(merged.ambientSound)
    ? merged.ambientSound
    : 'off';
  const ambVol = Number(merged.ambientVolume);
  merged.ambientVolume = Number.isFinite(ambVol) ? Math.max(0.05, Math.min(0.65, Number(ambVol.toFixed(2)))) : 0.22;

  const startH = Number(merged.nightDimStart);
  const endH = Number(merged.nightDimEnd);
  merged.nightDimStart = Number.isFinite(startH) ? ((Math.round(startH) % 24) + 24) % 24 : 0;
  merged.nightDimEnd = Number.isFinite(endH) ? ((Math.round(endH) % 24) + 24) % 24 : 7;

  merged.weatherEnabled = merged.weatherEnabled !== false;
  merged.weatherCity = String(merged.weatherCity || '').trim() || DEFAULT_CONFIG.weatherCity;
  merged.weatherLat = parseCoordinate(merged.weatherLat, -90, 90, DEFAULT_CONFIG.weatherLat);
  merged.weatherLon = parseCoordinate(merged.weatherLon, -180, 180, DEFAULT_CONFIG.weatherLon);

  merged.llmProvider = inferLlmProvider(raw);
  merged.llmKey = String(merged.llmKey || '').trim();
  merged.audioKey = String(merged.audioKey || '').trim();

  const rawModel = String(merged.llmModel || '').trim();
  if (!rawModel) {
    merged.llmModel = getDefaultLlmModel(merged.llmProvider, merged.siliconflowRegion);
  } else if (merged.llmProvider === 'deepseek' && rawModel.includes('/')) {
    merged.llmModel = 'deepseek-chat';
  } else if (merged.llmProvider === 'siliconflow' && rawModel === 'deepseek-chat') {
    merged.llmModel = getDefaultLlmModel('siliconflow', merged.siliconflowRegion);
  } else {
    merged.llmModel = rawModel;
  }

  merged.ttsProvider = merged.ttsProvider === 'browser' ? 'browser' : 'siliconflow';
  merged.ttsEmotionPromptEnabled = merged.ttsEmotionPromptEnabled !== false;
  merged.fastFillerEnabled = merged.fastFillerEnabled !== false;
  merged.dinoRelayEnabled = merged.dinoRelayEnabled !== false;
  merged.dinoPopupEnabled = merged.dinoPopupEnabled !== false;
  merged.dinoVoiceUri = String(merged.dinoVoiceUri || '').trim();
  const dSpeed = Number(merged.dinoSpeed);
  merged.dinoSpeed = Number.isFinite(dSpeed) ? Math.max(0.7, Math.min(1.6, Number(dSpeed.toFixed(2)))) : 1.15;
  const dPitch = Number(merged.dinoPitch);
  merged.dinoPitch = Number.isFinite(dPitch) ? Math.max(0.7, Math.min(2.0, Number(dPitch.toFixed(2)))) : 1.48;
  merged.sttProvider = merged.sttProvider === 'siliconflow' ? 'siliconflow' : 'webspeech';
  merged.listenMode = ['free', 'wake_hot', 'wake_strict'].includes(merged.listenMode)
    ? merged.listenMode
    : merged.wakeWords && String(merged.wakeWords).trim()
      ? 'wake_strict'
      : 'free';
  const hotSec = Number(merged.hotStandbySec);
  merged.hotStandbySec = Number.isFinite(hotSec) ? Math.max(10, Math.min(90, Math.round(hotSec))) : 25;

  merged.masterName = String(merged.masterName || '').trim() || DEFAULT_CONFIG.masterName;
  merged.masterBirthday = String(merged.masterBirthday || '').trim();
  merged.masterBio = String(merged.masterBio || '').trim();
  merged.fixedMemories = sanitizeFixedMemories(merged.fixedMemories);
  merged.autoRemember = merged.autoRemember !== false;
  merged.persistContext = merged.persistContext !== false;
  merged.autoSummarize = merged.autoSummarize !== false;
  const turns = Number(merged.contextTurns);
  merged.contextTurns = Number.isFinite(turns)
    ? Math.max(2, Math.min(20, Math.round(turns)))
    : DEFAULT_CONFIG.contextTurns;
  return merged;
}

export function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return normalizeConfig(DEFAULT_CONFIG);
    const parsed = JSON.parse(raw);
    return normalizeConfig(parsed);
  } catch {
    return normalizeConfig(DEFAULT_CONFIG);
  }
}

export function saveConfig(cfg) {
  const normalized = normalizeConfig(cfg);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
  return normalized;
}

export function resetConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return normalizeConfig(DEFAULT_CONFIG);
}

export function loadMemoryState() {
  const empty = { history: [], summary: '', updatedAt: 0 };
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    const history = Array.isArray(parsed?.history)
      ? parsed.history
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .map((m) => ({
            role: m.role,
            content: m.content.trim(),
            ts: Number(m.ts) || 0,
          }))
          .filter((m) => m.content)
      : [];
    const summary = typeof parsed?.summary === 'string' ? parsed.summary.trim().slice(0, 400) : '';
    const updatedAt = Number(parsed?.updatedAt) || 0;
    return { history, summary, updatedAt };
  } catch {
    return empty;
  }
}

export function saveMemoryState(state) {
  try {
    localStorage.setItem(
      MEMORY_STORAGE_KEY,
      JSON.stringify({
        history: Array.isArray(state?.history) ? state.history : [],
        summary: String(state?.summary || '').trim().slice(0, 400),
        updatedAt: Number(state?.updatedAt) || Date.now(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearMemoryState() {
  try {
    localStorage.removeItem(MEMORY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function getLlmApiKey(cfg) {
  const direct = String(cfg?.llmKey || '').trim();
  if (direct) return direct;
  if (cfg?.llmProvider === 'siliconflow') {
    return String(cfg?.audioKey || '').trim();
  }
  return '';
}

export function getSiliconFlowKey(cfg) {
  const audio = String(cfg?.audioKey || '').trim();
  if (audio) return audio;
  const llm = String(cfg?.llmKey || '').trim();
  if (cfg?.llmProvider === 'siliconflow' || llm.startsWith('pk-')) {
    return llm;
  }
  return '';
}

export function getEffectiveAudioKey(cfg) {
  return getSiliconFlowKey(cfg);
}

export function hasCloudLlm(cfg) {
  return Boolean(getLlmApiKey(cfg));
}

export function resolveSttMode(cfg) {
  // SenseVoiceSmall is only available on China api.siliconflow.cn
  if (cfg.sttProvider === 'siliconflow' && cfg.siliconflowRegion === 'cn' && getSiliconFlowKey(cfg)) {
    return 'siliconflow';
  }
  return 'webspeech';
}
