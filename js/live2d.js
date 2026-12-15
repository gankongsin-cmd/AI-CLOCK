import { MODEL_PRESETS } from './config.js';

const EMOTION_META = {
  normal: { label: '🌸 待机中', smile: 0.25, cheek: 0.15, brow: 0, tiltZ: 0, mouthForm: 0.25 },
  happy: { label: '✨ 开心', smile: 1.0, cheek: 0.72, brow: 0.35, tiltZ: 5, mouthForm: 1.0 },
  shy: { label: '💗 害羞', smile: 0.65, cheek: 1.0, brow: -0.15, tiltZ: -7, mouthForm: 0.45 },
  surprised: { label: '❗ 惊讶', smile: 0.0, cheek: 0.25, brow: 0.8, tiltZ: 4, mouthForm: -0.2 },
  thinking: { label: '💭 思考中', smile: 0.0, cheek: 0.05, brow: -0.2, tiltZ: -10, mouthForm: -0.15 },
  sleepy: { label: '🌙 困困的', smile: 0.15, cheek: 0.2, brow: -0.35, tiltZ: 8, mouthForm: 0.0 },
  sad: { label: '💧 委屈', smile: 0.0, cheek: 0.1, brow: -0.65, tiltZ: -6, mouthForm: -0.7 },
  jealous: { label: '🖤 吃醋中', smile: 0.15, cheek: 0.92, brow: -0.75, tiltZ: -9, mouthForm: 0.55 },
};

// Dedicated expression parameter targets for 白发天使 (曲奇小羊)
// Uses verified mesh-bound parameters: ParamEyeForm/2, ParamEyeLOpen/ROpen, ParamBrowLForm/RForm, Param/Param4
const ANGEL_EMOTION_MAP = {
  normal: { eyeForm: 0.15, eyeOpenScale: 1.0, browForm: 0.0, eyeScale: 0.0 },
  happy: { eyeForm: 1.0, eyeOpenScale: 0.82, browForm: 0.65, eyeScale: 0.15 },
  shy: { eyeForm: 0.7, eyeOpenScale: 0.85, browForm: -0.65, eyeScale: 0.0 },
  surprised: { eyeForm: -0.35, eyeOpenScale: 1.0, browForm: 0.5, eyeScale: 0.6 },
  thinking: { eyeForm: -0.1, eyeOpenScale: 0.9, browForm: -0.4, eyeScale: 0.0 },
  sleepy: { eyeForm: 0.35, eyeOpenScale: 0.42, browForm: -0.5, eyeScale: -0.15 },
  sad: { eyeForm: -0.85, eyeOpenScale: 0.68, browForm: -1.0, eyeScale: -0.2 },
  jealous: { eyeForm: -0.5, eyeOpenScale: 0.92, browForm: -0.95, eyeScale: -0.45 },
};

const HARU_EXPRESSION_MAP = {
  normal: 'F01',
  happy: 'F05',
  shy: 'F06',
  surprised: 'F03',
  thinking: 'F04',
  sleepy: 'F07',
  sad: 'F02',
  jealous: 'F02',
};

