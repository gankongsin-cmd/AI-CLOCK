import { MODEL_PRESETS } from './config.js';

const EMOTION_META = {
  normal: { label: '🌸 待机中', smile: 0.25, cheek: 0.15, brow: 0, tiltZ: 0, mouthForm: 0.25 },
  happy: { label: '✨ 开心', smile: 1.0, cheek: 0.72, brow: 0.35, tiltZ: 5, mouthForm: 1.0 },
  shy: { label: '💗 害羞', smile: 0.65, cheek: 1.0, brow: -0.15, tiltZ: -7, mouthForm: 0.45 },
  surprised: { label: '❗ 惊讶', smile: 0.0, cheek: 0.25, brow: 0.8, tiltZ: 4, mouthForm: -0.2 },
  thinking: { label: '💭 思考中', smile: 0.0, cheek: 0.05, brow: -0.2, tiltZ: -10, mouthForm: -0.15 },
  sleepy: { label: '🌙 困困的', smile: 0.15, cheek: 0.2, brow: -0.35, tiltZ: 8, mouthForm: 0.0 },
  sad: { label: '💧 委屈', smile: 0.0, cheek: 0.1, brow: -0.65, tiltZ: -6, mouthForm: -0.7 },
};

const HARU_EXPRESSION_MAP = {
  normal: 'F01',
  happy: 'F05',
  shy: 'F06',
  surprised: 'F03',
  thinking: 'F04',
  sleepy: 'F07',
  sad: 'F02',
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function waitForLive2DScripts(timeoutMs = 10000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (window.PIXI && window.PIXI.live2d && window.Live2DCubismCore) {
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(check, 150);
    };
    check();
  });
}

