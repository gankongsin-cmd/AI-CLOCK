import { getEffectiveAudioKey } from './config.js?v=20261210f';

const TTS_TIMEOUT_MS = 16000;
const AZURE_SDK_CDN =
  'https://cdn.jsdelivr.net/npm/microsoft-cognitiveservices-speech-sdk@1.42.0/distrib/browser/microsoft.cognitiveservices.speech.sdk.bundle-min.js';

let azureSdkLoadPromise = null;

// Emotion prompts for SiliconFlow CosyVoice2 (<|endofprompt|> inline style control)
const COSYVOICE_EMOTION_PROMPTS = {
  happy: '用非常开心、元气甜美的少女语气说：',
  shy: '用害羞脸红、轻声撒娇的少女语气说：',
  surprised: '用惊喜、惊讶又俏皮活泼的语气说：',
  thinking: '用认真思考、稍微放慢一点的轻柔语气说：',
  sleepy: '用困困的、软绵绵慢悠悠的撒娇语气说：',
  sad: '用有点委屈、软萌温柔安慰人的语气说：',
  normal: '用亲切温柔、轻快自然的少女语气说：',
};

// Verified Azure Speech SSML <mstts:express-as> styles per voice
const AZURE_VOICE_STYLE_MAP = {
  'zh-CN-XiaoyiNeural': {
    happy: { style: 'cheerful', degree: '1.35', pitch: '+4%', rateScale: 1.04 },
    shy: { style: 'embarrassed', degree: '1.25', pitch: '+3%', rateScale: 0.96 },
    surprised: { style: 'cheerful', degree: '1.6', pitch: '+9%', rateScale: 1.08 },
    thinking: { style: 'gentle', degree: '1.0', pitch: '+0%', rateScale: 0.94 },
    sleepy: { style: 'gentle', degree: '1.35', pitch: '-4%', rateScale: 0.88 },
    sad: { style: 'sad', degree: '1.25', pitch: '-4%', rateScale: 0.92 },
    normal: { style: 'affectionate', degree: '1.1', pitch: '+2%', rateScale: 1.0 },
  },
  'zh-CN-XiaoxiaoNeural': {
    happy: { style: 'cheerful', degree: '1.35', pitch: '+4%', rateScale: 1.04 },
    shy: { style: 'affectionate', degree: '1.4', pitch: '+3%', rateScale: 0.96 },
    surprised: { style: 'excited', degree: '1.4', pitch: '+8%', rateScale: 1.08 },
    thinking: { style: 'calm', degree: '1.0', pitch: '+0%', rateScale: 0.94 },
    sleepy: { style: 'gentle', degree: '1.35', pitch: '-4%', rateScale: 0.88 },
    sad: { style: 'sad', degree: '1.25', pitch: '-4%', rateScale: 0.92 },
    normal: { style: 'affectionate', degree: '1.1', pitch: '+2%', rateScale: 1.0 },
  },
  'zh-CN-XiaoshuangNeural': {
    happy: { style: 'cheerful', degree: '1.3', pitch: '+2%', rateScale: 1.04 },
    shy: { style: 'chat', degree: '1.0', pitch: '+1%', rateScale: 0.95 },
    surprised: { style: 'cheerful', degree: '1.5', pitch: '+6%', rateScale: 1.08 },
    thinking: { style: 'chat', degree: '1.0', pitch: '+0%', rateScale: 0.93 },
    sleepy: { style: 'chat', degree: '1.0', pitch: '-5%', rateScale: 0.86 },
    sad: { style: 'chat', degree: '1.0', pitch: '-5%', rateScale: 0.9 },
    normal: { style: 'chat', degree: '1.0', pitch: '+0%', rateScale: 1.0 },
  },
  'zh-CN-XiaomengNeural': {
    happy: { style: 'chat', degree: '1.1', pitch: '+5%', rateScale: 1.05 },
    shy: { style: 'chat', degree: '1.0', pitch: '+3%', rateScale: 0.95 },
    surprised: { style: 'chat', degree: '1.1', pitch: '+9%', rateScale: 1.08 },
    thinking: { style: 'chat', degree: '1.0', pitch: '+0%', rateScale: 0.94 },
    sleepy: { style: 'chat', degree: '1.0', pitch: '-5%', rateScale: 0.87 },
    sad: { style: 'chat', degree: '1.0', pitch: '-5%', rateScale: 0.9 },
    normal: { style: 'chat', degree: '1.0', pitch: '+1%', rateScale: 1.0 },
  },
};

