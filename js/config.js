export const STORAGE_KEY = 'airi_desk_clock_config_v1';
export const MEMORY_STORAGE_KEY = 'airi_desk_clock_memory_v1';
export const MAX_FIXED_MEMORIES = 30;

export const MODEL_PRESETS = {
  angel: {
    name: '白发天使 · 曲奇小羊（本地内置）',
    url: './models/白发天使/曲奇小羊.4096.model3.json',
    lowPowerUrl: './models/白发天使/曲奇小羊.2048.model3.json',
    scaleBoost: 1.24,
    yRatio: 0.05,
    yZoneOffset: 0.015,
    profile: 'angel',
  },
  hiyori: {
    name: 'Hiyori 日和（AIRI 同款）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Hiyori/Hiyori.model3.json',
    scaleBoost: 1.32,
    yRatio: 0.06,
    yZoneOffset: 0,
  },
  mao: {
    name: 'Mao 魔法少女（超轻单贴图）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Mao/Mao.model3.json',
    scaleBoost: 1.18,
    yRatio: 0.07,
    yZoneOffset: 0.025,
  },
  haru: {
    name: 'Haru 春（温柔学姐）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Haru/Haru.model3.json',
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

export const LLM_ENDPOINTS = {
  deepseek: {
    url: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
  },
  siliconflow: {
    url: 'https://api.siliconflow.cn/v1/chat/completions',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
  },
};

export const DEFAULT_CONFIG = {
  name: '爱莉',
  modelPreset: 'angel',
  customModelUrl: '',
  theme: 'midnight',
  timeFormat: '12h', // '12h' | '24h'
  lowPower: true,
  nightDimEnabled: true,
  nightDimStart: 23,
  nightDimEnd: 7,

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

  // Optional Cloudflare Worker / local proxy URL (e.g. https://xxx.workers.dev)
  proxyUrl: '',
  proxyToken: '',

  // Cloud LLM (DeepSeek / SiliconFlow / Custom OpenAI compatible)
  llmProvider: 'deepseek',
  llmModel: 'deepseek-chat',
  llmCustomUrl: '',
  llmKey: '',
  persona:
    '你是住在桌面上的元气可爱、软萌贴心的二次元看板娘。说话自然简短（每次回复尽量控制在 1~3 句、45 字以内，适合语音播报），语气轻快甜美，偶尔用“呀、呢、啦、嘿嘿”，绝不使用 Markdown 符号、星号或表情符号。每次回复的最开头必须带上且仅带一个情绪标签：[happy]、[shy]、[surprised]、[thinking]、[sleepy]、[sad] 或 [normal]。',

  // Cute Chinese TTS
  ttsProvider: 'siliconflow', // siliconflow | azure | browser | openai
  ttsVoice: 'FunAudioLLM/CosyVoice2-0.5B:diana',
  ttsCustomVoice: '',
  ttsCustomUrl: 'https://api.siliconflow.cn/v1/audio/speech',
  audioKey: '',
  azureKey: '',
  azureRegion: 'southeastasia',
  azureVoice: 'zh-CN-XiaoyiNeural',
  ttsSpeed: 1.08,
  ttsPitch: 1.22,

  // Hands-free STT
  sttProvider: 'auto', // auto | siliconflow | groq | webspeech
  wakeWords: '',
  vadThreshold: 0.035,
  vadSilenceSec: 1.1,
  groqKey: '',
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

function normalizeConfig(raw) {
  const merged = { ...DEFAULT_CONFIG, ...(raw || {}) };
  merged.name = String(merged.name || '').trim() || DEFAULT_CONFIG.name;
  merged.timeFormat = merged.timeFormat === '24h' ? '24h' : '12h';
  merged.nightDimEnabled = merged.nightDimEnabled !== false;
  const startH = Number(merged.nightDimStart);
  const endH = Number(merged.nightDimEnd);
  merged.nightDimStart = Number.isFinite(startH) ? ((Math.round(startH) % 24) + 24) % 24 : 23;
  merged.nightDimEnd = Number.isFinite(endH) ? ((Math.round(endH) % 24) + 24) % 24 : 7;
  merged.weatherEnabled = merged.weatherEnabled !== false;
  merged.weatherCity = String(merged.weatherCity || '').trim() || DEFAULT_CONFIG.weatherCity;
  const lat = Number(merged.weatherLat);
  const lon = Number(merged.weatherLon);
  merged.weatherLat = Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : DEFAULT_CONFIG.weatherLat;
  merged.weatherLon = Number.isFinite(lon) && lon >= -180 && lon <= 180 ? lon : DEFAULT_CONFIG.weatherLon;
  merged.azureRegion = String(merged.azureRegion || '').trim() || DEFAULT_CONFIG.azureRegion;
  merged.azureVoice = String(merged.azureVoice || '').trim() || DEFAULT_CONFIG.azureVoice;
  merged.azureKey = String(merged.azureKey || '').trim();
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

export function getEffectiveAudioKey(cfg) {
  if (cfg.audioKey && cfg.audioKey.trim()) return cfg.audioKey.trim();
  if (
    (cfg.llmProvider === 'siliconflow' ||
      (cfg.llmProvider === 'custom' && /siliconflow\./i.test(cfg.llmCustomUrl || ''))) &&
    cfg.llmKey &&
    cfg.llmKey.trim()
  ) {
    return cfg.llmKey.trim();
  }
  return '';
}

export function hasCloudLlm(cfg) {
  if (cfg.proxyUrl && cfg.proxyUrl.trim()) return true;
  if (!cfg.llmKey || !cfg.llmKey.trim()) return false;
  if (cfg.llmProvider === 'custom' && !(cfg.llmCustomUrl && cfg.llmCustomUrl.trim())) {
    return false;
  }
  return true;
}

export function resolveSttMode(cfg) {
  if (cfg.sttProvider !== 'auto') return cfg.sttProvider;
  if (cfg.proxyUrl && cfg.proxyUrl.trim()) return 'siliconflow';
  if (getEffectiveAudioKey(cfg)) return 'siliconflow';
  if (cfg.groqKey && cfg.groqKey.trim()) return 'groq';
  return 'webspeech';
}
