import { getSiliconFlowBaseUrl, getSiliconFlowKey } from './config.js';
import { getCosyVoiceEmotionPrompt } from './personalities.js';
import { buildTtsCacheKey, createTtsCache } from './tts-cache.js';
import { createAlarmAudioStore, isCustomAlarmTrackUrl, normalizeTrackUrl } from './alarm-audio-store.js';

const TTS_TIMEOUT_MS = 16000;
const CLOUD_QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 min circuit breaker on 402/401/403
// Strict concurrency=1 avoids SiliconFlow per-key GPU queue contention that delays Chunk #1
const MAX_CONCURRENT_TTS_FETCH = 1;

// Prosody modulation for zero-key browser SpeechSynthesis fallback
const BROWSER_EMOTION_PROSODY = {
  happy: { rateDelta: 0.05, pitchDelta: 0.08 },
  shy: { rateDelta: -0.04, pitchDelta: 0.06 },
  surprised: { rateDelta: 0.08, pitchDelta: 0.14 },
  thinking: { rateDelta: -0.06, pitchDelta: -0.02 },
  sleepy: { rateDelta: -0.15, pitchDelta: -0.1 },
  sad: { rateDelta: -0.1, pitchDelta: -0.08 },
  jealous: { rateDelta: -0.07, pitchDelta: -0.05 },
  normal: { rateDelta: 0, pitchDelta: 0 },
};

function createHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function fetchWithTimeout(url, options = {}, timeoutMs = TTS_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .catch((err) => {
      if (err && err.name === 'AbortError') {
        throw new Error('语音合成请求超时');
      }
      throw err;
    })
    .finally(() => clearTimeout(timer));
}

const TTS_STAGE_DIR_RE = /[（(][^）()]{0,18}(?:语气|轻声|小声|微笑|笑声|笑|叹气|眨眼|害羞|撒娇|开心|生气|吃醋|困|低声|动作|情绪|点头|摇头|脸红|俏皮|温柔|傲娇)[^）()]{0,12}[）)]/gi;