// Prosody modulation for zero-key browser SpeechSynthesis fallback
const BROWSER_EMOTION_PROSODY = {
  happy: { rateDelta: 0.05, pitchDelta: 0.08 },
  shy: { rateDelta: -0.04, pitchDelta: 0.06 },
  surprised: { rateDelta: 0.08, pitchDelta: 0.14 },
  thinking: { rateDelta: -0.06, pitchDelta: -0.02 },
  sleepy: { rateDelta: -0.15, pitchDelta: -0.1 },
  sad: { rateDelta: -0.1, pitchDelta: -0.08 },
  normal: { rateDelta: 0, pitchDelta: 0 },
};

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

function escapeXml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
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

export function buildAzureSsml(text, { voice = 'zh-CN-XiaoyiNeural', emotion = 'normal', speed = 1.08 } = {}) {
  const safeVoice = escapeXml(voice || 'zh-CN-XiaoyiNeural');
  const safeText = escapeXml(text);
  const emo = AZURE_VOICE_STYLE_MAP[voice]?.[emotion] || AZURE_VOICE_STYLE_MAP[voice]?.normal || null;

  const baseRate = Math.min(1.4, Math.max(0.75, Number(speed) || 1.08));
  const finalRate = Math.min(1.5, Math.max(0.7, baseRate * (emo ? emo.rateScale : 1)));
  const ratePct = `${finalRate >= 1 ? '+' : ''}${Math.round((finalRate - 1) * 100)}%`;
  const pitch = emo ? emo.pitch : '+0%';

  const innerProsody = `<prosody rate="${ratePct}" pitch="${pitch}">${safeText}</prosody>`;
  const content = emo?.style
    ? `<mstts:express-as style="${emo.style}" styledegree="${emo.degree}">${innerProsody}</mstts:express-as>`
    : innerProsody;

  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ` +
    `xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN">` +
    `<voice name="${safeVoice}">${content}</voice></speak>`
  );
}

export function formatCosyVoiceInput(text, emotion = 'normal', modelName = '') {
  if (!/CosyVoice2/i.test(modelName)) return text;
  const prompt = COSYVOICE_EMOTION_PROMPTS[emotion] || COSYVOICE_EMOTION_PROMPTS.normal;
  return `${prompt}<|endofprompt|>${text}`;
}

function ensureAzureSpeechSdk() {
  if (window.SpeechSDK) return Promise.resolve(window.SpeechSDK);
  if (azureSdkLoadPromise) return azureSdkLoadPromise;

  azureSdkLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = AZURE_SDK_CDN;
    script.async = true;

    const timer = setTimeout(() => {
      azureSdkLoadPromise = null;
      reject(new Error('Azure 语音 SDK 加载超时'));
    }, 12000);

    script.onload = () => {
      clearTimeout(timer);
      if (window.SpeechSDK) {
        resolve(window.SpeechSDK);
      } else {
        azureSdkLoadPromise = null;
        reject(new Error('Azure 语音 SDK 初始化失败'));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      azureSdkLoadPromise = null;
      reject(new Error('Azure 语音 SDK 加载失败'));
    };

    document.head.appendChild(script);
  });

  return azureSdkLoadPromise;
}

async function fetchAzureSdkAudio(text, cfg, emotion) {
  const key = (cfg.azureKey || '').trim();
  const region = (cfg.azureRegion || 'southeastasia').trim();
  const voice = (cfg.azureVoice || 'zh-CN-XiaoyiNeural').trim();
  if (!key || !region) return null;

  const SpeechSDK = await ensureAzureSpeechSdk();
  const speechConfig = SpeechSDK.SpeechConfig.fromSubscription(key, region);
  speechConfig.speechSynthesisOutputFormat =
    SpeechSDK.SpeechSynthesisOutputFormat.Audio24Khz96KBitRateMonoMp3;

  const ssml = buildAzureSsml(text, {
    voice,
    emotion,
    speed: Number(cfg.ttsSpeed) || 1.08,
  });

  // Pass null audioConfig so SDK returns raw MP3 ArrayBuffer for our Web Audio lip-sync player
  const synthesizer = new SpeechSDK.SpeechSynthesizer(speechConfig, null);

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      try {
        synthesizer.close();
      } catch {
        // Ignore
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Azure 情绪语音合成超时'));
    }, TTS_TIMEOUT_MS);

    synthesizer.speakSsmlAsync(
      ssml,
      (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        if (result && result.reason === SpeechSDK.ResultReason.SynthesizingAudioCompleted && result.audioData) {
          resolve(result.audioData);
        } else {
          reject(new Error(result?.errorDetails || 'Azure 语音合成被取消'));
        }
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error(String(err || 'Azure 语音合成失败')));
      }
    );
  });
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

