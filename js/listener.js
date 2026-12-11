import { getSiliconFlowBaseUrl, getSiliconFlowKey, resolveSttMode } from './config.js';

const TARGET_SAMPLE_RATE = 16000;
const MAX_UTTERANCE_SEC = 9;
const MAX_WEBSPEECH_UTTERANCE_MS = 8500; // Safety cap so Chrome never hangs indefinitely on ambient noise
const FINAL_FLUSH_DELAY_MS = 320;
const MIN_UTTERANCE_SEC = 0.42;
const PREROLL_CHUNKS = 8;
const STT_TIMEOUT_MS = 15000;
const POST_TTS_COOLDOWN_MS = 480;
const DUPLICATE_TRANSCRIPT_WINDOW_MS = 2500;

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
  let interimCommitTimer = null;
  let maxUtteranceTimer = null;
  let pendingFinalText = '';
  let latestInterimText = '';
  let lastObservedSpeech = '';
  let lastFinalChunk = '';
  let lastSubmittedText = '';
  let lastSubmittedAt = 0;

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

  function clearWebSpeechCommitTimers() {
    if (interimFlushTimer) {
      clearTimeout(interimFlushTimer);
      interimFlushTimer = null;
    }
    if (interimCommitTimer) {
      clearTimeout(interimCommitTimer);
      interimCommitTimer = null;
    }
    if (maxUtteranceTimer) {
      clearTimeout(maxUtteranceTimer);
      maxUtteranceTimer = null;
    }
  }

  function cleanupWebSpeech() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    clearWebSpeechCommitTimers();
    pendingFinalText = '';
    latestInterimText = '';
    lastObservedSpeech = '';
    lastFinalChunk = '';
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
    const form = new FormData();
    form.append('file', wavBlob, 'speech.wav');

    // SiliconFlow SenseVoiceSmall (China .cn)
    const key = getSiliconFlowKey(config);
    if (!key) throw new Error('未填写硅基流动 API Key');
    form.append('model', 'FunAudioLLM/SenseVoiceSmall');
    const res = await fetchWithTimeout(`${getSiliconFlowBaseUrl(config)}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) {
      if (config.siliconflowRegion !== 'cn' && (res.status === 400 || res.status === 404)) {
        throw new Error('硅基流动国际版暂不含 SenseVoice 听写，请改选「浏览器内置语音」');
      }
      if (res.status === 402) {
        throw new Error('硅基流动额度不足 (402)，可改用免费浏览器语音');
      }
      throw new Error(`硅基流动听写失败 (${res.status})`);
    }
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
        onError('当前浏览器不支持内置语音识别，建议改用 Chrome 浏览器（或使用国内版硅基流动 .cn 启用云端听写）');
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

    const commitWebSpeechUtterance = async (recRef) => {
      if (recognition !== recRef || !active || paused) return;

      const combined = `${pendingFinalText} ${latestInterimText}`.replace(/\s+/g, ' ').trim();
      clearWebSpeechCommitTimers();
      pendingFinalText = '';
      latestInterimText = '';
      lastObservedSpeech = '';
      lastFinalChunk = '';

      if (typeof onLevel === 'function') onLevel(0, 0.035);

      // Tear down the stuck continuous session immediately so Chrome cannot emit a delayed duplicate isFinal later
      cleanupWebSpeech();

      const filtered = applyWakeWordFilter(combined, config.wakeWords);
      const now = Date.now();
      const isDup =
        Boolean(filtered) &&
        filtered === lastSubmittedText &&
        now - lastSubmittedAt < DUPLICATE_TRANSCRIPT_WINDOW_MS;

      if (filtered && !isDup && typeof onTranscript === 'function') {
        lastSubmittedText = filtered;
        lastSubmittedAt = now;
        await onTranscript(filtered);
        // If onTranscript didn't pause/stop us (e.g. skipped because busy), smoothly resume listening
        if (active && !paused && !recognition) {
          restartTimer = setTimeout(() => {
            if (active && !paused && !recognition) startWebSpeechInstance();
          }, 260);
        }
      } else if (active && !paused) {
        if (typeof onStatus === 'function') {
          onStatus('listening', '免手动监听中（浏览器语音）· 随时说话');
        }
        restartTimer = setTimeout(() => {
          if (active && !paused && !recognition) startWebSpeechInstance();
        }, 260);
      }
    };

    rec.onstart = () => {
      if (recognition !== rec) return;
      if (active && !paused && typeof onStatus === 'function') {
        onStatus('listening', '免手动监听中（浏览器语音）· 随时说话');
      }
    };

    rec.onresult = (event) => {
      if (recognition !== rec || !active || paused) return;

      let interimText = '';
      let finalAdded = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = String(res[0]?.transcript || '').trim();
        if (!text) continue;
        if (res.isFinal) {
          // Guard against old Android Chromium duplicate isFinal bug
          if (text !== lastFinalChunk) {
            finalAdded = finalAdded ? `${finalAdded} ${text}` : text;
            lastFinalChunk = text;
          }
        } else {
          interimText = interimText ? `${interimText} ${text}` : text;
        }
      }

      if (finalAdded) {
        pendingFinalText = `${pendingFinalText} ${finalAdded}`.trim();
      }
      latestInterimText = interimText;

      const combinedNow = `${pendingFinalText} ${latestInterimText}`.replace(/\s+/g, ' ').trim();
      if (!combinedNow) return;

      if (typeof onInterim === 'function') onInterim(combinedNow);
      if (typeof onLevel === 'function') onLevel(0.068, 0.035);
      if (typeof onStatus === 'function') onStatus('capturing', '正在听你说话...');

      // Arm single-utterance safety cap once per utterance so ambient noise can't trap listening forever
      if (!maxUtteranceTimer) {
        maxUtteranceTimer = setTimeout(() => {
          commitWebSpeechUtterance(rec);
        }, MAX_WEBSPEECH_UTTERANCE_MS);
      }

      // Reset silence auto-commit whenever speech text updates:
      // fixes Chrome continuous mode hanging 10-20s on short phrases like "好了吗" without emitting isFinal
      if (combinedNow !== lastObservedSpeech) {
        lastObservedSpeech = combinedNow;
        if (interimCommitTimer) clearTimeout(interimCommitTimer);
        const silenceMs = Math.max(600, Math.min(2500, Math.round((Number(config.vadSilenceSec) || 1.1) * 1000)));
        interimCommitTimer = setTimeout(() => {
          commitWebSpeechUtterance(rec);
        }, silenceMs);
      }

      // Fast path when Chrome DOES finalize promptly and no trailing interim remains
      if (finalAdded && !latestInterimText) {
        if (interimFlushTimer) clearTimeout(interimFlushTimer);
        interimFlushTimer = setTimeout(() => {
          commitWebSpeechUtterance(rec);
        }, FINAL_FLUSH_DELAY_MS);
      } else if (interimFlushTimer) {
        clearTimeout(interimFlushTimer);
        interimFlushTimer = null;
      }
    };

    rec.onerror = (event) => {
      if (recognition !== rec || !active || paused) return;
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
      if (recognition !== rec) return;
      // If Chrome ended the session while we still hold uncommitted interim/final speech, flush it immediately!
      if (active && !paused && (pendingFinalText || latestInterimText)) {
        commitWebSpeechUtterance(rec);
        return;
      }
      if (typeof onLevel === 'function') onLevel(0, 0.035);
      if (active && !paused) {
        restartTimer = setTimeout(() => {
          if (recognition === rec && active && !paused) {
            startWebSpeechInstance();
          }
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

  async function probeMicrophonePermission() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return {
        ok: false,
        reason: '当前环境不支持麦克风访问（请确认使用 HTTPS 或 localhost）',
      };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      return { ok: true, reason: '' };
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return { ok: false, reason: '麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问' };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return { ok: false, reason: '未检测到可用麦克风设备' };
      }
      return { ok: false, reason: err?.message || '无法打开麦克风' };
    }
  }

  return {
    start,
    stop,
    setPaused,
    probeMicrophonePermission,
    isActive: () => active,
    isPaused: () => paused,
    getMode: () => mode,
    updateConfig: (cfg) => {
      config = cfg;
    },
  };
}
