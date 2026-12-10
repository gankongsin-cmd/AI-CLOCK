import { getEffectiveAudioKey, resolveSttMode } from './config.js?v=20261210d';

const TARGET_SAMPLE_RATE = 16000;
const MAX_UTTERANCE_SEC = 11;
const MIN_UTTERANCE_SEC = 0.42;
const PREROLL_CHUNKS = 8;
const STT_TIMEOUT_MS = 15000;
const POST_TTS_COOLDOWN_MS = 480;

function fetchWithTimeout(url, options = {}, timeoutMs = STT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .catch((err) => {
      if (err && err.name === 'AbortError') {
        throw new Error('云端听写请求超时');
      }
      throw err;
    })
    .finally(() => clearTimeout(timer));
}

function downsampleTo16k(float32Buffer, inputSampleRate) {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return float32Buffer.slice(0);
  }
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLength = Math.max(1, Math.round(float32Buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(
      float32Buffer.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += float32Buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWavBlob(chunks, sampleRate = TARGET_SAMPLE_RATE) {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;

  const buffer = new ArrayBuffer(44 + totalLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalLength * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([view], { type: 'audio/wav' });
}

function sanitizeTranscript(raw) {
  return String(raw || '')
    .replace(/<\|[^|]+\|>/g, '') // Strip SenseVoice rich tags
    .replace(/\s+/g, ' ')
    .trim();
}

function applyWakeWordFilter(text, wakeWordsRaw) {
  const cleaned = sanitizeTranscript(text);
  // Ignore pure punctuation or 1-char noise coughs
  const meaningful = cleaned.replace(/[，。！？、,.!?\s~～…]/g, '');
  if (meaningful.length < 2) return null;

  const list = String(wakeWordsRaw || '')
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (list.length === 0) return cleaned;

  const lower = cleaned.toLowerCase();
  for (const w of list) {
    const idx = lower.indexOf(w.toLowerCase());
    if (idx !== -1) {
      const stripped = cleaned.slice(idx + w.length).replace(/^[，,、。\s]+/, '').trim();
      return stripped || cleaned;
    }
  }
  return null;
}

export function createHandsFreeListener({
  onTranscript,
  onInterim,
  onLevel,
  onStatus,
  onError,
}) {
  let config = null;
  let active = false;
  let paused = false;
  let mode = 'webspeech';

  // Cloud VAD resources
  let mediaStream = null;
  let audioCtx = null;
  let sourceNode = null;
  let processorNode = null;
  let silentGainNode = null;
  let preRoll = [];
  let speechChunks = [];
  let isCapturing = false;
  let speechStartTs = 0;
  let lastVoiceTs = 0;
  let ambientFloor = 0.008;
  let transcribing = false;
  let resumeCooldownUntil = 0;
  let noiseBackoffUntil = 0;
  let consecutiveMaxEmptyCount = 0;
  let captureRmsSum = 0;
  let captureFrames = 0;

  // Browser Web Speech resources
  let recognition = null;
  let restartTimer = null;
  let interimFlushTimer = null;
  let pendingFinalText = '';

  function cleanupVad() {
    if (processorNode) {
      try {
        processorNode.onaudioprocess = null;
        processorNode.disconnect();
      } catch {
        // Ignore
      }
      processorNode = null;
    }
    if (silentGainNode) {
      try {
        silentGainNode.disconnect();
      } catch {
        // Ignore
      }
      silentGainNode = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // Ignore
      }
      sourceNode = null;
    }
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {
        // Ignore
      }
      audioCtx = null;
    }
    if (mediaStream) {
      for (const t of mediaStream.getTracks()) {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      }
      mediaStream = null;
    }
    preRoll = [];
    speechChunks = [];
    isCapturing = false;
    captureRmsSum = 0;
    captureFrames = 0;
    consecutiveMaxEmptyCount = 0;
    resumeCooldownUntil = 0;
    noiseBackoffUntil = 0;
  }

  function cleanupWebSpeech() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (interimFlushTimer) {
      clearTimeout(interimFlushTimer);
      interimFlushTimer = null;
    }
    pendingFinalText = '';
    if (recognition) {
      try {
        recognition.onresult = null;
        recognition.onend = null;
        recognition.onerror = null;
        recognition.abort();
      } catch {
        // Ignore
      }
      recognition = null;
    }
  }

  async function transcribeCloudWav(wavBlob) {
    const proxy = (config.proxyUrl || '').trim().replace(/\/+$/, '');
    const sttMode = resolveSttMode(config);
    const form = new FormData();
    form.append('file', wavBlob, 'speech.wav');

    if (proxy) {
      form.append('provider', sttMode);
      const headers = {};
      if (config.proxyToken && config.proxyToken.trim()) {
        headers['X-Access-Token'] = config.proxyToken.trim();
      }
      const key = sttMode === 'groq' ? (config.groqKey || '').trim() : getEffectiveAudioKey(config);
      if (key) headers.Authorization = `Bearer ${key}`;

      const res = await fetchWithTimeout(`${proxy}/api/stt`, { method: 'POST', headers, body: form });
      if (!res.ok) throw new Error(`云端代理 STT 失败 (${res.status})`);
      const data = await res.json();
      return data.text || '';
    }

    if (sttMode === 'groq') {
      const key = (config.groqKey || '').trim();
      if (!key) throw new Error('未填写 Groq API Key');
      form.append('model', 'whisper-large-v3-turbo');
      form.append('language', 'zh');
      const res = await fetchWithTimeout('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
      });
      if (!res.ok) throw new Error(`Groq STT 失败 (${res.status})`);
      const data = await res.json();
      return data.text || '';
    }

    // Default cloud STT: SiliconFlow SenseVoiceSmall
    const key = getEffectiveAudioKey(config);
    if (!key) throw new Error('未填写硅基流动语音 API Key');
    form.append('model', 'FunAudioLLM/SenseVoiceSmall');
    const res = await fetchWithTimeout('https://api.siliconflow.cn/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) throw new Error(`硅基流动 STT 失败 (${res.status})`);
    const data = await res.json();
    return data.text || '';
  }

  async function finishUtterance(hitMaxDuration = false) {
    const chunks = speechChunks;
    const avgRms = captureFrames > 0 ? captureRmsSum / captureFrames : 0;
    speechChunks = [];
    isCapturing = false;
    captureRmsSum = 0;
    captureFrames = 0;

    const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
    const durationSec = totalSamples / TARGET_SAMPLE_RATE;
    if (durationSec < MIN_UTTERANCE_SEC) {
      if (active && !paused && typeof onStatus === 'function') {
        onStatus('listening', '待机监听中 · 随时对我说话');
      }
      return;
    }

    transcribing = true;
    if (typeof onStatus === 'function') {
      onStatus('thinking', '云端听写中...');
    }

    try {
      const wavBlob = encodeWavBlob(chunks, TARGET_SAMPLE_RATE);
      const rawText = await transcribeCloudWav(wavBlob);
      // Guard against listener being stopped while cloud STT was in flight
      if (!active) return;

      const filtered = applyWakeWordFilter(rawText, config.wakeWords);

      if (filtered) {
        consecutiveMaxEmptyCount = 0;
        if (typeof onTranscript === 'function') {
          await onTranscript(filtered);
        }
      } else {
        // Protect against steady fan/TV background noise locking into a 11s STT loop
        if (hitMaxDuration) {
          consecutiveMaxEmptyCount += 1;
          ambientFloor = Math.min(0.085, Math.max(ambientFloor * 1.35, avgRms * 0.85));
          if (consecutiveMaxEmptyCount >= 2) {
            noiseBackoffUntil = performance.now() + 3000;
          }
        }
        if (active && !paused && typeof onStatus === 'function') {
          onStatus('listening', '待机监听中 · 随时对我说话');
        }
      }
    } catch (err) {
      if (!active) return;
      console.warn('[Listener] Cloud STT error:', err);
      if (typeof onError === 'function') {
        onError(`语音识别失败：${err.message || err}`);
      }
      if (active && !paused && typeof onStatus === 'function') {
        onStatus('listening', '待机监听中（云端识别偶发异常）');
      }
    } finally {
      transcribing = false;
    }
  }

  async function startCloudVad() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前环境不支持麦克风访问（请确认使用 HTTPS 或 localhost）');
    }

    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    sourceNode = audioCtx.createMediaStreamSource(mediaStream);
    processorNode = audioCtx.createScriptProcessor(2048, 1, 1);

    // Connect through a zero-gain sink to keep ScriptProcessor running without loopback audio
    silentGainNode = audioCtx.createGain();
    silentGainNode.gain.value = 0;
    sourceNode.connect(processorNode);
    processorNode.connect(silentGainNode);
    silentGainNode.connect(audioCtx.destination);

    ambientFloor = 0.008;
    preRoll = [];
    speechChunks = [];
    isCapturing = false;
    captureRmsSum = 0;
    captureFrames = 0;
    consecutiveMaxEmptyCount = 0;
    resumeCooldownUntil = 0;
    noiseBackoffUntil = 0;

    processorNode.onaudioprocess = (event) => {
      if (!active) return;

      const input = event.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / input.length);

      const baseThreshold = Number(config.vadThreshold) || 0.035;
      const effectiveThreshold = Math.max(baseThreshold, ambientFloor * 2.4);
      const now = performance.now();
      const gated = paused || transcribing || now < resumeCooldownUntil || now < noiseBackoffUntil;

      if (typeof onLevel === 'function') {
        onLevel(gated ? 0 : rms, effectiveThreshold);
      }

      if (gated) {
        isCapturing = false;
        speechChunks = [];
        captureRmsSum = 0;
        captureFrames = 0;
        if (paused || now < resumeCooldownUntil) {
          preRoll = [];
        }
        return;
      }

      const downsampled = downsampleTo16k(input, audioCtx.sampleRate);

      if (!isCapturing) {
        // Slowly track room background noise floor
        ambientFloor = ambientFloor * 0.96 + Math.min(rms, baseThreshold) * 0.04;

        preRoll.push(downsampled);
        if (preRoll.length > PREROLL_CHUNKS) preRoll.shift();

        if (rms >= effectiveThreshold) {
          isCapturing = true;
          speechStartTs = now;
          lastVoiceTs = now;
          captureRmsSum = rms;
          captureFrames = 1;
          speechChunks = [...preRoll];
          preRoll = [];
          if (typeof onStatus === 'function') {
            onStatus('capturing', '正在听你说话...');
          }
        }
      } else {
        speechChunks.push(downsampled);
        captureRmsSum += rms;
        captureFrames += 1;

        if (rms >= effectiveThreshold * 0.72) {
          lastVoiceTs = now;
        }

        const silenceMs = (Number(config.vadSilenceSec) || 1.1) * 1000;
        const elapsedMs = now - speechStartTs;
        const hitMaxDuration = elapsedMs >= MAX_UTTERANCE_SEC * 1000;

        if (now - lastVoiceTs >= silenceMs || hitMaxDuration) {
          finishUtterance(hitMaxDuration);
        }
      }
    };

    if (typeof onStatus === 'function') {
      onStatus('listening', '免手动云端监听中 · 随时对我说话');
    }
  }

  function startWebSpeechInstance() {
    if (!active || paused) return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (typeof onError === 'function') {
        onError('当前浏览器不支持内置语音识别，请在设置中填写硅基流动或 Groq API Key 启用云端监听');
      }
      return;
    }

    cleanupWebSpeech();

    const rec = new SpeechRec();
    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognition = rec;

    rec.onstart = () => {
      if (active && !paused && typeof onStatus === 'function') {
        onStatus('listening', '免手动监听中（浏览器语音）· 随时说话');
      }
    };

    rec.onresult = (event) => {
      if (!active || paused) return;

      let interimText = '';
      let finalAdded = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript || '';
        if (res.isFinal) {
          finalAdded += text;
        } else {
          interimText += text;
        }
      }

      if (interimText) {
        if (typeof onInterim === 'function') onInterim(interimText);
        if (typeof onLevel === 'function') onLevel(0.065, 0.035);
        if (typeof onStatus === 'function') onStatus('capturing', '正在听你说话...');
      }

      if (finalAdded) {
        pendingFinalText = `${pendingFinalText} ${finalAdded}`.trim();
        if (interimFlushTimer) clearTimeout(interimFlushTimer);
        interimFlushTimer = setTimeout(async () => {
          if (!active || paused) return;
          const toSend = pendingFinalText;
          pendingFinalText = '';
          if (typeof onLevel === 'function') onLevel(0, 0.035);
          const filtered = applyWakeWordFilter(toSend, config.wakeWords);
          if (filtered && typeof onTranscript === 'function') {
            await onTranscript(filtered);
          } else if (active && !paused && typeof onStatus === 'function') {
            onStatus('listening', '免手动监听中（浏览器语音）· 随时说话');
          }
        }, 450);
      }
    };

    rec.onerror = (event) => {
      if (!active || paused) return;
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        active = false;
        if (typeof onError === 'function') {
          onError('麦克风权限被拒绝，请在 Chrome 地址栏允许麦克风访问');
        }
        return;
      }
      if (event.error === 'network' && typeof onError === 'function') {
        onError('浏览器内置语音无法连到识别服务器（国内网络建议在设置里改用硅基流动 SenseVoice 云端监听）');
      }
    };

    rec.onend = () => {
      if (typeof onLevel === 'function') onLevel(0, 0.035);
      if (active && !paused) {
        restartTimer = setTimeout(() => {
          startWebSpeechInstance();
        }, 380);
      }
    };

    try {
      rec.start();
    } catch {
      restartTimer = setTimeout(() => {
        if (active && !paused) startWebSpeechInstance();
      }, 650);
    }
  }

  async function start(cfg) {
    config = cfg;
    stop();
    active = true;
    paused = false;
    mode = resolveSttMode(cfg);

    if (mode === 'webspeech') {
      startWebSpeechInstance();
    } else {
      try {
        await startCloudVad();
      } catch (err) {
        active = false;
        cleanupVad();
        throw err;
      }
    }
  }

  function stop() {
    active = false;
    paused = false;
    cleanupVad();
    cleanupWebSpeech();
    if (typeof onLevel === 'function') onLevel(0, 0.035);
  }

  function setPaused(nextPaused) {
    if (!active) return;
    const prev = paused;
    paused = Boolean(nextPaused);
    if (prev === paused) return;

    if (mode === 'webspeech') {
      if (paused) {
        cleanupWebSpeech();
      } else {
        // 450ms echo cooldown after TTS stops
        restartTimer = setTimeout(() => {
          if (active && !paused) startWebSpeechInstance();
        }, 450);
      }
    } else {
      if (paused) {
        isCapturing = false;
        speechChunks = [];
        preRoll = [];
        captureRmsSum = 0;
        captureFrames = 0;
        if (typeof onLevel === 'function') onLevel(0, 0.035);
      } else {
        // Post-TTS echo cooldown prevents tablet speaker reverb from re-triggering VAD
        preRoll = [];
        resumeCooldownUntil = performance.now() + POST_TTS_COOLDOWN_MS;
        if (typeof onStatus === 'function') {
          onStatus('listening', '免手动云端监听中 · 随时对我说话');
        }
      }
    }
  }

  return {
    start,
    stop,
    setPaused,
    isActive: () => active,
    isPaused: () => paused,
    getMode: () => mode,
    updateConfig: (cfg) => {
      config = cfg;
    },
  };
}