export function createAudioEngine() {
  let audioCtx = null;
  let activeSource = null;
  let activeFinish = null;
  let speakSeq = 0;
  let lipRafId = null;
  let simTimerId = null;
  let speechWatchdogId = null;
  let muted = false;
  let speaking = false;

  // Pre-warm voices list (Chrome populates asynchronously)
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

    // Always resolve any in-flight playback Promise so callers never deadlock
    const pendingFinish = activeFinish;
    activeFinish = null;
    speaking = false;
    if (typeof pendingFinish === 'function') {
      pendingFinish();
    }
  }

  async function fetchCloudTtsAudio(text, cfg, emotion = 'normal') {
    if (cfg.ttsProvider === 'azure') {
      return await fetchAzureSdkAudio(text, cfg, emotion);
    }

    const effectiveVoice =
      cfg.ttsVoice === 'custom'
        ? (cfg.ttsCustomVoice || 'FunAudioLLM/CosyVoice2-0.5B:diana').trim()
        : cfg.ttsVoice;

    const proxy = (cfg.proxyUrl || '').trim().replace(/\/+$/, '');
    const audioKey = getEffectiveAudioKey(cfg);

    if (proxy) {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.proxyToken && cfg.proxyToken.trim()) {
        headers['X-Access-Token'] = cfg.proxyToken.trim();
      }
      if (audioKey) {
        headers.Authorization = `Bearer ${audioKey}`;
      }
      const res = await fetchWithTimeout(`${proxy}/api/tts`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          provider: cfg.ttsProvider,
          input: text,
          emotion,
          voice: effectiveVoice,
          speed: Number(cfg.ttsSpeed) || 1.08,
          ttsUrl: cfg.ttsCustomUrl || '',
        }),
      });
      if (!res.ok) {
        throw new Error(`云端代理 TTS 失败 (${res.status})`);
      }
      return await res.arrayBuffer();
    }

    if (cfg.ttsProvider === 'siliconflow') {
      if (!audioKey) return null;
      const modelName = resolveSiliconFlowModel(effectiveVoice);
      const styledInput = formatCosyVoiceInput(text, emotion, modelName);

      const res = await fetchWithTimeout('https://api.siliconflow.cn/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${audioKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName,
          input: styledInput,
          voice: effectiveVoice,
          response_format: 'mp3',
          sample_rate: 32000,
          stream: false,
          speed: Number(cfg.ttsSpeed) || 1.08,
          gain: 0.0,
        }),
      });
      if (!res.ok) {
        throw new Error(`硅基流动 TTS 请求失败 (${res.status})`);
      }
      return await res.arrayBuffer();
    }

    if (cfg.ttsProvider === 'openai' && cfg.ttsCustomUrl && cfg.ttsCustomUrl.trim()) {
      const headers = { 'Content-Type': 'application/json' };
      if (audioKey) headers.Authorization = `Bearer ${audioKey}`;
      const res = await fetchWithTimeout(cfg.ttsCustomUrl.trim(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'tts-1',
          input: text,
          voice: effectiveVoice,
          response_format: 'mp3',
          speed: Number(cfg.ttsSpeed) || 1.08,
        }),
      });
      if (!res.ok) {
        throw new Error(`自定义 TTS 请求失败 (${res.status})`);
      }
      return await res.arrayBuffer();
    }

    return null;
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
    { emotion = 'normal', onMouth, onStart, onEnd, onFallbackNotice, ignoreMute = false } = {}
  ) {
    const text = cleanTextForSpeech(rawText);
    if (!text) return;

    stop(onMouth);

    if (muted && !ignoreMute) {
      return;
    }

    const mySeq = ++speakSeq;
    speaking = true;
    if (typeof onStart === 'function') onStart();

    try {
      let playedCloud = false;
      if (cfg.ttsProvider !== 'browser') {
        try {
          const buf = await fetchCloudTtsAudio(text, cfg, emotion);
          if (mySeq !== speakSeq) return;
          if (buf && buf.byteLength > 256) {
            await playArrayBufferWithLipSync(buf, onMouth, mySeq);
            playedCloud = true;
          }
        } catch (err) {
          if (mySeq !== speakSeq) return;
          console.warn('[TTS] Cloud TTS failed, falling back to browser cute TTS:', err);
          if (typeof onFallbackNotice === 'function') {
            onFallbackNotice('云端语音暂不可用，已自动切换浏览器可爱女声');
          }
        }
      }

      if (!playedCloud && mySeq === speakSeq && (!muted || ignoreMute)) {
        await speakBrowserCuteTts(text, cfg, onMouth, mySeq, emotion);
      }
    } finally {
      if (mySeq === speakSeq) {
        speaking = false;
        stopLipLoops(onMouth);
      }
      if (typeof onEnd === 'function') onEnd();
    }
  }

  return {
    unlock,
    speak,
    stop,
    isSpeaking: () => speaking,
    isMuted: () => muted,
    setMuted: (v, onMouth) => {
      muted = Boolean(v);
      if (muted) stop(onMouth);
    },
  };
}