const BODY_PART_META = {
  head_pat: {
    badge: '✨ 摸摸头',
    spark: '✨',
    emotion: 'happy',
    svgReact: 'react-happy',
    angelOverride: { eyeForm: 1.0, eyeOpenScale: 0.35, browForm: 0.7, eyeScale: 0.1 },
    motions: ['TapHead', 'FlickUp', 'Flick', 'Tap', 'TapBody'],
  },
  cheek: {
    badge: '💗 戳脸颊',
    spark: '💗',
    emotion: 'shy',
    svgReact: 'react-shy',
    angelOverride: { eyeForm: 0.85, eyeOpenScale: 0.45, browForm: -0.75, eyeScale: 0.0 },
    motions: ['TapHead', 'Flick', 'Tap', 'TapBody'],
  },
  hair_side: {
    badge: '🎀 碰头发',
    spark: '🎀',
    emotion: 'shy',
    svgReact: 'react-shy',
    angelOverride: { eyeForm: 0.7, eyeOpenScale: 0.78, browForm: -0.5, eyeScale: 0.0 },
    motions: ['Flick', 'TapHead', 'Tap', 'TapBody'],
  },
  shoulder: {
    badge: '💫 拍肩膀',
    spark: '💫',
    emotion: 'surprised',
    svgReact: 'react-happy',
    angelOverride: { eyeForm: 0.3, eyeOpenScale: 1.0, browForm: 0.5, eyeScale: 0.45 },
    motions: ['TapBody', 'Tap', 'Flick'],
  },
  wing: {
    badge: '💕 摸翅膀',
    spark: '💕',
    emotion: 'shy',
    svgReact: 'react-happy',
    angelOverride: { eyeForm: 0.9, eyeOpenScale: 0.55, browForm: -0.6, eyeScale: 0.15 },
    motions: ['Idle', 'TapBody', 'Flick'],
  },
  chest: {
    badge: '😳 戳领结',
    spark: '💗',
    emotion: 'shy',
    svgReact: 'react-startled',
    angelOverride: { eyeForm: -0.3, eyeOpenScale: 0.95, browForm: -0.95, eyeScale: 0.45 },
    motions: ['TapBody', 'FlickDown', 'Tap'],
  },
  hand: {
    badge: '💞 牵牵手',
    spark: '💞',
    emotion: 'happy',
    svgReact: 'react-happy',
    angelOverride: { eyeForm: 1.0, eyeOpenScale: 0.65, browForm: 0.55, eyeScale: 0.15 },
    motions: ['TapBody', 'Tap', 'Flick'],
  },
  waist: {
    badge: '😆 挠痒痒',
    spark: '😆',
    emotion: 'surprised',
    svgReact: 'react-tickle',
    angelOverride: { eyeForm: 1.0, eyeOpenScale: 0.18, browForm: 0.6, eyeScale: 0.0 },
    motions: ['TapBody', 'FlickDown', 'Tap'],
  },
  skirt: {
    badge: '❗ 扯裙角',
    spark: '❗',
    emotion: 'shy',
    svgReact: 'react-startled',
    angelOverride: { eyeForm: -0.45, eyeOpenScale: 1.0, browForm: -1.0, eyeScale: 0.55 },
    motions: ['FlickDown', 'TapBody', 'Tap'],
  },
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

function matchExplicitHitArea(hitNames) {
  for (const raw of hitNames) {
    const name = String(raw || '').toLowerCase();
    if (/hair|ear|ribbon/.test(name)) return 'hair_side';
    if (/cheek|face|mouth/.test(name)) return 'cheek';
    if (/chest|bust|breast|collar|necktie/.test(name)) return 'chest';
    if (/hand|arm|sleeve/.test(name)) return 'hand';
    if (/waist|belly|stomach|tummy/.test(name)) return 'waist';
    if (/skirt|leg|thigh/.test(name)) return 'skirt';
    if (/shoulder|neck/.test(name)) return 'shoulder';
  }
  return null;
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
  let baseModelWidth = 1000;
  let baseModelHeight = 1000;
  let activePresetKey = 'angel';
  let activeCustomUrl = '';
  let isFallbackSvg = false;
  let isLowPower = true;
  let isNightMode = false;
  let isDeepSleep = false;
  let loadSeq = 0;

  function getTargetMaxFps() {
    if (isDeepSleep) return 8;
    if (isNightMode) return 12;
    return isLowPower ? 24 : 30;
  }

  // Real-time animated state
  let targetMouth = 0;
  let smoothMouth = 0;
  let defaultIdleEmotion = 'normal';
  let currentEmotion = 'normal';
  let emotionTimer = null;
  let svgReactTimer = null;
  let lastManualFocusTs = 0;
  let targetParams = { ...EMOTION_META.normal };
  let curParams = { ...EMOTION_META.normal };
  let targetAngel = { ...ANGEL_EMOTION_MAP.normal };
  let curAngel = { ...ANGEL_EMOTION_MAP.normal };

  // Procedural body-tap impulse (decays smoothly each frame)
  const impulse = {
    angleX: 0,
    angleY: 0,
    angleZ: 0,
    bodyX: 0,
    cheek: 0,
    eyeSmile: 0,
  };

  // Combo tracker per body zone
  let lastTapPart = '';
  let lastTapPartTs = 0;
  let tapCombo = 0;

  function isAngelProfile() {
    return MODEL_PRESETS[activePresetKey]?.profile === 'angel';
  }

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

  function driveOrganicIdleFocus() {
    if (!currentModel || !currentModel.internalModel) return;
    const fc = currentModel.internalModel.focusController;
    if (!fc || typeof fc.focus !== 'function') return;

    const now = performance.now();
    // Yield to user tap gaze focus for 2.2 seconds
    if (now - lastManualFocusTs < 2200) return;

    const t = now * 0.001;
    // Gentle organic head & eye gaze sway (runs BEFORE physics.evaluate so hair/ribbons/wings react!)
    let fx = 0.24 * Math.sin(t * 0.55) + 0.1 * Math.sin(t * 1.18);
    let fy = 0.14 * Math.sin(t * 0.38 + 0.7) + 0.05 * Math.cos(t * 0.91);

    if (isDeepSleep && currentEmotion === 'sleepy') {
      // Gentle slow sleeping breathing pose with head slightly bowed
      fx = 0.04 * Math.sin(t * 0.22);
      fy = -0.34 + 0.03 * Math.sin(t * 0.35);
    } else if (currentEmotion === 'thinking') {
      fx = 0.35 + 0.08 * Math.sin(t * 0.7);
      fy = 0.22;
    } else if (currentEmotion === 'sleepy') {
      fx = 0.08 * Math.sin(t * 0.3);
      fy = -0.28 + 0.06 * Math.sin(t * 0.45);
    } else if (currentEmotion === 'shy') {
      fx = -0.25 + 0.08 * Math.sin(t * 0.8);
      fy = -0.14;
    } else if (currentEmotion === 'jealous') {
      // Intense yandere stare: chin slightly down, eyes locked forward
      fx = 0.05 * Math.sin(t * 0.55);
      fy = -0.2;
    }

    fc.focus(fx, fy);
  }

  function ensurePixiApp(lowPower) {
    isLowPower = Boolean(lowPower);
    const width = Math.max(pane.clientWidth, 260);
    const height = Math.max(pane.clientHeight, 260);
    const resolution = isLowPower ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);

    if (pixiApp) {
      pixiApp.renderer.resolution = resolution;
      pixiApp.renderer.resize(width, height);
      pixiApp.ticker.maxFPS = getTargetMaxFps();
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

    pixiApp.ticker.maxFPS = getTargetMaxFps();
    pixiApp.ticker.add(driveOrganicIdleFocus);

    // Mute built-in Japanese sample sounds inside models like Haru
    if (window.PIXI.live2d && window.PIXI.live2d.SoundManager) {
      window.PIXI.live2d.SoundManager.volume = 0;
    }

    return pixiApp;
  }

  function fitModel() {
    if (!currentModel || !pixiApp) return;
    const rect = pane.getBoundingClientRect();
    const width = Math.max(Math.round(rect.width || pane.clientWidth), 260);
    const height = Math.max(Math.round(rect.height || pane.clientHeight), 260);
    pixiApp.renderer.resize(width, height);

    // Always scale from the immutable unscaled dimensions captured at model load;
    // never read currentModel.width/height after scaling or every resize will compound zoom!
    const origW = Math.max(1, baseModelWidth);
    const origH = Math.max(1, baseModelHeight);
    const preset = MODEL_PRESETS[activePresetKey] || { scaleBoost: 1.25, yRatio: 0.06 };
    const waifuOnly = document.documentElement.dataset.waifuOnly === 'true';
    const isPortrait = height > width;

    let scale;
    let posX;
    let posY;

    if (waifuOnly && isPortrait) {
      // Phone portrait full-stage: keep head completely clear of top bar / camera notch & center vertically
      const scaleByH = (height / origH) * Math.min(preset.scaleBoost, 1.16);
      const scaleByW = (width / origW) * 1.56;
      scale = Math.min(scaleByH, scaleByW);
      const drawnH = origH * scale;
      const minTopY = Math.max(76, height * 0.1);
      const centeredY = (height - drawnH * 0.84) * 0.5;
      posX = width * 0.5;
      posY = Math.max(minTopY, centeredY);
    } else if (isPortrait) {
      // Phone portrait split (clock top + waifu bottom): prevent top edge from clipping head
      const scaleByH = (height / origH) * Math.min(preset.scaleBoost, 1.14);
      const scaleByW = (width / origW) * 1.42;
      scale = Math.min(scaleByH, scaleByW);
      const drawnH = origH * scale;
      const minTopY = Math.max(24, height * 0.07);
      const centeredY = (height - drawnH * 0.86) * 0.45;
      posX = width * 0.5;
      posY = Math.max(minTopY, centeredY);
    } else {
      const boost = waifuOnly ? preset.scaleBoost * 1.02 : preset.scaleBoost;
      const scaleByH = (height / origH) * boost;
      const scaleByW = (width / origW) * 1.45;
      scale = Math.min(scaleByH, scaleByW);
      const xRatio = waifuOnly ? 0.5 : 0.52;
      const yRatio = waifuOnly ? Math.max(0.055, preset.yRatio) : preset.yRatio;
      posX = width * xRatio;
      posY = height * yRatio;
    }

    currentModel.anchor.set(0.5, 0.08);
    currentModel.scale.set(scale);
    currentModel.position.set(posX, posY);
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

    // Exponential decay on tap impulse
    impulse.angleX *= 0.88;
    impulse.angleY *= 0.88;
    impulse.angleZ *= 0.88;
    impulse.bodyX *= 0.88;
    impulse.cheek *= 0.92;
    impulse.eyeSmile *= 0.9;

    const addParam = (id, delta) => {
      if (typeof coreModel.addParameterValueById === 'function') {
        coreModel.addParameterValueById(id, delta, 1);
      }
    };

    if (smoothMouth > 0.01) {
      coreModel.setParameterValueById('ParamMouthOpenY', clamp(smoothMouth, 0, 1));
    }

    const totalSmile = clamp(curParams.smile + impulse.eyeSmile, 0, 1);
    if (Math.abs(totalSmile) > 0.02) {
      addParam('ParamEyeLSmile', totalSmile * 0.78);
      addParam('ParamEyeRSmile', totalSmile * 0.78);
    }

    const totalCheek = clamp(curParams.cheek + impulse.cheek, 0, 1);
    if (totalCheek > 0.02) {
      coreModel.setParameterValueById('ParamCheek', totalCheek);
    }

    if (Math.abs(curParams.brow) > 0.02) {
      addParam('ParamBrowLY', curParams.brow * 0.6);
      addParam('ParamBrowRY', curParams.brow * 0.6);
    }

    if (Math.abs(impulse.angleX) > 0.15) {
      addParam('ParamAngleX', impulse.angleX);
    }
    if (Math.abs(impulse.angleY) > 0.15) {
      addParam('ParamAngleY', impulse.angleY);
    }

    const totalTiltZ = curParams.tiltZ + impulse.angleZ;
    if (Math.abs(totalTiltZ) > 0.1) {
      addParam('ParamAngleZ', totalTiltZ);
    }

    if (Math.abs(impulse.bodyX) > 0.1) {
      addParam('ParamBodyAngleX', impulse.bodyX);
    }

    if (Math.abs(curParams.mouthForm) > 0.02) {
      addParam('ParamMouthForm', curParams.mouthForm * 0.6);
    }

    // Dedicated expressive parameters for 白发天使 (曲奇小羊)
    if (isAngelProfile()) {
      for (const k of Object.keys(curAngel)) {
        const target = targetAngel[k];
        if (Math.abs(target - curAngel[k]) < 0.02) {
          curAngel[k] = target;
        } else {
          curAngel[k] += (target - curAngel[k]) * 0.28;
        }
      }

      coreModel.setParameterValueById('ParamEyeForm', clamp(curAngel.eyeForm, -1, 1));
      coreModel.setParameterValueById('ParamEyeForm2', clamp(curAngel.eyeForm, -1, 1));
      coreModel.setParameterValueById('ParamBrowLForm', clamp(curAngel.browForm, -1, 1));
      coreModel.setParameterValueById('ParamBrowRForm', clamp(curAngel.browForm, -1, 1));

      if (Math.abs(curAngel.eyeScale) > 0.02) {
        addParam('Param', curAngel.eyeScale);
        addParam('Param4', curAngel.eyeScale);
      }

      const effectiveEyeOpenScale =
        isDeepSleep && currentEmotion === 'sleepy' ? Math.min(curAngel.eyeOpenScale, 0.12) : curAngel.eyeOpenScale;
      if (effectiveEyeOpenScale < 0.99 && typeof coreModel.getParameterValueById === 'function') {
        const lOpen = coreModel.getParameterValueById('ParamEyeLOpen');
        const rOpen = coreModel.getParameterValueById('ParamEyeROpen');
        coreModel.setParameterValueById('ParamEyeLOpen', clamp(lOpen * effectiveEyeOpenScale, 0, 1));
        coreModel.setParameterValueById('ParamEyeROpen', clamp(rOpen * effectiveEyeOpenScale, 0, 1));
      }
    }
  }

  async function loadModel({ modelPreset = 'angel', customModelUrl = '', lowPower = true }) {
    const seq = ++loadSeq;
    activePresetKey = modelPreset;
    activeCustomUrl = customModelUrl;
    isLowPower = Boolean(lowPower);

    if (modelPreset === 'svg') {
      showSvgFallback('🌸 极简萌妹模式');
      return;
    }

    const preset = MODEL_PRESETS[modelPreset] || MODEL_PRESETS.angel;
    let rawUrl =
      modelPreset === 'custom'
        ? (customModelUrl || '').trim()
        : isLowPower && preset.lowPowerUrl
          ? preset.lowPowerUrl
          : preset.url;

    if (!rawUrl) {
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

    // Protect old tablet GPUs: fall back to 2048 texture when MAX_TEXTURE_SIZE < 4096
    if (modelPreset !== 'custom' && preset.lowPowerUrl && rawUrl !== preset.lowPowerUrl) {
      try {
        const gl = pixiApp?.renderer?.gl;
        const maxTex = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0;
        if (maxTex > 0 && maxTex < 4096) {
          rawUrl = preset.lowPowerUrl;
        }
      } catch {
        // Keep chosen url if WebGL query fails
      }
    }

    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : encodeURI(rawUrl);

    destroyModel();

    let timedOut = false;
    let timeoutHandle = null;
    try {
      // Attach late-cleanup directly to Live2DModel.from() so a slow model resolving after
      // the 20s timeout is always destroyed and never leaks GPU textures on 2GB tablets.
      const modelPromise = window.PIXI.live2d.Live2DModel.from(url, { autoInteract: false }).then((loaded) => {
        if (timedOut || seq !== loadSeq) {
          try {
            loaded.destroy({ children: true, texture: true, baseTexture: true });
          } catch {
            // Ignore cleanup errors
          }
          return null;
        }
        return loaded;
      });

      const model = await Promise.race([
        modelPromise,
        new Promise((_, reject) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            reject(new Error('Live2D 加载超时'));
          }, 20000);
        }),
      ]);

      if (!model || seq !== loadSeq) {
        return;
      }

      currentModel = model;
      // Capture immutable unscaled model dimensions ONCE before any scale.set() runs
      const rawW =
        model.internalModel?.originalWidth ||
        model.internalModel?.width ||
        (model.scale?.x ? model.width / model.scale.x : model.width) ||
        1000;
      const rawH =
        model.internalModel?.originalHeight ||
        model.internalModel?.height ||
        (model.scale?.y ? model.height / model.scale.y : model.height) ||
        1000;
      baseModelWidth = Number.isFinite(rawW) && rawW > 10 ? rawW : 1000;
      baseModelHeight = Number.isFinite(rawH) && rawH > 10 ? rawH : 1000;

      pixiApp.stage.addChild(model);
      fitModel();

      if (model.internalModel && typeof model.internalModel.on === 'function') {
        model.internalModel.on('beforeModelUpdate', () => {
          applyCoreParameters(model.internalModel.coreModel);
        });
      }

      loadingEl.hidden = true;
      setEmotion(defaultIdleEmotion === 'sleepy' ? 'sleepy' : 'happy', defaultIdleEmotion === 'sleepy' ? 0 : 2600);
    } catch (err) {
      console.warn('[Live2D] Load failed, falling back to SVG:', err);
      if (seq === loadSeq) {
        showSvgFallback('🌸 备用萌妹（模型加载失败）');
      }
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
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

  function setEmotion(emotion = 'normal', autoResetMs = 0, badgeOverride = '', angelOverride = null) {
    const key = EMOTION_META[emotion] ? emotion : 'normal';
    currentEmotion = key;
    targetParams = { ...EMOTION_META[key] };
    targetAngel = angelOverride ? { ...angelOverride } : { ...(ANGEL_EMOTION_MAP[key] || ANGEL_EMOTION_MAP.normal) };
    emotionBadge.textContent = badgeOverride || EMOTION_META[key].label;

    if (emotionTimer) {
      clearTimeout(emotionTimer);
      emotionTimer = null;
    }

    if (isFallbackSvg && chibiBlushL && chibiBlushR) {
      const blushOpacity = key === 'shy' ? '0.88' : key === 'happy' ? '0.62' : '0.35';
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

    if (autoResetMs > 0 && key !== defaultIdleEmotion) {
      emotionTimer = setTimeout(() => {
        setEmotion(defaultIdleEmotion, 0);
      }, autoResetMs);
    }
  }

  function setDefaultIdleEmotion(emotion = 'normal') {
    const next = EMOTION_META[emotion] ? emotion : 'normal';
    const prev = defaultIdleEmotion;
    defaultIdleEmotion = next;
    // Update immediately when currently resting in idle (no transient emotion timer active)
    if (!emotionTimer && (currentEmotion === prev || currentEmotion === 'normal' || currentEmotion === 'sleepy')) {
      setEmotion(defaultIdleEmotion, 0);
    }
  }

  function triggerMotion(groups = ['TapBody']) {
    if (!currentModel || typeof currentModel.motion !== 'function') return;
    const list = Array.isArray(groups) ? groups : [groups];
    const defs = currentModel.internalModel?.motionManager?.definitions || null;

    if (!defs) return;
    const chosen =
      list.find((g) => Array.isArray(defs[g]) && defs[g].length > 0) ||
      Object.keys(defs).find((k) => !/^idle$/i.test(k) && Array.isArray(defs[k]) && defs[k].length > 0);

    if (!chosen) return;

    try {
      currentModel.motion(chosen, undefined, 2);
    } catch {
      // Ignore if model lacks this motion group
    }
  }

  function applyBodyPartImpulse(part, side) {
    // side: -1 (left of character), +1 (right of character)
    switch (part) {
      case 'head_pat':
        impulse.angleX = side * 6;
        impulse.angleY = -9;
        impulse.angleZ = side * 10;
        impulse.eyeSmile = 0.6;
        impulse.cheek = 0.35;
        break;
      case 'cheek':
        impulse.angleX = -side * 16;
        impulse.angleY = 3;
        impulse.angleZ = -side * 10;
        impulse.cheek = 0.75;
        break;
      case 'hair_side':
        impulse.angleX = side * 10;
        impulse.angleZ = side * 12;
        impulse.bodyX = side * 4;
        impulse.cheek = 0.45;
        break;
      case 'shoulder':
        impulse.angleX = side * 16;
        impulse.angleY = 5;
        impulse.bodyX = side * 5;
        break;
      case 'wing':
        impulse.angleX = side * 12;
        impulse.angleY = 8;
        impulse.angleZ = side * 12;
        impulse.bodyX = -side * 6;
        impulse.cheek = 0.75;
        break;
      case 'chest':
        impulse.angleY = -12;
        impulse.angleZ = -side * 9;
        impulse.bodyX = -side * 7;
        impulse.cheek = 0.9;
        break;
      case 'hand':
        impulse.angleX = side * 9;
        impulse.angleZ = side * 8;
        impulse.bodyX = side * 6;
        impulse.eyeSmile = 0.45;
        impulse.cheek = 0.35;
        break;
      case 'waist':
        impulse.angleZ = -side * 14;
        impulse.angleY = 8;
        impulse.bodyX = side * 9;
        impulse.cheek = 0.55;
        break;
      case 'skirt':
        impulse.angleY = 12;
        impulse.angleZ = -side * 10;
        impulse.bodyX = -side * 6;
        impulse.cheek = 0.85;
        break;
      default:
        impulse.angleZ = 6;
        break;
    }
  }

  function triggerSvgReaction(cls) {
    if (!isFallbackSvg || !svgFallback) return;
    svgFallback.classList.remove('react-happy', 'react-shy', 'react-tickle', 'react-startled');
    void svgFallback.offsetWidth;
    if (cls) {
      svgFallback.classList.add(cls);
      if (svgReactTimer) clearTimeout(svgReactTimer);
      svgReactTimer = setTimeout(() => {
        svgFallback.classList.remove('react-happy', 'react-shy', 'react-tickle', 'react-startled');
      }, 600);
    }
  }

  function spawnTapSpark(localX, localY, symbol) {
    const el = document.createElement('span');
    el.className = 'tap-spark';
    el.textContent = symbol || '✨';
    el.style.left = `${Math.round(localX)}px`;
    el.style.top = `${Math.round(localY)}px`;
    pane.appendChild(el);
    setTimeout(() => el.remove(), 750);
  }

  function detectBodyPart(e, localX, localY, paneRect) {
    if (isFallbackSvg) {
      const hitEl = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-part]') : null;
      const side = localX < paneRect.width * 0.5 ? -1 : 1;
      if (hitEl && BODY_PART_META[hitEl.dataset.part]) {
        return { part: hitEl.dataset.part, side };
      }
      const relY = clamp(localY / Math.max(paneRect.height, 1), 0, 1);
      const relX = clamp(localX / Math.max(paneRect.width, 1), 0, 1);
      if (relY < 0.25) return { part: 'head_pat', side };
      if (relY < 0.48) return { part: Math.abs(relX - 0.5) > 0.24 ? 'hair_side' : 'cheek', side };
      if (relY < 0.62) return { part: 'shoulder', side };
      if (relY < 0.78) return { part: Math.abs(relX - 0.5) > 0.22 ? 'hand' : 'chest', side };
      return { part: 'waist', side };
    }

    let hitAreas = [];
    if (currentModel && typeof currentModel.hitTest === 'function') {
      try {
        hitAreas = currentModel.hitTest(localX, localY) || [];
      } catch {
        hitAreas = [];
      }
    }

    const explicitPart = matchExplicitHitArea(hitAreas);
    const bounds = currentModel && typeof currentModel.getBounds === 'function' ? currentModel.getBounds() : null;
    const presetOffset = MODEL_PRESETS[activePresetKey]?.yZoneOffset || 0;

    let relX = localX / Math.max(paneRect.width, 1);
    let relY = localY / Math.max(paneRect.height, 1);

    if (bounds && bounds.width > 40 && bounds.height > 40) {
      relX = (localX - bounds.x) / bounds.width;
      relY = (localY - bounds.y) / bounds.height - presetOffset;
    }

    const side = relX < 0.5 ? -1 : 1;
    const centerDist = Math.abs(relX - 0.5);

    if (explicitPart) {
      return { part: explicitPart, side };
    }

    const hitHead = hitAreas.some((h) => /head/i.test(h));
    if (hitHead && relY < 0.30) {
      if (relY < 0.16) return { part: 'head_pat', side };
      return { part: centerDist > 0.14 ? 'hair_side' : 'cheek', side };
    }

    // Calibrated full-body proportions for 白发天使 (曲奇小羊, head-to-ankles framed with wide wings)
    if (isAngelProfile()) {
      if (relY < 0.125) {
        return { part: centerDist > 0.19 ? 'hair_side' : 'head_pat', side };
      }
      if (relY < 0.215) {
        return { part: centerDist > 0.13 ? 'hair_side' : 'cheek', side };
      }
      if (relY < 0.28) {
        if (centerDist > 0.22) return { part: 'wing', side };
        return { part: 'shoulder', side };
      }
      if (relY < 0.405) {
        if (centerDist > 0.23) return { part: 'wing', side };
        return { part: centerDist > 0.16 ? 'hand' : 'chest', side };
      }
      if (relY < 0.535) {
        return { part: centerDist > 0.17 ? 'hand' : 'waist', side };
      }
      return { part: 'skirt', side };
    }

    if (relY < 0.165) {
      return { part: 'head_pat', side };
    }
    if (relY < 0.275) {
      return { part: centerDist > 0.14 ? 'hair_side' : 'cheek', side };
    }
    if (relY < 0.355) {
      return { part: 'shoulder', side };
    }
    if (relY < 0.465) {
      return { part: centerDist > 0.13 ? 'hand' : 'chest', side };
    }
    if (relY < 0.585) {
      return { part: centerDist > 0.14 ? 'hand' : 'waist', side };
    }
    return { part: 'skirt', side };
  }

  function setStageAura(mode) {
    auraEl.className = `avatar-aura aura-${mode}`;
  }

  // Interactive multi-part tap on waifu
  pane.addEventListener('pointerdown', (e) => {
    const rect = pane.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    // In Pure Waifu Mode, tapping the top edge, portrait bottom blank area, or landscape outer
    // margins reveals the floating menu instead of triggering a body-part reaction.
    if (document.documentElement.dataset.waifuOnly === 'true') {
      const isLandscapePane = rect.width > rect.height;
      const inTopRevealBand = e.clientY <= 78;
      const inOuterSideMargin =
        isLandscapePane && (localX < rect.width * 0.18 || localX > rect.width * 0.82);
      const inPortraitBottomMargin = !isLandscapePane && localY > rect.height - 76;
      if (inTopRevealBand || inOuterSideMargin || inPortraitBottomMargin) {
        return;
      }
    }

    if (currentModel && typeof currentModel.focus === 'function') {
      lastManualFocusTs = performance.now();
      currentModel.focus(localX, localY);
    }

    const { part, side } = detectBodyPart(e, localX, localY, rect);
    const meta = BODY_PART_META[part] || BODY_PART_META.shoulder;
    const now = Date.now();

    if (part === lastTapPart && now - lastTapPartTs < 6500) {
      tapCombo += 1;
    } else {
      lastTapPart = part;
      tapCombo = 1;
    }
    lastTapPartTs = now;

    applyBodyPartImpulse(part, side);
    triggerMotion(meta.motions);
    triggerSvgReaction(meta.svgReact);
    spawnTapSpark(localX, localY, meta.spark);
    setEmotion(meta.emotion, 3400, meta.badge, meta.angelOverride || null);

    if (typeof onTap === 'function') {
      onTap({
        part,
        label: meta.badge,
        emotion: meta.emotion,
        combo: tapCombo,
        side,
        isFallbackSvg,
        angelOverride: meta.angelOverride || null,
      });
    }
  });

  // Handle WebGL context loss on memory-constrained old tablets
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    console.warn('[Live2D] WebGL context lost, switching to SVG fallback');
    showSvgFallback('🌸 备用萌妹（显存已回收）');
  });

  // Resize observer + window resize & fullscreenchange fallback (debounced for old tablets)
  let resizeTimer = null;
  const scheduleFit = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!isFallbackSvg) fitModel();
    }, 80);
  };
  window.addEventListener('resize', scheduleFit);
  document.addEventListener('fullscreenchange', scheduleFit);
  if (typeof ResizeObserver === 'function' && pane) {
    const ro = new ResizeObserver(scheduleFit);
    ro.observe(pane);
  }

  // Pause rendering when browser tab goes to background to save battery/RAM
  document.addEventListener('visibilitychange', () => {
    if (!pixiApp) return;
    if (document.hidden) {
      pixiApp.stop();
    } else {
      pixiApp.start();
    }
  });

  function setNightMode(nextNight) {
    isNightMode = Boolean(nextNight);
    if (pixiApp && pixiApp.ticker) {
      pixiApp.ticker.maxFPS = getTargetMaxFps();
    }
  }

  function setDeepSleep(nextSleep) {
    isDeepSleep = Boolean(nextSleep);
    if (pixiApp && pixiApp.ticker) {
      pixiApp.ticker.maxFPS = getTargetMaxFps();
    }
    if (isDeepSleep && !emotionTimer) {
      setEmotion('sleepy', 0, '💤 休眠中');
    } else if (!isDeepSleep && currentEmotion === 'sleepy' && !emotionTimer) {
      setEmotion(defaultIdleEmotion, 0);
    }
  }

  return {
    loadModel,
    resize: fitModel,
    setMouthOpen,
    setEmotion,
    setDefaultIdleEmotion,
    setNightMode,
    setDeepSleep,
    triggerMotion,
    setStageAura,
    getState: () => ({ currentEmotion, defaultIdleEmotion, isFallbackSvg, activePresetKey, activeCustomUrl }),
  };
}
