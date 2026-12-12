// Large Little Dinosaur Pop-Out Stage Controller
// Uses @starting-style + transition-behavior: allow-discrete with runtime probe
// and [data-closing] exit fallback for older Android Chrome / Firefox.

let supportsDisplayTransition;

function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (typeof window === 'undefined' || !window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  try {
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  } catch {
    supportsDisplayTransition = false;
    return false;
  }
}

export function createDinoStage() {
  const popupEl = document.getElementById('dino-popup');
  const badgeEl = document.getElementById('dino-popup-badge');

  let hideDelayTimer = null;
  let stageSeq = 0;

  function clearHideDelay() {
    if (hideDelayTimer) {
      clearTimeout(hideDelayTimer);
      hideDelayTimer = null;
    }
  }

  function show({ badgeText = '', speaking = true } = {}) {
    if (!popupEl) return;
    stageSeq += 1;
    clearHideDelay();
    popupEl.removeAttribute('data-closing');
    popupEl.hidden = false;
    popupEl.classList.toggle('is-speaking', Boolean(speaking));

    if (badgeEl) {
      const clean = String(badgeText || '').trim();
      badgeEl.textContent = clean;
      badgeEl.hidden = !clean;
    }
  }

  async function runExitTransition(mySeq) {
    if (!popupEl || mySeq !== stageSeq) return;
    const useNativeDiscrete = canTransitionDisplay();

    if (useNativeDiscrete) {
      popupEl.hidden = true;
    } else {
      popupEl.setAttribute('data-closing', '');
    }

    const animations = typeof popupEl.getAnimations === 'function' ? popupEl.getAnimations() : [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 700)),
      ]);
    } else if (!useNativeDiscrete) {
      await new Promise((r) => setTimeout(r, 460));
    }

    if (mySeq !== stageSeq) return;
    if (popupEl.hasAttribute('data-closing')) {
      popupEl.removeAttribute('data-closing');
      popupEl.hidden = true;
    }
  }

  function hide({ delayMs = 260 } = {}) {
    if (!popupEl || popupEl.hidden) return;
    const mySeq = ++stageSeq;
    clearHideDelay();
    popupEl.classList.remove('is-speaking');

    if (delayMs > 0) {
      hideDelayTimer = setTimeout(() => {
        hideDelayTimer = null;
        runExitTransition(mySeq);
      }, delayMs);
    } else {
      runExitTransition(mySeq);
    }
  }

  function hideImmediate() {
    if (!popupEl) return;
    stageSeq += 1;
    clearHideDelay();
    popupEl.classList.remove('is-speaking');
    popupEl.removeAttribute('data-closing');
    popupEl.hidden = true;
  }

  return {
    show,
    hide,
    hideImmediate,
    isVisible: () => Boolean(popupEl && !popupEl.hidden && !popupEl.hasAttribute('data-closing')),
  };
}
