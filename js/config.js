export const STORAGE_KEY = 'airi_desk_clock_config_v1';

export const MODEL_PRESETS = {
  hiyori: {
    name: 'Hiyori 日和（AIRI 同款）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Hiyori/Hiyori.model3.json',
    scaleBoost: 1.32,
    yRatio: 0.06,
  },
  mao: {
    name: 'Mao 魔法少女（超轻单贴图）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Mao/Mao.model3.json',
    scaleBoost: 1.18,
    yRatio: 0.07,
  },
  haru: {
    name: 'Haru 春（温柔学姐）',
    url: 'https://cdn.jsdelivr.net/gh/Live2D/CubismWebSamples@develop/Samples/Resources/Haru/Haru.model3.json',
    scaleBoost: 1.24,
    yRatio: 0.06,
  },
  svg: {
    name: '极简矢量萌妹（0 WebGL）',
    url: '',
    scaleBoost: 1,
    yRatio: 0,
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
  modelPreset: 'hiyori',
  customModelUrl: '',
  theme: 'midnight',
  lowPower: true,

  // Optional Cloudflare Worker / local proxy URL (e.g. https://xxx.workers.dev)
  proxyUrl: '',
  proxyToken: '',

  // Cloud LLM (DeepSeek / SiliconFlow / Custom OpenAI compatible)
  llmProvider: 'deepseek',
  llmModel: 'deepseek-chat',
  llmCustomUrl: '',
  llmKey: '',
  persona:
    '你是住在主人桌面上的一位元气可爱、软萌贴心的二次元看板娘，名字叫爱莉。说话自然简短（每次回复尽量控制在 1~3 句、45 字以内，适合语音播报），语气轻快甜美，偶尔用“呀、呢、啦、嘿嘿”，绝不使用 Markdown 符号、星号或表情符号。每次回复的最开头必须带上且仅带一个情绪标签：[happy]、[shy]、[surprised]、[thinking]、[sleepy]、[sad] 或 [normal]。',

  // Cute Chinese TTS
  ttsProvider: 'siliconflow', // siliconflow | browser | openai
  ttsVoice: 'FunAudioLLM/CosyVoice2-0.5B:diana',
  ttsCustomVoice: '',
  ttsCustomUrl: 'https://api.siliconflow.cn/v1/audio/speech',
  audioKey: '',
  ttsSpeed: 1.08,
  ttsPitch: 1.22,

  // Hands-free STT
  sttProvider: 'auto', // auto | siliconflow | groq | webspeech
  wakeWords: '',
  vadThreshold: 0.035,
  vadSilenceSec: 1.1,
  groqKey: '',
};

export function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(cfg) {
  const merged = { ...DEFAULT_CONFIG, ...cfg };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
  return merged;
}

export function resetConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return { ...DEFAULT_CONFIG };
}

export function getEffectiveAudioKey(cfg) {
  if (cfg.audioKey && cfg.audioKey.trim()) return cfg.audioKey.trim();
  if (cfg.llmProvider === 'siliconflow' && cfg.llmKey && cfg.llmKey.trim()) {
    return cfg.llmKey.trim();
  }
  return '';
}

export function hasCloudLlm(cfg) {
  return Boolean((cfg.proxyUrl && cfg.proxyUrl.trim()) || (cfg.llmKey && cfg.llmKey.trim()));
}

export function resolveSttMode(cfg) {
  if (cfg.sttProvider !== 'auto') return cfg.sttProvider;
  if (cfg.proxyUrl && cfg.proxyUrl.trim()) return 'siliconflow';
  if (getEffectiveAudioKey(cfg)) return 'siliconflow';
  if (cfg.groqKey && cfg.groqKey.trim()) return 'groq';
  return 'webspeech';
}
