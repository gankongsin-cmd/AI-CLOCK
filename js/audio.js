import { getSiliconFlowBaseUrl, getSiliconFlowKey } from './config.js?v=20261210j';
import { getCosyVoiceEmotionPrompt } from './personalities.js?v=20261210j';
import { buildTtsCacheKey, createTtsCache } from './tts-cache.js?v=20261210j';

const TTS_TIMEOUT_MS = 16000;
const CLOUD_QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 min circuit breaker on 402/401/403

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

function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/\[remember[:：][^\]]+\]/gi, '')
    .replace(/\[[a-z_]+\]/gi, '')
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

export function formatCosyVoiceInput(text, emotion = 'normal', modelName = '', personalityPreset = 'genki') {
  if (!/CosyVoice2/i.test(modelName)) return text;
  const prompt = getCosyVoiceEmotionPrompt(emotion, personalityPreset);
  return `${prompt}<|endofprompt|>${text}`;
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

export function buildSiliconFlowTtsSpec(text, cfg, emotion = 'normal') {
  const effectiveVoice =
    cfg.ttsVoice === 'custom'
      ? (cfg.ttsCustomVoice || 'FunAudioLLM/CosyVoice2-0.5B:claire').trim()
      : cfg.ttsVoice || 'FunAudioLLM/CosyVoice2-0.5B:claire';

  const modelName = resolveSiliconFlowModel(effectiveVoice);
  const styledInput = formatCosyVoiceInput(text, emotion, modelName, cfg.personalityPreset);
  const speed = Number(cfg.ttsSpeed) || 1.08;
  const cacheKey = buildTtsCacheKey({
    model: modelName,
    voice: effectiveVoice,
    speed,
    input: styledInput,
  });
  return { effectiveVoice, modelName, styledInput, speed, cacheKey };
}

export function createAudioEngine({ cache } = {}) {
  const ttsCache = cache || createTtsCache();
  let audioCtx = null;
  let activeSource = null;
  let activeFinish = null;
  let speakSeq = 0;
  let lipRafId = null;
  let simTimerId = null;
  let speechWatchdogId = null;
  let muted = false;
  let speaking = false;
  let cloudTtsBlockedUntil = 0;

  if ('speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.getVoices();
    };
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
    if (typeof onMouth === 'function') {
      onMouth(0);
    }
  }

  function stop(onMouth) {
    speakSeq += 1;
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
        window.speechSynthesis.cancel();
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
        stream: false,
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

  async function playArrayBufferWithLipSync(arrayBuffer, onMouth, mySeq) {
    await unlock();
    if (mySeq !== speakSeq) return;
    if (!audioCtx) throw new Error('AudioContext 不可用');

    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    if (mySeq !== speakSeq) return;

    return new Promise((resolve) => {
      const source = audioCtx.createBufferSource();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;

      source.buffer = audioBuffer;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      activeSource = source;

      const data = new Uint8Array(analyser.fftSize);
      let lastFrame = 0;
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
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
      const maxMs = Math.max(2500, Math.ceil(audioBuffer.duration * 1000) + 1800);
      speechWatchdogId = setTimeout(finish, maxMs);

      lipRafId = requestAnimationFrame(updateLip);
      source.start(0);
    });
  }

  function speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion = 'normal') {
    return new Promise((resolve) => {
      if (mySeq !== speakSeq || !('speechSynthesis' in window)) {
        resolve();
        return;
      }

      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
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
      window.speechSynthesis.speak(utter);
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
    if (typeof onStart === 'function') onStart();

    let source = 'none';

    try {
      let playedCloud = false;
      const inCooldown = !bypassCooldown && Date.now() < cloudTtsBlockedUntil;

      if (cfg.ttsProvider === 'siliconflow') {
        const spec = buildSiliconFlowTtsSpec(text, cfg, emotion);

        // 1) Cache-first for repeatable lines (body taps, wake greeting): 0 quota, instant, works even offline/in cooldown
        if (cacheable && !bypassCooldown) {
          try {
            const cachedBuf = await ttsCache.get(spec.cacheKey);
            if (mySeq !== speakSeq) return { source: 'none' };
            if (cachedBuf && cachedBuf.byteLength > 256) {
              await playArrayBufferWithLipSync(cachedBuf, onMouth, mySeq);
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
                // Save pristine copy in background without blocking playback start
                ttsCache.set(spec.cacheKey, buf, { text }).catch(() => {});
              }
              await playArrayBufferWithLipSync(buf, onMouth, mySeq);
              playedCloud = true;
              source = 'cloud';
            }
          } catch (err) {
            if (mySeq !== speakSeq) return { source: 'none' };
            console.warn('[TTS] SiliconFlow TTS failed, falling back to browser cute TTS:', err);

            const status = Number(err?.status) || 0;
            const msg = String(err?.message || '');
            const isQuota = status === 402 || /402|insufficient|quota|balance/i.test(msg);
            const isAuth = status === 401 || status === 403 || /401|403|invalid.*key|unauthorized/i.test(msg);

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
        }
      }

      if (!playedCloud && mySeq === speakSeq && (!muted || ignoreMute)) {
        await speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion);
        source = 'browser';
      }
    } finally {
      if (mySeq === speakSeq) {
        speaking = false;
        stopLipLoops(onMouth);
      }
      if (typeof onEnd === 'function') onEnd();
    }

    return { source };
  }

  return {
    unlock,
    speak,
    stop,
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