export function createLive2DStage({ onTap } = {}) {
  const pane = document.getElementById('avatar-pane');
  const canvas = document.getElementById('live2d-canvas');
  const svgFallback = document.getElementById('svg-fallback');
  const loadingEl = document.getElementById('avatar-loading');
  const emotionBadge = document.getElementById('emotion-badge');
  const auraEl = document.getElementById('avatar-aura');
  const chibiMouth = document.getElementById('chibi-mouth');
  const chibiBlushL = document.getElementById('chibi-blush-l');
  const chibiBlushR = document.getElementById('chibi-blush-r');

  let pixiApp = null;
  let currentModel = null;
  let activePresetKey = 'hiyori';
  let activeCustomUrl = '';
  let isFallbackSvg = false;
  let isLowPower = true;
  let loadSeq = 0;

  // Real-time animated state
  let targetMouth = 0;
  let smoothMouth = 0;
  let currentEmotion = 'normal';
  let emotionTimer = null;
  let targetParams = { ...EMOTION_META.normal };
  let curParams = { ...EMOTION_META.normal };

  function showSvgFallback(reasonText = '') {
    isFallbackSvg = true;
    destroyModel();
    if (pixiApp) {
      try {
        pixiApp.destroy(false, { children: true, texture: true, baseTexture: true });
      } catch {
        // Ignore cleanup errors
      }
      pixiApp = null;
    }
    canvas.hidden = true;
    svgFallback.hidden = false;
    loadingEl.hidden = true;
    if (reasonText) {
      emotionBadge.textContent = reasonText;
    }
  }

  function showLive2DCanvas() {
    isFallbackSvg = false;
    svgFallback.hidden = true;
    canvas.hidden = false;
  }

  function destroyModel() {
    if (!currentModel) return;
    try {
      if (pixiApp && pixiApp.stage) {
        pixiApp.stage.removeChild(currentModel);
      }
      currentModel.destroy({ children: true, texture: true, baseTexture: true });
    } catch {
      // Ignore cleanup errors
    }
    currentModel = null;
    if (window.PIXI && window.PIXI.utils) {
      try {
        window.PIXI.utils.clearTextureCache();
      } catch {
        // Ignore
      }
    }
  }

  function ensurePixiApp(lowPower) {
    isLowPower = Boolean(lowPower);
    const width = Math.max(pane.clientWidth, 260);
    const height = Math.max(pane.clientHeight, 260);
    const resolution = isLowPower ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);

    if (pixiApp) {
      pixiApp.renderer.resolution = resolution;
      pixiApp.renderer.resize(width, height);
      pixiApp.ticker.maxFPS = isLowPower ? 24 : 30;
      return pixiApp;
    }

    pixiApp = new window.PIXI.Application({
      view: canvas,
      width,
      height,
      transparent: true,
      antialias: !isLowPower,
      autoDensity: true,
      resolution,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    });

    pixiApp.ticker.maxFPS = isLowPower ? 24 : 30;

    // Mute built-in Japanese sample sounds inside models like Haru
    if (window.PIXI.live2d && window.PIXI.live2d.SoundManager) {
      window.PIXI.live2d.SoundManager.volume = 0;
    }

    return pixiApp;
  }

  function fitModel() {
    if (!currentModel || !pixiApp) return;
    const width = Math.max(pane.clientWidth, 260);
    const height = Math.max(pane.clientHeight, 260);
    pixiApp.renderer.resize(width, height);

    const origW = currentModel.internalModel?.originalWidth || currentModel.width || 1000;
    const origH = currentModel.internalModel?.originalHeight || currentModel.height || 1000;
    const preset = MODEL_PRESETS[activePresetKey] || { scaleBoost: 1.25, yRatio: 0.06 };

    // Frame portrait generously for landscape desk companion view
    const scaleByH = (height / origH) * preset.scaleBoost;
    const scaleByW = (width / origW) * 1.45;
    const scale = Math.min(scaleByH, scaleByW);

    currentModel.anchor.set(0.5, 0.08);
    currentModel.scale.set(scale);
    currentModel.position.set(width * 0.52, height * preset.yRatio);
  }

  function applyCoreParameters(coreModel) {
    if (!coreModel || typeof coreModel.setParameterValueById !== 'function') return;

    // Smooth interpolation for natural transitions
    smoothMouth += (targetMouth - smoothMouth) * 0.42;
    if (smoothMouth < 0.01 && targetMouth === 0) smoothMouth = 0;

    curParams.smile += (targetParams.smile - curParams.smile) * 0.14;
    curParams.cheek += (targetParams.cheek - curParams.cheek) * 0.14;
    curParams.brow += (targetParams.brow - curParams.brow) * 0.14;
    curParams.tiltZ += (targetParams.tiltZ - curParams.tiltZ) * 0.12;
    curParams.mouthForm += (targetParams.mouthForm - curParams.mouthForm) * 0.14;

    const addParam = (id, delta) => {
      if (typeof coreModel.addParameterValueById === 'function') {
        coreModel.addParameterValueById(id, delta, 1);
      }
    };

    // Lip-sync override when talking
    if (smoothMouth > 0.01) {
      coreModel.setParameterValueById('ParamMouthOpenY', clamp(smoothMouth, 0, 1));
    }

    // Additive expressive parameters (works across Hiyori, Mao, Haru, and standard Cubism 4 models)
    if (Math.abs(curParams.smile) > 0.02) {
      addParam('ParamEyeLSmile', curParams.smile * 0.75);
      addParam('ParamEyeRSmile', curParams.smile * 0.75);
    }
    if (curParams.cheek > 0.02) {
      coreModel.setParameterValueById('ParamCheek', clamp(curParams.cheek, 0, 1));
    }
    if (Math.abs(curParams.brow) > 0.02) {
      addParam('ParamBrowLY', curParams.brow * 0.6);
      addParam('ParamBrowRY', curParams.brow * 0.6);
    }
    if (Math.abs(curParams.tiltZ) > 0.1) {
      addParam('ParamAngleZ', curParams.tiltZ);
    }
    if (Math.abs(curParams.mouthForm) > 0.02) {
      addParam('ParamMouthForm', curParams.mouthForm * 0.6);
    }
  }

  async function loadModel({ modelPreset = 'hiyori', customModelUrl = '', lowPower = true }) {
    const seq = ++loadSeq;
    activePresetKey = modelPreset;
    activeCustomUrl = customModelUrl;
    isLowPower = Boolean(lowPower);

    if (modelPreset === 'svg') {
      showSvgFallback('🌸 极简萌妹模式');
      return;
    }

    const url =
      modelPreset === 'custom'
        ? (customModelUrl || '').trim()
        : MODEL_PRESETS[modelPreset]?.url || MODEL_PRESETS.hiyori.url;

    if (!url) {
      showSvgFallback('🌸 极简萌妹模式');
      return;
    }

    showLive2DCanvas();
    loadingEl.hidden = false;
    loadingEl.textContent = '正在加载 Live2D 角色...';

    const scriptsReady = await waitForLive2DScripts(10000);
    if (seq !== loadSeq) return;
    if (!scriptsReady) {
      showSvgFallback('🌸 备用萌妹（CDN 未连上）');
      return;
    }

    try {
      ensurePixiApp(isLowPower);
    } catch {
      showSvgFallback('🌸 备用萌妹（设备无 WebGL）');
      return;
    }

    destroyModel();

    try {
      const model = await Promise.race([
        window.PIXI.live2d.Live2DModel.from(url, { autoInteract: false }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Live2D 加载超时')), 20000)),
      ]);

      if (seq !== loadSeq) {
        model.destroy({ children: true, texture: true, baseTexture: true });
        return;
      }

      currentModel = model;
      pixiApp.stage.addChild(model);
      fitModel();

      if (model.internalModel && typeof model.internalModel.on === 'function') {
        model.internalModel.on('beforeModelUpdate', () => {
          applyCoreParameters(model.internalModel.coreModel);
        });
      }

      loadingEl.hidden = true;
      setEmotion('happy', 2600);
    } catch (err) {
      console.warn('[Live2D] Load failed, falling back to SVG:', err);
      if (seq === loadSeq) {
        showSvgFallback('🌸 备用萌妹（模型加载失败）');
      }
    }
  }

  function setMouthOpen(level) {
    targetMouth = clamp(level, 0, 1);
    if (isFallbackSvg && chibiMouth) {
      const scaleY = 0.7 + targetMouth * 2.5;
      const scaleX = 1.0 - targetMouth * 0.12;
      chibiMouth.style.transform = `scale(${scaleX.toFixed(2)}, ${scaleY.toFixed(2)})`;
    }
  }

  function setEmotion(emotion = 'normal', autoResetMs = 0) {
    const key = EMOTION_META[emotion] ? emotion : 'normal';
    currentEmotion = key;
    targetParams = { ...EMOTION_META[key] };
    emotionBadge.textContent = EMOTION_META[key].label;

    if (emotionTimer) {
      clearTimeout(emotionTimer);
      emotionTimer = null;
    }

    if (isFallbackSvg && chibiBlushL && chibiBlushR) {
      const blushOpacity = key === 'shy' ? '0.85' : key === 'happy' ? '0.62' : '0.35';
      chibiBlushL.setAttribute('opacity', blushOpacity);
      chibiBlushR.setAttribute('opacity', blushOpacity);
    }

    if (currentModel && activePresetKey === 'haru' && HARU_EXPRESSION_MAP[key]) {
      try {
        currentModel.expression(HARU_EXPRESSION_MAP[key]);
      } catch {
        // Optional expression
      }
    }

    if (autoResetMs > 0 && key !== 'normal') {
      emotionTimer = setTimeout(() => {
        setEmotion('normal', 0);
      }, autoResetMs);
    }
  }

  function triggerMotion(group = 'TapBody') {
    if (currentModel && typeof currentModel.motion === 'function') {
      try {
        currentModel.motion(group, undefined, 2);
      } catch {
        // Ignore if model lacks this motion group
      }
    }
  }

  function setStageAura(mode) {
    auraEl.className = `avatar-aura aura-${mode}`;
  }

  // Interactive tap on waifu
  pane.addEventListener('pointerdown', (e) => {
    const rect = pane.getBoundingClientRect();
    if (currentModel && typeof currentModel.focus === 'function') {
      currentModel.focus(e.clientX - rect.left, e.clientY - rect.top);
    }
    triggerMotion('TapBody');
    setEmotion(Math.random() > 0.45 ? 'happy' : 'shy', 3200);
    if (typeof onTap === 'function') {
      onTap();
    }
  });

  // Resize observer (debounced for low-end tablets)
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!isFallbackSvg) fitModel();
    }, 180);
  });

  // Pause rendering when browser tab goes to background to save battery/RAM
  document.addEventListener('visibilitychange', () => {
    if (!pixiApp) return;
    if (document.hidden) {
      pixiApp.stop();
    } else {
      pixiApp.start();
    }
  });

  return {
    loadModel,
    setMouthOpen,
    setEmotion,
    triggerMotion,
    setStageAura,
    getState: () => ({ currentEmotion, isFallbackSvg, activePresetKey, activeCustomUrl }),
  };
}