export function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/[\[【]remember[:：][^\]】]*(?:[\]】]|$)/gi, '')
    .replace(/<\|[^|>]+\|>/g, '')
    .replace(/\[[a-z_\s:-]{1,24}\]/gi, '')
    .replace(/【[^】]{1,20}】/g, '')
    .replace(TTS_STAGE_DIR_RE, '')
    .replace(/[*_`~#<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveSiliconFlowModel(voiceId) {
  const v = String(voiceId || '').trim();
  // SiliconFlow cloned voices use URI format "speech:<name>:<uid>:<hash>" and must still target CosyVoice2
  if (v && !v.startsWith('speech:') && v.includes('/') && v.includes(':')) {
    return v.split(':')[0];
  }
  return 'FunAudioLLM/CosyVoice2-0.5B';
}

const TAIL_SILENCE_PAD_SEC = 0.18; // Prevents Chrome/Android audio buffer from chopping the final ~100ms on onended

export function formatCosyVoiceInput(
  text,
  emotion = 'normal',
  modelName = '',
  personalityPreset = 'genki',
  { emotionPromptEnabled = true } = {}
) {
  if (!/CosyVoice2/i.test(modelName)) return text;
  // Replace bare trailing '~' (which often truncates soft particles like 呀/呢) and append gentle '……'
  // so CosyVoice2 fully releases the final vowel instead of cutting off mid-syllable.
  let safeText = String(text || '').replace(/[~～]+$/g, '').trim();
  if (safeText && !/[…]{1,2}$|\.\.\.$/.test(safeText)) {
    safeText = `${safeText}……`;
  }
  if (!emotionPromptEnabled) {
    return safeText;
  }
  const prompt = getCosyVoiceEmotionPrompt(emotion, personalityPreset);
  if (!prompt) {
    return safeText;
  }
  return `${prompt}<|endofprompt|>${safeText}`;
}

export async function uploadSiliconFlowVoice({ file, customName, text, cfg }) {
  const apiKey = getSiliconFlowKey(cfg);
  if (!apiKey) {
    throw new Error('请先在上方填写硅基流动 API Key');
  }
  if (!file) {
    throw new Error('请先选择一个 5~15 秒的参考音频文件（MP3 / WAV / M4A）');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('音频文件不能超过 10MB（建议截取 5~15 秒清晰人声）');
  }
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('请填写这段参考音频里实际念出的台词文字');
  }
  const safeName =
    String(customName || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 32) || `airi_${Date.now().toString(36)}`;

  const form = new FormData();
  form.append('model', 'FunAudioLLM/CosyVoice2-0.5B');
  form.append('customName', safeName);
  form.append('text', cleanText);
  form.append('file', file, file.name || 'reference.mp3');

  const url = `${getSiliconFlowBaseUrl(cfg)}/v1/uploads/audio/voice`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    },
    30000
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw createHttpError(`上传克隆失败 (${res.status}) ${errText.slice(0, 100)}`, res.status);
  }
  const data = await res.json();
  if (!data?.uri) {
    throw new Error('接口未返回音色 URI');
  }
  return { uri: data.uri, customName: safeName };
}

function scoreChineseCuteVoice(voice) {
  const name = (voice.name || '').toLowerCase();
  const lang = (voice.lang || '').toLowerCase();
  if (!lang.startsWith('zh') && !name.includes('chinese') && !name.includes('mandarin')) {
    return -1;
  }
  let score = 10;
  if (lang === 'zh-cn' || lang === 'zh_cn') score += 20;
  if (name.includes('xiaoyi') || name.includes('晓伊')) score += 60;
  if (name.includes('xiaoxiao') || name.includes('晓晓')) score += 52;
  if (name.includes('yaoyao') || name.includes('瑶瑶')) score += 45;
  if (name.includes('meijia') || name.includes('美佳')) score += 40;
  if (name.includes('tingting') || name.includes('婷婷')) score += 35;
  if (name.includes('huihui') || name.includes('慧慧')) score += 30;
  if (name.includes('google') && name.includes('普通话')) score += 32;
  if (name.includes('natural') || name.includes('online')) score += 18;
  if (name.includes('female') || name.includes('女')) score += 15;
  if (name.includes('yunxi') || name.includes('yunjian') || name.includes('kangkang') || name.includes('male')) {
    score -= 35;
  }
  return score;
}

function pickBestChineseVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  let best = null;
  let bestScore = -1;
  for (const v of voices) {
    const s = scoreChineseCuteVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

export function listBrowserVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const raw = window.speechSynthesis.getVoices() || [];
  const seen = new Set();
  const items = [];
  for (const v of raw) {
    const uri = String(v.voiceURI || v.name || '').trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    const name = String(v.name || uri).trim();
    const lang = String(v.lang || '').trim();
    const score = scoreChineseCuteVoice(v);
    const isChinese =
      lang.toLowerCase().startsWith('zh') || /chinese|mandarin|cantonese|普通话|中文|粤语/i.test(name);
    const localTag = v.localService ? '本地' : '在线';
    items.push({
      uri,
      name,
      lang,
      localService: Boolean(v.localService),
      isChinese,
      score,
      label: `${name}${lang ? ` [${lang}]` : ''} · ${localTag}`,
    });
  }
  items.sort((a, b) => {
    if (a.isChinese !== b.isChinese) return a.isChinese ? -1 : 1;
    if (a.isChinese && b.isChinese && a.score !== b.score) return b.score - a.score;
    return a.name.localeCompare(b.name);
  });
  return items;
}

function resolveDinoBrowserVoice(preferredUri = '') {
  if (!('speechSynthesis' in window)) return null;
  const target = String(preferredUri || '').trim();
  if (target) {
    const voices = window.speechSynthesis.getVoices() || [];
    const exact = voices.find((v) => v.voiceURI === target || v.name === target);
    if (exact) return exact;
  }
  return pickBestChineseVoice();
}

export function buildSiliconFlowTtsSpec(text, cfg, emotion = 'normal') {
  const effectiveVoice =
    cfg.ttsVoice === 'custom'
      ? (cfg.ttsCustomVoice || 'FunAudioLLM/CosyVoice2-0.5B:claire').trim()
      : cfg.ttsVoice || 'FunAudioLLM/CosyVoice2-0.5B:claire';

  const modelName = resolveSiliconFlowModel(effectiveVoice);
  const isCosy2 = /CosyVoice2/i.test(modelName);
  const styledInput = formatCosyVoiceInput(text, emotion, modelName, cfg.personalityPreset, {
    emotionPromptEnabled: cfg?.ttsEmotionPromptEnabled !== false,
  });
  const userSpeed = Math.min(1.4, Math.max(0.8, Number(cfg.ttsSpeed) || 1.0));
  // SiliconFlow CosyVoice2 server-side time-stretching (speed != 1.0) clips the trailing vowel;
  // always request native speed=1.0 from CosyVoice2 and apply userSpeed cleanly in Web Audio!
  const apiSpeed = isCosy2 ? 1.0 : userSpeed;
  const playbackRate = isCosy2 ? userSpeed : 1.0;
  const cacheKey = buildTtsCacheKey({
    model: modelName,
    voice: effectiveVoice,
    speed: apiSpeed,
    input: styledInput,
  });
  return { effectiveVoice, modelName, styledInput, speed: apiSpeed, playbackRate, cacheKey };
}

export function createAudioEngine({ cache, alarmStore, onDuckChange } = {}) {
  const ttsCache = cache || createTtsCache();
  const alarmAudioStore = alarmStore || createAlarmAudioStore();
  let audioCtx = null;
  let activeSource = null;
  let activeFinish = null;
  let activeChimeNodes = [];
  let activeChimeTimer = null;
  let activeChimeFinish = null;
  let activeAlarmAudio = null;
  let activeAlarmObjectUrl = null;
  let activeAlarmTimer = null;
  let activeAlarmFadeTimer = null;
  let activeAlarmFinish = null;
  let speakSeq = 0;
  let lipRafId = null;
  let simTimerId = null;
  let speechWatchdogId = null;
  let speechStartTimerId = null;
  let muted = false;
  let speaking = false;
  let duckCount = 0;
  let cloudTtsBlockedUntil = 0;
  let warmingFiller = false;
  const voicesChangedListeners = new Set();

  function notifyDuck(active) {
    const prev = duckCount > 0;
    duckCount = Math.max(0, duckCount + (active ? 1 : -1));
    const next = duckCount > 0;
    if (prev !== next && typeof onDuckChange === 'function') {
      try {
        onDuckChange(next);
      } catch {
        // Ignore callback errors
      }
    }
  }

  if ('speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
    const notifyVoices = () => {
      const list = listBrowserVoices();
      for (const cb of voicesChangedListeners) {
        try {
          cb(list);
        } catch {
          // Ignore listener errors
        }
      }
    };
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', notifyVoices);
    } else {
      window.speechSynthesis.onvoiceschanged = notifyVoices;
    }
  }

  async function unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        try {
          await audioCtx.resume();
        } catch {
          // Ignore resume errors before user gesture
        }
      }
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  }

  function stopChime() {
    if (activeChimeTimer) {
      clearTimeout(activeChimeTimer);
      activeChimeTimer = null;
    }
    for (const node of activeChimeNodes) {
      try {
        node.stop();
      } catch {
        // Ignore already stopped oscillator
      }
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    activeChimeNodes = [];
    const finish = activeChimeFinish;
    activeChimeFinish = null;
    if (typeof finish === 'function') {
      finish();
    }
  }

  function stopCustomAlarm() {
    if (activeAlarmTimer) {
      clearTimeout(activeAlarmTimer);
      activeAlarmTimer = null;
    }
    if (activeAlarmFadeTimer) {
      clearInterval(activeAlarmFadeTimer);
      activeAlarmFadeTimer = null;
    }
    const el = activeAlarmAudio;
    activeAlarmAudio = null;
    if (el) {
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.currentTime = 0;
      } catch {
        // Ignore teardown errors on HTMLAudioElement
      }
    }
    const objUrl = activeAlarmObjectUrl;
    activeAlarmObjectUrl = null;
    if (objUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // Ignore
      }
    }
    const finish = activeAlarmFinish;
    activeAlarmFinish = null;
    if (typeof finish === 'function') {
      finish();
    }
  }

  function stopLipLoops(onMouth) {
    if (lipRafId) {
      cancelAnimationFrame(lipRafId);
      lipRafId = null;
    }
    if (simTimerId) {
      clearInterval(simTimerId);
      simTimerId = null;
    }
    if (speechWatchdogId) {
      clearTimeout(speechWatchdogId);
      speechWatchdogId = null;
    }
    if (speechStartTimerId) {
      clearTimeout(speechStartTimerId);
      speechStartTimerId = null;
    }
    if (typeof onMouth === 'function') {
      onMouth(0);
    }
  }

  function stop(onMouth) {
    speakSeq += 1;
    stopChime();
    stopCustomAlarm();
    stopLipLoops(onMouth);

    if (activeSource) {
      try {
        activeSource.onended = null;
        activeSource.stop();
        activeSource.disconnect();
      } catch {
        // Ignore already stopped source
      }
      activeSource = null;
    }
    if ('speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // Ignore
      }
    }

    const pendingFinish = activeFinish;
    activeFinish = null;
    speaking = false;
    if (typeof pendingFinish === 'function') {
      pendingFinish();
    }
  }

  async function fetchSiliconFlowTtsAudio(spec, cfg) {
    const apiKey = getSiliconFlowKey(cfg);
    if (!apiKey) return null;

    const res = await fetchWithTimeout(`${getSiliconFlowBaseUrl(cfg)}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: spec.modelName,
        input: spec.styledInput,
        voice: spec.effectiveVoice,
        response_format: 'mp3',
        sample_rate: 32000,
        stream: true,
        speed: spec.speed,
        gain: 0.0,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw createHttpError(`硅基流动语音失败 (${res.status}) ${errBody.slice(0, 80)}`, res.status);
    }
    return await res.arrayBuffer();
  }

  function handleCloudTtsFailure(err, onFallbackNotice) {
    console.warn('[TTS] SiliconFlow TTS failed, falling back to browser cute TTS:', err);

    const status = Number(err?.status) || 0;
    const msg = String(err?.message || '');
    const isQuota = status === 402 || /402|insufficient|quota|balance/i.test(msg);
    const isAuth = status === 401 || status === 403 || /401|403|invalid.*(key|token)|unauthorized/i.test(msg);

    let notice = '云端语音暂不可用，已自动切回浏览器兜底女声';
    if (isQuota) {
      cloudTtsBlockedUntil = Date.now() + CLOUD_QUOTA_COOLDOWN_MS;
      notice = '硅基流动余额不足，已自动切回浏览器兜底女声';
    } else if (isAuth) {
      cloudTtsBlockedUntil = Date.now() + CLOUD_QUOTA_COOLDOWN_MS;
      notice = '硅基流动密钥无效，已自动切回浏览器兜底女声';
    }

    if (typeof onFallbackNotice === 'function') {
      onFallbackNotice(notice);
    }
  }

  function padAndSmoothAudioBuffer(ctx, rawBuffer) {
    const channels = rawBuffer.numberOfChannels;
    const sr = rawBuffer.sampleRate;
    const origLen = rawBuffer.length;
    const padSamples = Math.round(sr * TAIL_SILENCE_PAD_SEC);
    const padded = ctx.createBuffer(channels, origLen + padSamples, sr);
    const fadeSamples = Math.min(origLen, Math.round(sr * 0.025));
    const tailCheckSamples = Math.min(origLen, Math.round(sr * 0.02));

    for (let ch = 0; ch < channels; ch++) {
      const src = rawBuffer.getChannelData(ch);
      const dst = padded.getChannelData(ch);
      dst.set(src, 0);

      // Soft cosine fade-out on the last 25ms ONLY if audio ends abruptly at high energy
      let sumSq = 0;
      for (let i = origLen - tailCheckSamples; i < origLen; i++) {
        sumSq += src[i] * src[i];
      }
      const tailRms = Math.sqrt(sumSq / Math.max(1, tailCheckSamples));
      if (tailRms > 0.02 && fadeSamples > 1) {
        const start = origLen - fadeSamples;
        for (let i = 0; i < fadeSamples; i++) {
          const gain = 0.5 * (1 + Math.cos((Math.PI * i) / fadeSamples));
          dst[start + i] *= gain;
        }
      }
    }
    return padded;
  }

  async function playArrayBufferWithLipSync(arrayBuffer, onMouth, mySeq, playbackRate = 1.0) {
    await unlock();
    if (mySeq !== speakSeq) return;
    if (!audioCtx) throw new Error('AudioContext 不可用');

    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    if (mySeq !== speakSeq) return;
    const audioBuffer = padAndSmoothAudioBuffer(audioCtx, decoded);
    const rate = Math.min(1.4, Math.max(0.8, Number(playbackRate) || 1.0));

    return new Promise((resolve) => {
      const source = audioCtx.createBufferSource();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;

      source.buffer = audioBuffer;
      source.playbackRate.value = rate;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      activeSource = source;

      const data = new Uint8Array(analyser.fftSize);
      let lastFrame = 0;
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        notifyDuck(false);
        if (activeFinish === finish) activeFinish = null;
        stopLipLoops(onMouth);
        if (activeSource === source) {
          try {
            source.onended = null;
            source.disconnect();
            analyser.disconnect();
          } catch {
            // Ignore
          }
          activeSource = null;
        }
        resolve();
      };

      activeFinish = finish;

      const updateLip = (ts) => {
        if (settled || activeSource !== source) return;
        if (ts - lastFrame >= 36) {
          lastFrame = ts;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const mouth = Math.min(1, Math.max(0, (rms - 0.015) * 6.2));
          if (typeof onMouth === 'function') onMouth(mouth);
        }
        lipRafId = requestAnimationFrame(updateLip);
      };

      source.onended = finish;
      const maxMs = Math.max(2500, Math.ceil((audioBuffer.duration / rate) * 1000) + 1800);
      speechWatchdogId = setTimeout(finish, maxMs);

      lipRafId = requestAnimationFrame(updateLip);
      source.start(0);
    });
  }

  // Android Chrome silently drops utterances when speechSynthesis.speak() runs synchronously
  // right after speechSynthesis.cancel(); only cancel when active and yield 65ms before speaking.
  function startBrowserUtteranceSafely(utter, isStale) {
    const synth = window.speechSynthesis;
    if (!synth || isStale()) return;
    const wasBusy = Boolean(synth.speaking || synth.pending);
    if (wasBusy) {
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
      if (speechStartTimerId) {
        clearTimeout(speechStartTimerId);
      }
      speechStartTimerId = setTimeout(() => {
        speechStartTimerId = null;
        if (isStale()) return;
        try {
          synth.speak(utter);
        } catch {
          // Ignore
        }
      }, 65);
    } else {
      synth.speak(utter);
    }
  }

  function speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion = 'normal') {
    return new Promise((resolve) => {
      if (mySeq !== speakSeq || !('speechSynthesis' in window)) {
        resolve();
        return;
      }

      const mod = BROWSER_EMOTION_PROSODY[emotion] || BROWSER_EMOTION_PROSODY.normal;
      const baseRate = Number(cfg.ttsSpeed) || 1.08;
      const basePitch = Number(cfg.ttsPitch) || 1.22;

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      utter.rate = Math.min(1.5, Math.max(0.72, baseRate + mod.rateDelta));
      utter.pitch = Math.min(1.65, Math.max(0.85, basePitch + mod.pitchDelta));
      utter.volume = 1.0;

      const voice = pickBestChineseVoice();
      if (voice) utter.voice = voice;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        notifyDuck(false);
        if (activeFinish === finish) activeFinish = null;
        stopLipLoops(onMouth);
        resolve();
      };

      activeFinish = finish;

      let phase = 0;
      const startSimLip = () => {
        if (settled) return;
        if (simTimerId) {
          clearInterval(simTimerId);
          simTimerId = null;
        }
        simTimerId = setInterval(() => {
          if (settled) return;
          phase += 0.65;
          const wave = 0.42 + 0.36 * Math.sin(phase) + 0.22 * Math.sin(phase * 2.3);
          if (typeof onMouth === 'function') onMouth(Math.max(0.08, Math.min(0.92, wave)));
        }, 65);
      };

      utter.onstart = startSimLip;
      utter.onend = finish;
      utter.onerror = finish;

      const estMs = Math.max(3500, text.length * 360 + 2500);
      speechWatchdogId = setTimeout(finish, estMs);

      startSimLip();
      startBrowserUtteranceSafely(utter, () => settled || mySeq !== speakSeq);
    });
  }

  async function speak(
    rawText,
    cfg,
    {
      emotion = 'normal',
      onMouth,
      onStart,
      onEnd,
      onFallbackNotice,
      ignoreMute = false,
      bypassCooldown = false,
      cacheable = false,
    } = {}
  ) {
    const text = cleanTextForSpeech(rawText);
    if (!text) return { source: 'none' };

    stop(onMouth);

    if (muted && !ignoreMute) {
      return { source: 'none' };
    }

    const mySeq = ++speakSeq;
    speaking = true;
    notifyDuck(true);
    if (typeof onStart === 'function') onStart();

    let source = 'none';
    let sentInput = text;

    try {
      let playedCloud = false;
      const inCooldown = !bypassCooldown && Date.now() < cloudTtsBlockedUntil;

      if (cfg.ttsProvider === 'siliconflow') {
        const spec = buildSiliconFlowTtsSpec(text, cfg, emotion);
        sentInput = spec.styledInput;

        // 1) Cache-first for repeatable lines (body taps, wake greeting): 0 quota, instant, works even offline/in cooldown
        if (cacheable && !bypassCooldown) {
          try {
            const cachedBuf = await ttsCache.get(spec.cacheKey);
            if (mySeq !== speakSeq) return { source: 'none' };
            if (cachedBuf && cachedBuf.byteLength > 256) {
              await playArrayBufferWithLipSync(cachedBuf, onMouth, mySeq, spec.playbackRate);
              playedCloud = true;
              source = 'cache';
            }
          } catch (cacheErr) {
            console.warn('[TTS] Cached audio replay failed, falling back:', cacheErr);
          }
        }

        // 2) Cloud synthesis on cache miss (when not in quota/auth cooldown)
        if (!playedCloud && !inCooldown) {
          try {
            const buf = await fetchSiliconFlowTtsAudio(spec, cfg);
            if (mySeq !== speakSeq) return { source: 'none' };
            if (buf && buf.byteLength > 256) {
              cloudTtsBlockedUntil = 0;
              if (cacheable) {
                ttsCache.set(spec.cacheKey, buf, { text }).catch(() => {});
              }
              await playArrayBufferWithLipSync(buf, onMouth, mySeq, spec.playbackRate);
              playedCloud = true;
              source = 'cloud';
            }
          } catch (err) {
            if (mySeq !== speakSeq) return { source: 'none' };
            handleCloudTtsFailure(err, onFallbackNotice);
          }
        }
      }

      if (!playedCloud && mySeq === speakSeq && (!muted || ignoreMute)) {
        sentInput = text;
        await speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion);
        source = 'browser';
      }
    } finally {
      notifyDuck(false);
      if (mySeq === speakSeq) {
        speaking = false;
        stopLipLoops(onMouth);
      }
      if (typeof onEnd === 'function') onEnd();
    }

    return { source, sentInput };
  }

  async function playChime(kind = 'hourly', { ignoreMute = false } = {}) {
    if (muted && !ignoreMute) return;
    await unlock();
    if (!audioCtx || (muted && !ignoreMute)) return;

    stopChime();

    const now = audioCtx.currentTime;
    // Gentle bell-like harmonic chime synthesized natively (0 external audio files)
    let notes;
    let totalMs;
    if (kind === 'alarm') {
      // Bright cheerful one-time alarm melody (~1.45s)
      notes = [
        { freq: 880, start: 0.0, dur: 0.24, gain: 0.16 },
        { freq: 1108.73, start: 0.16, dur: 0.24, gain: 0.16 },
        { freq: 1318.51, start: 0.32, dur: 0.34, gain: 0.18 },
        { freq: 880, start: 0.72, dur: 0.24, gain: 0.16 },
        { freq: 1108.73, start: 0.88, dur: 0.24, gain: 0.16 },
        { freq: 1318.51, start: 1.04, dur: 0.45, gain: 0.19 },
      ];
      totalMs = 1520;
    } else if (kind === 'fortune') {
      // Wooden omikuji rattle + bright sparkling reveal chord (~1.05s)
      notes = [
        { freq: 440, start: 0.0, dur: 0.08, gain: 0.12 },
        { freq: 523.25, start: 0.1, dur: 0.08, gain: 0.12 },
        { freq: 440, start: 0.2, dur: 0.08, gain: 0.12 },
        { freq: 587.33, start: 0.3, dur: 0.09, gain: 0.13 },
        { freq: 783.99, start: 0.48, dur: 0.26, gain: 0.15 },
        { freq: 1046.5, start: 0.58, dur: 0.32, gain: 0.16 },
        { freq: 1318.51, start: 0.68, dur: 0.38, gain: 0.17 },
      ];
      totalMs = 1080;
    } else if (kind === 'pomodoro') {
      // Upbeat 4-note focus-complete fanfare (~1.05s)
      notes = [
        { freq: 523.25, start: 0.0, dur: 0.2, gain: 0.14 },
        { freq: 659.25, start: 0.14, dur: 0.2, gain: 0.15 },
        { freq: 783.99, start: 0.28, dur: 0.24, gain: 0.16 },
        { freq: 1046.5, start: 0.44, dur: 0.54, gain: 0.18 },
      ];
      totalMs = 1040;
    } else if (kind === 'timer') {
      notes = [
        { freq: 880, start: 0, dur: 0.38, gain: 0.14 },
        { freq: 1174.66, start: 0.18, dur: 0.42, gain: 0.14 },
        { freq: 1318.51, start: 0.36, dur: 0.55, gain: 0.16 },
      ];
      totalMs = 920;
    } else {
      notes = [
        { freq: 783.99, start: 0, dur: 0.42, gain: 0.11 },
        { freq: 1046.5, start: 0.22, dur: 0.56, gain: 0.13 },
      ];
      totalMs = 780;
    }

    const spawnedOscs = [];
    for (const n of notes) {
      try {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        g.gain.setValueAtTime(0.0001, now + n.start);
        g.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
        osc.connect(g);
        g.connect(audioCtx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.03);
        spawnedOscs.push(osc);
      } catch {
        // Ignore WebAudio scheduling issues
      }
    }
    activeChimeNodes = spawnedOscs;

    notifyDuck(true);
    try {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          if (activeChimeFinish === finish) activeChimeFinish = null;
          if (activeChimeTimer) {
            clearTimeout(activeChimeTimer);
            activeChimeTimer = null;
          }
          activeChimeNodes = [];
          resolve();
        };
        activeChimeFinish = finish;
        activeChimeTimer = setTimeout(finish, totalMs);
      });
    } finally {
      notifyDuck(false);
    }
  }

  /**
   * Streams selected repo alarm audio (offline IndexedDB Blob first, direct URL fallback)
   * via HTMLAudioElement (zero decodeAudioData RAM spike on 2GB tablets), with smooth
   * fade-in/fade-out and automatic fallback to synthetic chime.
   */
  async function playAlarmRingtone(
    cfg,
    { ignoreMute = false, url = '', maxSecOverride = null, fallbackChimeKind = 'alarm' } = {}
  ) {
    if (muted && !ignoreMute) return { source: 'none' };
    const targetUrl = normalizeTrackUrl(url || cfg?.alarmSound);
    if (!isCustomAlarmTrackUrl(targetUrl)) {
      await playChime(fallbackChimeKind, { ignoreMute });
      return { source: 'synth' };
    }

    stopChime();
    stopCustomAlarm();

    const mySeq = speakSeq;
    const rawSec = maxSecOverride !== null ? Number(maxSecOverride) : Number(cfg?.alarmRingSec);
    const maxSec = Number.isFinite(rawSec) ? Math.max(3, Math.min(60, Math.round(rawSec))) : 10;

    let resolved = { src: targetUrl, isObjectUrl: false, fromCache: false, url: targetUrl };
    try {
      const candidate = await alarmAudioStore.resolvePlayableSource(targetUrl, { warmInBackground: true });
      if (candidate?.src) resolved = candidate;
    } catch {
      // Fall back to direct targetUrl
    }

    if (mySeq !== speakSeq || (muted && !ignoreMute)) {
      if (resolved.isObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(resolved.src);
        } catch {
          // Ignore
        }
      }
      return { source: 'stopped' };
    }

    const el = new Audio(resolved.src);
    el.preload = 'auto';
    el.loop = false;
    try {
      el.volume = 0.15;
    } catch {
      // Ignore read-only volume on iOS Safari
    }

    let loadOrPlayFailed = false;
    let cancelled = false;
    notifyDuck(true);

    try {
      activeAlarmAudio = el;
      activeAlarmObjectUrl = resolved.isObjectUrl ? resolved.src : null;

      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (activeAlarmFinish === finish) activeAlarmFinish = null;
          if (activeAlarmTimer) {
            clearTimeout(activeAlarmTimer);
            activeAlarmTimer = null;
          }
          if (activeAlarmFadeTimer) {
            clearInterval(activeAlarmFadeTimer);
            activeAlarmFadeTimer = null;
          }
          if (activeAlarmAudio === el) {
            activeAlarmAudio = null;
          }
          try {
            el.onended = null;
            el.onerror = null;
            el.pause();
            el.currentTime = 0;
          } catch {
            // Ignore cleanup errors
          }
          if (resolved.isObjectUrl) {
            if (activeAlarmObjectUrl === resolved.src) activeAlarmObjectUrl = null;
            if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              try {
                URL.revokeObjectURL(resolved.src);
              } catch {
                // Ignore
              }
            }
          }
          resolve();
        };

        activeAlarmFinish = finish;
        el.onended = () => finish();
        el.onerror = () => {
          if (mySeq === speakSeq) loadOrPlayFailed = true;
          finish();
        };

        const startFadeOut = () => {
          if (settled || activeAlarmAudio !== el) return;
          if (activeAlarmFadeTimer) {
            clearInterval(activeAlarmFadeTimer);
            activeAlarmFadeTimer = null;
          }
          const fadeMs = 850;
          const stepMs = 50;
          const totalSteps = Math.max(1, Math.round(fadeMs / stepMs));
          const startVol = Number.isFinite(el.volume) ? el.volume : 1;
          let step = 0;
          activeAlarmFadeTimer = setInterval(() => {
            step += 1;
            const ratio = Math.max(0, 1 - step / totalSteps);
            try {
              el.volume = Math.max(0, Math.min(1, startVol * ratio));
            } catch {
              // Ignore
            }
            if (step >= totalSteps) {
              finish();
            }
          }, stepMs);
        };

        const startFadeInAndSchedule = () => {
          if (settled || activeAlarmAudio !== el) return;
          if (mySeq !== speakSeq || (muted && !ignoreMute)) {
            cancelled = true;
            finish();
            return;
          }

          // Smooth ~350ms fade-in so morning wake-up never startles harshly
          let inStep = 0;
          const inSteps = 7;
          activeAlarmFadeTimer = setInterval(() => {
            inStep += 1;
            const nextVol = Math.min(1, 0.15 + (0.85 * inStep) / inSteps);
            try {
              el.volume = nextVol;
            } catch {
              // Ignore
            }
            if (inStep >= inSteps && activeAlarmFadeTimer) {
              clearInterval(activeAlarmFadeTimer);
              activeAlarmFadeTimer = null;
            }
          }, 50);

          const fadeStartMs = Math.max(500, Math.round((maxSec - 0.9) * 1000));
          activeAlarmTimer = setTimeout(startFadeOut, fadeStartMs);
        };

        let playPromise;
        try {
          playPromise = el.play();
        } catch (syncErr) {
          console.warn('[Alarm] Custom alarm audio play() threw synchronously:', syncErr);
          loadOrPlayFailed = true;
          finish();
          return;
        }

        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(startFadeInAndSchedule).catch((err) => {
            if (mySeq !== speakSeq || (muted && !ignoreMute)) {
              cancelled = true;
            } else {
              console.warn('[Alarm] Custom alarm audio playback failed, falling back to chime:', err);
              loadOrPlayFailed = true;
            }
            finish();
          });
        } else {
          startFadeInAndSchedule();
        }
      });
    } finally {
      notifyDuck(false);
    }

    if (cancelled || mySeq !== speakSeq || (muted && !ignoreMute)) {
      return { source: 'stopped' };
    }
    if (loadOrPlayFailed) {
      await playChime(fallbackChimeKind, { ignoreMute });
      return { source: 'synth-fallback', url: targetUrl };
    }
    return { source: resolved.fromCache ? 'cached_file' : 'custom_file', url: targetUrl };
  }

  /**
   * Instant zero-latency local pet voice for the Little Dinosaur sidekick.
   * Supports user-selected browser voice URI, custom speed/pitch, and does not move the angel's mouth.
   */
  function speakDinoLocal(rawText, { cfg = null, onStart, onEnd, ignoreMute = false } = {}) {
    const text = cleanTextForSpeech(rawText);
    if (!text || (muted && !ignoreMute)) return Promise.resolve();

    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) {
        resolve();
        return;
      }

      stop();
      const mySeq = ++speakSeq;
      speaking = true;
      notifyDuck(true);
      if (typeof onStart === 'function') onStart();

      const rawSpeed = Number(cfg?.dinoSpeed);
      const rawPitch = Number(cfg?.dinoPitch);
      const speed = Number.isFinite(rawSpeed) ? Math.min(1.6, Math.max(0.7, rawSpeed)) : 1.15;
      const pitch = Number.isFinite(rawPitch) ? Math.min(2.0, Math.max(0.7, rawPitch)) : 1.48;

      const utter = new SpeechSynthesisUtterance(text);
      const voice = resolveDinoBrowserVoice(cfg?.dinoVoiceUri);
      utter.lang = voice?.lang || 'zh-CN';
      utter.rate = speed;
      utter.pitch = pitch;
      utter.volume = 1.0;
      if (voice) utter.voice = voice;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        notifyDuck(false);
        if (activeFinish === finish) activeFinish = null;
        if (speechWatchdogId) {
          clearTimeout(speechWatchdogId);
          speechWatchdogId = null;
        }
        if (speechStartTimerId) {
          clearTimeout(speechStartTimerId);
          speechStartTimerId = null;
        }
        if (mySeq === speakSeq) {
          speaking = false;
        }
        if (typeof onEnd === 'function') onEnd();
        resolve();
      };

      activeFinish = finish;
      utter.onend = finish;
      utter.onerror = finish;

      const estMs = Math.max(3200, Math.round((text.length * 360) / Math.max(0.7, speed)) + 2200);
      speechWatchdogId = setTimeout(finish, estMs);

      startBrowserUtteranceSafely(utter, () => settled || mySeq !== speakSeq);
    });
  }

  /**
   * Plays Angel's cached CosyVoice2 callout (<15ms, 0 cloud wait).
   * On the very first cache miss, speaks instantly via browser cute voice (0ms wait)
   * and signals caller to warm-cache the real CosyVoice2 clip in the background.
   */
  async function speakCalloutInstant(rawText, cfg, { emotion = 'happy', onMouth } = {}) {
    const text = cleanTextForSpeech(rawText);
    if (!text || muted) return { source: 'none', needsWarmCache: false };

    stop(onMouth);
    const mySeq = ++speakSeq;
    speaking = true;
    notifyDuck(true);

    try {
      if (cfg.ttsProvider === 'siliconflow') {
        const spec = buildSiliconFlowTtsSpec(text, cfg, emotion);
        try {
          const cachedBuf = await ttsCache.get(spec.cacheKey);
          if (mySeq !== speakSeq) return { source: 'none', needsWarmCache: false };
          if (cachedBuf && cachedBuf.byteLength > 256) {
            await playArrayBufferWithLipSync(cachedBuf, onMouth, mySeq, spec.playbackRate);
            return { source: 'cache', needsWarmCache: false };
          }
        } catch {
          // Fall through to instant browser voice on cache read error
        }

        // Cache miss on first use: speak immediately with browser voice (0ms wait) and cache CosyVoice2 clip later
        if (mySeq === speakSeq && !muted) {
          await speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion);
        }
        return { source: 'browser-first', needsWarmCache: Boolean(getSiliconFlowKey(cfg)) };
      }

      if (mySeq === speakSeq && !muted) {
        await speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion);
      }
      return { source: 'browser', needsWarmCache: false };
    } finally {
      notifyDuck(false);
      if (mySeq === speakSeq) {
        speaking = false;
        stopLipLoops(onMouth);
      }
    }
  }

  /**
   * Pipelined streaming TTS playback queue:
   * Accepts sentences incrementally from DeepSeek stream, prefetches CosyVoice2 MP3s (concurrency=1),
   * and plays them back-to-back with real-time lip-sync.
   * When `startPaused: true`, background synthesis runs immediately WITHOUT interrupting foreground
   * playback (e.g., Angel callout + Little Dinosaur local voice), then plays with 0ms gap once
   * `releasePlayback()` is called!
   */
  function createSpeechPipeline(cfg, { onMouth, onFirstPlay, onFallbackNotice, startPaused = false } = {}) {
    let mySeq = 0;
    let released = !startPaused;
    let aborted = false;

    if (released) {
      stop(onMouth);
      mySeq = ++speakSeq;
    }

    const items = [];
    const fetchQueue = [];
    const traceSpoken = [];
    const traceSentInputs = [];
    const traceSources = [];
    let inFlightFetches = 0;
    let pumpPromise = null;
    let firstPlayFired = false;
    let noticeSent = false;
    let finishedInput = false;

    const isCancelled = () => aborted || (released && mySeq !== speakSeq);

    const emitFallbackOnce = (notice) => {
      if (noticeSent) return;
      noticeSent = true;
      if (typeof onFallbackNotice === 'function') onFallbackNotice(notice);
    };

    const runFetchQueue = () => {
      while (inFlightFetches < MAX_CONCURRENT_TTS_FETCH && fetchQueue.length > 0) {
        const job = fetchQueue.shift();
        inFlightFetches += 1;
        job()
          .catch(() => {})
          .finally(() => {
            inFlightFetches -= 1;
            runFetchQueue();
          });
      }
    };

    const startPump = () => {
      if (!released || pumpPromise || isCancelled()) return;
      notifyDuck(true);
      pumpPromise = (async () => {
        try {
          while (items.length > 0 && !isCancelled()) {
            const item = items.shift();
            if (muted) continue;
            const resolved = await item.readyPromise;
            if (isCancelled() || muted) break;

            if (!firstPlayFired) {
              firstPlayFired = true;
              speaking = true;
              if (typeof onFirstPlay === 'function') onFirstPlay(item.isFiller);
            }

            if (resolved?.buffer && resolved.buffer.byteLength > 256) {
              try {
                await playArrayBufferWithLipSync(resolved.buffer, onMouth, mySeq, item.playbackRate || 1.0);
              } catch (playErr) {
                console.warn('[TTS] Pipelined audio decode failed, falling back to browser TTS:', playErr);
                if (!item.isFiller && !isCancelled() && !muted) {
                  await speakBrowserCuteTts(item.text, cfg, onMouth, mySeq, item.emotion);
                }
              }
            } else if (!item.isFiller && !isCancelled() && !muted) {
              await speakBrowserCuteTts(item.text, cfg, onMouth, mySeq, item.emotion);
            }
          }
        } finally {
          notifyDuck(false);
          pumpPromise = null;
          if (released && items.length > 0 && !isCancelled() && !muted) {
            startPump();
          } else if (released && finishedInput && mySeq === speakSeq) {
            speaking = false;
            stopLipLoops(onMouth);
          }
        }
      })();
    };

    function releasePlayback() {
      if (aborted || released) return;
      released = true;
      stop(onMouth);
      mySeq = ++speakSeq;
      if (items.length > 0 && !muted) {
        startPump();
      }
    }

    async function tryEnqueueCachedFiller(fillerList = []) {
      if (muted || isCancelled() || cfg.ttsProvider !== 'siliconflow') return false;
      if (!Array.isArray(fillerList) || fillerList.length === 0) return false;

      const shuffled = [...fillerList].sort(() => Math.random() - 0.5);
      for (const f of shuffled) {
        const clean = cleanTextForSpeech(f.text);
        if (!clean) continue;
        const spec = buildSiliconFlowTtsSpec(clean, cfg, f.emotion || 'normal');
        try {
          const cachedBuf = await ttsCache.get(spec.cacheKey);
          if (isCancelled()) return false;
          if (cachedBuf && cachedBuf.byteLength > 256) {
            if (!firstPlayFired && items.length === 0) {
              items.push({
                text: clean,
                emotion: f.emotion || 'normal',
                playbackRate: spec.playbackRate,
                isFiller: true,
                readyPromise: Promise.resolve({ buffer: cachedBuf, source: 'cache' }),
              });
              startPump();
              return true;
            }
            return false;
          }
        } catch {
          // Ignore cache miss errors
        }
      }
      return false;
    }

    function enqueue(rawSentence, emotion = 'normal') {
      const text = cleanTextForSpeech(rawSentence);
      if (!text || muted || isCancelled()) return;

      const useCloud =
        cfg.ttsProvider === 'siliconflow' &&
        Boolean(getSiliconFlowKey(cfg)) &&
        Date.now() >= cloudTtsBlockedUntil;

      if (!useCloud) {
        traceSpoken.push(text);
        traceSentInputs.push(text);
        traceSources.push('browser');
        items.push({
          text,
          emotion,
          isFiller: false,
          readyPromise: Promise.resolve({ buffer: null, source: 'browser' }),
        });
        startPump();
        return;
      }

      const spec = buildSiliconFlowTtsSpec(text, cfg, emotion);
      traceSpoken.push(text);
      traceSentInputs.push(spec.styledInput);
      const sourceIdx = traceSources.push('siliconflow') - 1;
      let resolveReady;
      const readyPromise = new Promise((res) => {
        resolveReady = res;
      });

      items.push({ text, emotion, playbackRate: spec.playbackRate, isFiller: false, readyPromise });
      startPump();

      fetchQueue.push(async () => {
        if (isCancelled() || muted || Date.now() < cloudTtsBlockedUntil) {
          traceSources[sourceIdx] = 'browser';
          resolveReady({ buffer: null, source: 'browser' });
          return;
        }
        try {
          const buf = await fetchSiliconFlowTtsAudio(spec, cfg);
          if (buf && buf.byteLength > 256) {
            cloudTtsBlockedUntil = 0;
            traceSources[sourceIdx] = 'siliconflow';
            resolveReady({ buffer: buf, source: 'cloud' });
            return;
          }
          traceSources[sourceIdx] = 'browser';
          resolveReady({ buffer: null, source: 'browser' });
        } catch (err) {
          if (!isCancelled()) {
            handleCloudTtsFailure(err, emitFallbackOnce);
          }
          traceSources[sourceIdx] = 'browser';
          resolveReady({ buffer: null, source: 'browser' });
        }
      });
      runFetchQueue();
    }

    async function finish() {
      finishedInput = true;
      if (!released && !aborted) {
        releasePlayback();
      }
      while (pumpPromise || (items.length > 0 && !isCancelled() && !muted)) {
        if (!pumpPromise && items.length > 0) startPump();
        if (pumpPromise) await pumpPromise;
      }
      if (released && mySeq === speakSeq) {
        speaking = false;
        stopLipLoops(onMouth);
      }
    }

    return {
      tryEnqueueCachedFiller,
      enqueue,
      releasePlayback,
      finish,
      getTrace: () => ({
        spokenText: traceSpoken.join(' '),
        sentInput: traceSentInputs.join(' | '),
        ttsSource: Array.from(new Set(traceSources)).join('+'),
      }),
      abort: () => {
        aborted = true;
        if (released) stop(onMouth);
      },
    };
  }

  /**
   * Lazily warms ONE missing ultra-short (~14KB) filler clip in IndexedDB in the background
   * so future conversations get instant (<15ms) backchannel responses at 0 extra latency.
   */
  async function warmOneFillerClip(fillerList = [], cfg) {
    if (warmingFiller || cfg.ttsProvider !== 'siliconflow') return;
    if (!getSiliconFlowKey(cfg) || Date.now() < cloudTtsBlockedUntil) return;
    if (!Array.isArray(fillerList) || fillerList.length === 0) return;

    warmingFiller = true;
    try {
      for (const f of fillerList) {
        const clean = cleanTextForSpeech(f.text);
        if (!clean) continue;
        const spec = buildSiliconFlowTtsSpec(clean, cfg, f.emotion || 'normal');
        const existing = await ttsCache.get(spec.cacheKey);
        if (existing && existing.byteLength > 256) continue;

        const buf = await fetchSiliconFlowTtsAudio(spec, cfg);
        if (buf && buf.byteLength > 256) {
          await ttsCache.set(spec.cacheKey, buf, { text: clean });
        }
        // Warm at most 1 tiny clip per turn to be gentle on quota & bandwidth
        break;
      }
    } catch {
      // Best-effort background warmup; never disrupt user
    } finally {
      warmingFiller = false;
    }
  }

  return {
    unlock,
    playChime,
    playAlarmRingtone,
    stopCustomAlarm,
    isAlarmPlaying: () => Boolean(activeAlarmAudio),
    speak,
    speakDinoLocal,
    speakCalloutInstant,
    stop,
    createSpeechPipeline,
    warmOneFillerClip,
    getBrowserVoices: () => listBrowserVoices(),
    onVoicesChanged: (cb) => {
      if (typeof cb === 'function') voicesChangedListeners.add(cb);
      return () => voicesChangedListeners.delete(cb);
    },
    getCacheStats: () => ttsCache.getStats(),
    clearCache: () => ttsCache.clear(),
    resetCloudCooldown: () => {
      cloudTtsBlockedUntil = 0;
    },
    isCloudInCooldown: () => Date.now() < cloudTtsBlockedUntil,
    isSpeaking: () => speaking,
    isMuted: () => muted,
    setMuted: (v, onMouth) => {
      muted = Boolean(v);
      if (muted) stop(onMouth);
    },
  };
}
