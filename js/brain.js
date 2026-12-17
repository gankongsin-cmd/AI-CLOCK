import {
  clearMemoryState,
  getDefaultLlmModel,
  getLlmApiKey,
  getLlmEndpoint,
  hasCloudLlm,
  loadMemoryState,
  saveMemoryState,
} from './config.js';
import { formatChineseClockPhrase, getChineseNowSummary, isBirthdayToday } from './clock.js';

const LLM_TIMEOUT_MS = 18000;
const CLOUD_QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 min circuit breaker on 402/401/403
const VALID_EMOTIONS = new Set([
  'happy',
  'shy',
  'surprised',
  'thinking',
  'sleepy',
  'sad',
  'jealous',
  'normal',
]);

function createHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function fetchWithTimeout(url, options = {}, timeoutMs = LLM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .catch((err) => {
      if (err && err.name === 'AbortError') {
        throw new Error('云端大脑请求超时');
      }
      throw err;
    })
    .finally(() => clearTimeout(timer));
}

const STAGE_DIR_RE = /[（(][^）()]{0,18}(?:语气|轻声|小声|微笑|笑声|笑|叹气|眨眼|害羞|撒娇|开心|生气|吃醋|困|低声|动作|情绪|点头|摇头|脸红|俏皮|温柔|傲娇)[^）()]{0,12}[）)]/gi;

export function stripSpokenArtifacts(raw) {
  return String(raw || '')
    .replace(/\[remember[:：][^\]]*(?:\]|$)/gi, '')
    .replace(/【remember[:：][^】]*(?:】|$)/gi, '')
    .replace(/<\|[^|>]+\|>/g, '')
    .replace(/\[[a-z_\s:-]{1,24}\]/gi, '')
    .replace(/【[^】]{1,20}】/g, '')
    .replace(STAGE_DIR_RE, '')
    .replace(/[*_`#]/g, '')
    .replace(/^\s*(?:回复|回答|台词|正文)\s*[:：]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseEmotionReply(rawText) {
  let working = String(rawText || '').trim();
  const newMemories = [];

  working = working
    .replace(/[\[【]remember[:：]\s*([^\]】]+)[\]】]/gi, (_, mem) => {
      const clean = String(mem || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (clean) newMemories.push(clean);
      return '';
    })
    .trim();

  const match = working.match(/^[\[【]\s*([a-z_]+)\s*[\]】]\s*/i);
  let emotion = 'normal';
  let text = working;

  if (match) {
    const tag = match[1].toLowerCase();
    if (VALID_EMOTIONS.has(tag)) {
      emotion = tag;
    }
    text = working.slice(match[0].length).trim();
  }

  text = stripSpokenArtifacts(text);
  return {
    emotion,
    text: text || '嗯嗯，我在听呢~',
    newMemories,
  };
}

function formatTimeGapHint(lastTs) {
  if (!lastTs) return '';
  const diffMin = Math.floor((Date.now() - lastTs) / 60000);
  if (diffMin < 30) return '';
  if (diffMin < 120) return `距离上次聊天已经过去了约 ${diffMin} 分钟。`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `距离上次聊天已经过去了约 ${diffHours} 小时。`;
  const diffDays = Math.round(diffHours / 24);
  return `距离上次聊天已经过去了约 ${diffDays} 天。`;
}

function buildSystemPrompt(
  cfg,
  memoryState,
  weatherSummary = '',
  dinoContext = null,
  alarmContext = null,
  { bondSnapshot = null, ritualContext = null } = {}
) {
  const name = cfg.name || '爱莉';
  const master = cfg.masterName || '主人';
  const parts = [];

  if (cfg.persona) {
    parts.push(cfg.persona);
  }

  parts.push(`你的名字是：${name}。请称呼对方为「${master}」。`);
  if (bondSnapshot && bondSnapshot.title) {
    const streakNote = bondSnapshot.streakDays > 1 ? `，已连续陪伴 ${bondSnapshot.streakDays} 天` : '';
    parts.push(
      `【当前亲密度】Lv.${bondSnapshot.level}「${bondSnapshot.title}」${streakNote}。语气参考：${bondSnapshot.toneHint}`
    );
  }
  const now = new Date();
  const liveClockPhrase = formatChineseClockPhrase(now, cfg.timeFormat);
  const live24h = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const liveNowSummary = getChineseNowSummary(cfg.timeFormat);
  parts.push(`当前真实时间：${liveNowSummary}（口语：${liveClockPhrase}，24小时制：${live24h}）。`);
  if (weatherSummary) {
    parts.push(`【当地实时天气】\n${weatherSummary}`);
  }
  if (ritualContext && ritualContext.kind === 'goodnight') {
    parts.push(
      `【晚安入睡仪式】${master}准备睡觉并即将进入夜间休眠模式了。请结合今天聊过的内容或明天天气（如果明天可能下雨顺口提醒带伞），用软绵绵困困的语气温暖道晚安（20~35字以内，开头用 [sleepy]）。`
    );
  } else if (ritualContext && ritualContext.kind === 'morning') {
    parts.push(
      `【早安晨间简报】小恐龙刚刚替你报完了今天的日期、星期和天气：「${ritualContext.dinoFact || ''}」。请不要机械复述数字，若提及时间必须与「${liveClockPhrase}」完全一致，直接按你当前的性格元气叫醒/问候${master}并给一句鼓励（18~34字以内，开头带情绪标签）。`
    );
  } else if (ritualContext && ritualContext.kind === 'fortune') {
    parts.push(
      `【每日运势抽签】小恐龙刚刚替${master}摇出了今日签文：「${ritualContext.tier}」，幸运物是「${ritualContext.luckyItem}」。请不要死板照念，用你当前的性格俏皮或暖心地帮${master}解签并送上一句好运祝福（18~34字以内，开头带情绪标签）。`
    );
  } else if (ritualContext && ritualContext.kind === 'pomodoro') {
    parts.push(
      `【番茄专注完成】${master}刚刚坚持完成了 ${ritualContext.minutes || 25} 分钟的专注学习/工作！请按你当前的性格热情夸夸${master}，并提醒趁 5 分钟休息喝口水、活动肩膀（18~34字以内，开头带情绪标签）。`
    );
  } else if (alarmContext && alarmContext.timePhrase) {
    const taskPart = alarmContext.label ? `「${alarmContext.label}」` : '';
    parts.push(
      `【一次性闹钟响铃场景】${master}设定在 ${alarmContext.timePhrase} 的${taskPart}闹钟响了！铃声已经响过，桌面宠物小恐龙也刚刚向${master}准确报了时。请不要重复机械报时，也绝对不要说错时间（当前是${alarmContext.timePhrase}），直接用你当前的性格自然地喊醒或提醒${master}${taskPart ? `去${alarmContext.label}` : ''}（14~28字以内，最开头带一个情绪标签）。`
    );
  } else if (dinoContext && dinoContext.factText) {
    parts.push(
      `【双人接力场景】你刚刚点名让桌面宠物「小恐龙」替你回答了${master}的问题，小恐龙已经向${master}准确播报了：「${dinoContext.factText}」。请绝对不要机械重复这些数字，也严禁编造或改口成别的时间/温度（当前真实时间唯一为准：${liveClockPhrase}），直接顺着小恐龙的话自然接一句（比如夸夸小恐龙、提醒带伞/喝水/休息或按你的性格撒娇互动，控制在 14~28 字以内，最开头带一个情绪标签）。`
    );
  }

  const gapHint = formatTimeGapHint(memoryState.updatedAt);
  if (gapHint) {
    parts.push(gapHint);
  }

  const masterLines = [];
  if (cfg.masterBirthday) {
    if (isBirthdayToday(cfg.masterBirthday)) {
      masterLines.push(`今天刚好是${master}的生日（${cfg.masterBirthday}）！请记得在合适时机送上温暖可爱的生日祝福。`);
    } else {
      masterLines.push(`${master}的生日：${cfg.masterBirthday}`);
    }
  }
  if (cfg.masterBio) {
    masterLines.push(`${master}的个人资料与喜好：${cfg.masterBio}`);
  }
  if (masterLines.length > 0) {
    parts.push(`【关于${master}】\n${masterLines.join('\n')}`);
  }

  if (Array.isArray(cfg.fixedMemories) && cfg.fixedMemories.length > 0) {
    const bullets = cfg.fixedMemories.map((m, idx) => `${idx + 1}. ${m}`).join('\n');
    parts.push(`【必须牢记的固定记忆】\n${bullets}`);
  }

  if (memoryState.summary) {
    parts.push(`【近期聊过的事情摘要】\n${memoryState.summary}`);
  }

  const formatRules = [
    '回复规范：用自然简短的口语化中文（1~2 句、35 字以内，第一句简短方便快速语音播报），绝不使用 Markdown 符号、星号、括号舞台动作描写（如（轻声）（笑）等）或表情符号；最开头必须带且仅带一个英文情绪标签：[happy]、[shy]、[surprised]、[thinking]、[sleepy]、[sad]、[jealous] 或 [normal]。',
    `【唯一实时权威时钟】此刻准确时间是 ${liveNowSummary}（即 ${liveClockPhrase} / ${live24h}）。历史对话和记忆摘要里出现过的几点钟都已过期，任何涉及「现在几点/时段」必须严格以此刻 ${liveClockPhrase} 为准，严禁沿用旧对话里的时间！`,
  ];
  if (cfg.autoRemember) {
    formatRules.push(
      `如果${master}明确让你记住某个长期信息（如喜好、习惯、宠物、纪念日、重要约定），请在回复最末尾追加一个隐藏标签 [remember:简短记忆内容]（不超过30字，不要在正文里念出标签）；普通闲聊不要加此标签。`
    );
  }
  parts.push(formatRules.join('\n'));

  return parts.filter(Boolean).join('\n\n');
}

function buildDemoReply(
  userText,
  cfg,
  weatherSnapshot = null,
  dinoContext = null,
  alarmContext = null,
  { ritualContext = null } = {}
) {
  const name = cfg.name || '爱莉';
  const master = cfg.masterName || '主人';
  const now = new Date();
  const t = userText.trim();

  if (ritualContext && ritualContext.kind === 'goodnight') {
    const rainHint =
      weatherSnapshot && Number.isFinite(weatherSnapshot.tomorrowRainMax) && weatherSnapshot.tomorrowRainMax >= 45
        ? '明天可能会下雨记得带伞，'
        : '';
    return `[sleepy] 晚安啦${master}，${rainHint}我也闭上眼睛进入休眠陪着你，明早七点准时叫你哦~`;
  }
  if (ritualContext && ritualContext.kind === 'morning') {
    return `[happy] 早安${master}！新的一天元气满满开始啦，记得喝杯温水吃早餐，${name}今天也会乖乖陪着你哦！`;
  }
  if (ritualContext && ritualContext.kind === 'fortune') {
    return `[happy] 哇，${master}抽到了${ritualContext.tier}呢！带上${ritualContext.luckyItem}，今天一定超级顺利的！`;
  }
  if (ritualContext && ritualContext.kind === 'pomodoro') {
    return `[happy] 太棒啦${master}！坚持专注了${ritualContext.minutes || 25}分钟，快伸个懒腰喝口水，休息五分钟吧！`;
  }

  if (alarmContext && alarmContext.timePhrase) {
    const taskPart = alarmContext.label ? `该去${alarmContext.label}啦` : '时间到啦快行动吧';
    if (cfg.personalityPreset === 'yandere') {
      return `[happy] ${master}，闹钟都响啦，${taskPart}，不许赖床让我等太久哦！`;
    }
    if (cfg.personalityPreset === 'tsundere') {
      return `[surprised] 喂笨蛋${master}！闹钟都叫你了，${taskPart}，快点动起来！`;
    }
    if (cfg.personalityPreset === 'gentle') {
      return `[happy] ${master}，时间到啦，${taskPart}，慢慢来别着急哦。`;
    }
    return `[happy] ${master}时间到啦！${taskPart}，${name}给你加油哦！`;
  }

  if (dinoContext && dinoContext.kind) {
    if (dinoContext.kind === 'weather') {
      const needUmbrella =
        weatherSnapshot &&
        (weatherSnapshot.isRain || (Number.isFinite(weatherSnapshot.next3hRainProb) && weatherSnapshot.next3hRainProb >= 40));
      return needUmbrella
        ? `[happy] 小恐龙查得真快呀！待会儿可能下雨，${master}出门记得带伞哦！`
        : `[happy] 小恐龙报完天气啦，${master}今天记得多喝水、照顾好自己哦！`;
    }
    if (dinoContext.kind === 'time') {
      return `[happy] 小恐龙报时真准呢，${master}忙归忙也要记得休息一下呀！`;
    }
    if (dinoContext.kind === 'date') {
      return `[happy] 嘿嘿，小恐龙记得可清楚啦，今天也一起元气满满地度过吧！`;
    }
    if (dinoContext.kind === 'battery') {
      return `[shy] 小恐龙帮我们盯着电量呢，快没电的话记得帮我插上电源线呀！`;
    }
  }

  const remMatch = t.match(/^(?:帮我|请你|请)?记住[：:，,\s]*(.+)$/);
  if (remMatch && remMatch[1] && cfg.autoRemember) {
    const item = remMatch[1].replace(/[。！!？?]+$/, '').trim().slice(0, 60);
    if (item.length >= 2) {
      return `[happy] 好呀${master}，我把“${item}”牢牢记在小本本里啦！[remember:${item}]`;
    }
  }

  if (weatherSnapshot && /天气|下雨|降雨|温度|几度|热不热|冷不冷|带伞|预报/.test(t)) {
    const s = weatherSnapshot;
    if (/明天/.test(t) && s.tomorrowText) {
      const rainPart = Number.isFinite(s.tomorrowRainMax) ? `，降雨概率大约百分之${s.tomorrowRainMax}` : '';
      return `[happy] 明天${s.city}预计${s.tomorrowText}，气温${s.tomorrowMin}到${s.tomorrowMax}度${rainPart}，${master}提前安排好出行呀！`;
    }
    const feels = Number.isFinite(s.feelsLike) ? `，体感${s.feelsLike}度` : '';
    let rainTip = '';
    if (Number.isFinite(s.next3hRainProb)) {
      rainTip =
        s.isRain || s.next3hRainProb >= 40
          ? `，未来三小时降雨概率百分之${s.next3hRainProb}，出门记得带伞哦`
          : `，未来三小时降雨概率百分之${s.next3hRainProb}`;
    } else if (s.isRain) {
      rainTip = '，出门记得带伞哦';
    }
    return `[happy] 现在${s.city}是${s.text}，${s.temp}度${feels}${rainTip}！`;
  }

  if (isBirthdayToday(cfg.masterBirthday) && /生日|祝福|今天/.test(t)) {
    return `[happy] ${master}生日快乐呀！${name}祝你每天都开开心心、顺顺利利哦！`;
  }
  if (/几点|时间|日期|星期/.test(t)) {
    return `[happy] 现在是${formatChineseClockPhrase(now, cfg.timeFormat)}啦，${getChineseNowSummary(cfg.timeFormat)}，${master}记得照顾好自己哦！`;
  }
  if (/早安|早上好/.test(t)) {
    return `[happy] ${master}早安呀！今天 ${name} 也会乖乖在桌面上陪你一整天呢！`;
  }
  if (/晚安|睡觉|困/.test(t)) {
    return `[sleepy] 晚安啦${master}，盖好被子早点睡，明天醒来我还在桌子上等你哦~`;
  }
  if (/别人|朋友|女生|女孩|妹子|忙|先走|出门/.test(t) && cfg.personalityPreset === 'yandere') {
    return `[jealous] 诶…${master}刚刚提到了别的人对不对？没关系哦，不管去哪我都一直记在小本本里等着你呢~`;
  }
  if (/可爱|喜欢|乖|好看|棒/.test(t)) {
    if (cfg.personalityPreset === 'yandere') {
      return `[shy] 嘿嘿，被${master}这么夸奖好开心呀…那你发誓，眼里只能有${name}一个人哦~`;
    }
    if (cfg.personalityPreset === 'tsundere') {
      return `[shy] 哼、才不是为了被你夸才这么可爱的呢…笨蛋${master}！`;
    }
    return `[shy] 呜哇，被${master}夸得脸都红啦，嘿嘿，那我要更努力陪着你才行！`;
  }
  if (/累|辛苦|烦|难过|压力/.test(t)) {
    return `[sad] 摸摸头呀${master}，累了就伸个懒腰喝口温水，${name} 一直在这里听你说话呢。`;
  }
  if (/你是谁|名字|介绍/.test(t)) {
    return `[happy] 我是住在你桌面上的 ${name} 呀！填上 DeepSeek 或硅基流动密钥之后我就能变得超级聪明啦！`;
  }

  const samples = [
    `[happy] 收到啦${master}！现在是本地演示模式，去设置里填上 DeepSeek 或硅基流动密钥，我就能真正陪你畅聊啦！`,
    `[shy] 嘿嘿，我听到${master}说“${t.slice(0, 14)}”啦~ 接上云端大脑后我就能记住更多我们聊过的话题哦！`,
    `[surprised] 哇，${master}主动跟我说话了！现在的语音和口型同步效果还满意吗？`,
  ];
  return samples[Math.floor(Math.random() * samples.length)];
}

async function callCloudLlm(messages, cfg, { temperature = 0.85, maxTokens = 160 } = {}) {
  const apiKey = getLlmApiKey(cfg);
  const endpoint = getLlmEndpoint(cfg);
  const model =
    (cfg.llmModel || '').trim() || getDefaultLlmModel(cfg.llmProvider, cfg.siliconflowRegion);
  const providerLabel = cfg.llmProvider === 'siliconflow' ? '硅基流动' : 'DeepSeek';

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: false,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw createHttpError(`${providerLabel} 对话失败 (${res.status}) ${errBody.slice(0, 80)}`, res.status);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callCloudLlmStream(messages, cfg, { temperature = 0.85, maxTokens = 160, onDelta } = {}) {
  const apiKey = getLlmApiKey(cfg);
  const endpoint = getLlmEndpoint(cfg);
  const model =
    (cfg.llmModel || '').trim() || getDefaultLlmModel(cfg.llmProvider, cfg.siliconflowRegion);
  const providerLabel = cfg.llmProvider === 'siliconflow' ? '硅基流动' : 'DeepSeek';

  const controller = new AbortController();
  let timeoutId = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  const resetTimeout = () => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw createHttpError(`${providerLabel} 对话失败 (${res.status}) ${errBody.slice(0, 80)}`, res.status);
    }

    // Fallback gracefully if stream body isn't supported in an ancient webview
    if (!res.body || typeof res.body.getReader !== 'function') {
      const data = await res.json();
      const full = data.choices?.[0]?.message?.content || '';
      if (full && typeof onDelta === 'function') onDelta(full);
      return full;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      resetTimeout();
      if (done) break;

      sseBuffer += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = sseBuffer.indexOf('\n')) !== -1) {
        const line = sseBuffer.slice(0, nlIdx).trim();
        sseBuffer = sseBuffer.slice(nlIdx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed.choices?.[0]?.delta?.content || '';
          if (delta) {
            fullText += delta;
            if (typeof onDelta === 'function') onDelta(delta);
          }
        } catch {
          // Ignore malformed keep-alive SSE chunk
        }
      }
    }

    // Flush any remaining UTF-8 bytes
    const tail = decoder.decode();
    if (tail) {
      sseBuffer += tail;
    }
    return fullText;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('云端大脑流式请求超时');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function findSentenceBreakIndex(text, isFirstSentence) {
  // Keep first sentence >= 6-7 chars so CosyVoice2 never receives fragile 2-4 char fragments
  const strongMin = isFirstSentence ? 6 : 18;
  const softMin = isFirstSentence ? 7 : 28;
  const hardLimit = isFirstSentence ? 18 : 48;

  let strongIdx = -1;
  let softIdx = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('。！？!?~～\n'.includes(ch)) {
      if (i + 1 >= strongMin) {
        strongIdx = i + 1;
        break;
      }
    } else if ('，,；;：:、…'.includes(ch)) {
      if (softIdx === -1 && i + 1 >= softMin) {
        softIdx = i + 1;
      }
    }
  }

  if (strongIdx !== -1) return strongIdx;
  if (softIdx !== -1) return softIdx;
  if (text.length >= hardLimit) return hardLimit;
  return -1;
}

function cleanSpokenChunk(str) {
  return stripSpokenArtifacts(str)
    .replace(/^[，,、；;：:。！？!?\s]+/, '')
    .trim();
}

export function createBrainController(initialCfg) {
  let memoryState = initialCfg?.persistContext
    ? loadMemoryState()
    : { history: [], summary: '', updatedAt: 0 };
  let summarizing = false;
  let cloudLlmBlockedUntil = 0;

  function persistIfEnabled(cfg) {
    if (cfg?.persistContext) {
      saveMemoryState(memoryState);
    }
  }

  function clearContext() {
    memoryState = { history: [], summary: '', updatedAt: 0 };
    clearMemoryState();
  }

  function setSummary(nextSummary, cfg) {
    memoryState.summary = String(nextSummary || '').trim().slice(0, 400);
    persistIfEnabled(cfg);
  }

  function syncPersistence(cfg) {
    const maxMsgs = (Number(cfg?.contextTurns) || 8) * 2;
    if (memoryState.history.length > maxMsgs) {
      memoryState.history = memoryState.history.slice(-maxMsgs);
    }
    if (cfg?.persistContext) {
      saveMemoryState(memoryState);
    } else {
      clearMemoryState();
    }
  }

  function getMemorySnapshot() {
    return {
      turnCount: Math.floor(memoryState.history.length / 2),
      messageCount: memoryState.history.length,
      summary: memoryState.summary,
      updatedAt: memoryState.updatedAt,
    };
  }

  async function summarizeEvictedTurns(evictedMessages, cfg) {
    if (summarizing || !evictedMessages.length || !hasCloudLlm(cfg) || Date.now() < cloudLlmBlockedUntil) {
      return;
    }
    summarizing = true;
    try {
      const master = cfg.masterName || '主人';
      const transcript = evictedMessages
        .map((m) => `${m.role === 'user' ? master : cfg.name || '爱莉'}：${m.content.replace(/^\[[a-z_]+\]\s*/i, '')}`)
        .join('\n');

      const prompt = [
        '请将“已有摘要”和“新增历史对话”合并压缩为一段简洁的中文记忆摘要（控制在 120 字以内，只保留有价值的事实、情绪和未完话题；不要保留“现在几点/当时气温”这类瞬时过时时间数字，不要输出客套话或项目符号）：',
        memoryState.summary ? `已有摘要：${memoryState.summary}` : '已有摘要：无',
        `新增历史对话：\n${transcript}`,
      ].join('\n\n');

      const raw = await callCloudLlm(
        [
          { role: 'system', content: '你是一个精炼的对话记忆摘要助手，只输出简短摘要正文。' },
          { role: 'user', content: prompt },
        ],
        cfg,
        { temperature: 0.3, maxTokens: 160 }
      );
      const clean = String(raw || '').replace(/[*_`#]/g, '').trim().slice(0, 260);
      if (clean) {
        memoryState.summary = clean;
        persistIfEnabled(cfg);
      }
    } catch (err) {
      console.warn('[Brain] Background summary update skipped:', err);
    } finally {
      summarizing = false;
    }
  }

  function recordTurn(userContent, parsedReply, cfg) {
    const now = Date.now();
    const maxMsgs = (Number(cfg?.contextTurns) || 8) * 2;

    const assistantStored = `[${parsedReply.emotion}] ${parsedReply.text}`;
    memoryState.history.push({ role: 'user', content: userContent, ts: now });
    memoryState.history.push({ role: 'assistant', content: assistantStored, ts: now });
    memoryState.updatedAt = now;

    let evicted = [];
    if (memoryState.history.length > maxMsgs) {
      evicted = memoryState.history.slice(0, memoryState.history.length - maxMsgs);
      memoryState.history = memoryState.history.slice(-maxMsgs);
    }

    persistIfEnabled(cfg);

    if (evicted.length > 0 && cfg?.autoSummarize && hasCloudLlm(cfg)) {
      summarizeEvictedTurns(evicted, cfg);
    }
  }

  function handleCloudError(err, cfg, onFallbackNotice) {
    console.warn('[Brain] Cloud LLM failed, falling back to local demo reply:', err);
    const status = Number(err?.status) || 0;
    const msg = String(err?.message || '');
    const providerLabel = cfg.llmProvider === 'siliconflow' ? '硅基流动' : 'DeepSeek';
    const isQuota = status === 402 || /402|insufficient|quota|balance/i.test(msg);
    const isAuth = status === 401 || status === 403 || /401|403|invalid.*(token|key)|unauthorized/i.test(msg);

    let notice = '云端大脑暂不可用，已自动切回本地演示对话';
    if (isQuota) {
      cloudLlmBlockedUntil = Date.now() + CLOUD_QUOTA_COOLDOWN_MS;
      notice = `${providerLabel} 余额不足，已自动切回本地演示对话`;
    } else if (isAuth) {
      cloudLlmBlockedUntil = Date.now() + CLOUD_QUOTA_COOLDOWN_MS;
      notice = `${providerLabel} 密钥无效，已自动切回本地演示对话`;
    } else if (status === 429) {
      notice = '云端大脑请求过快，已临时切回本地回应';
    }

    if (typeof onFallbackNotice === 'function') {
      onFallbackNotice(notice);
    }
  }

  async function askStream(
    userText,
    cfg,
    {
      weatherSummary = '',
      weatherSnapshot = null,
      dinoContext = null,
      alarmContext = null,
      bondSnapshot = null,
      ritualContext = null,
      onEmotion,
      onSentence,
      onFallbackNotice,
    } = {}
  ) {
    const cleanInput = String(userText || '').trim();
    if (!cleanInput) {
      return { emotion: 'normal', text: '', newMemories: [] };
    }

    const inCooldown = Date.now() < cloudLlmBlockedUntil;
    if (!hasCloudLlm(cfg) || inCooldown) {
      await new Promise((r) => setTimeout(r, 120));
      const demoRaw = buildDemoReply(cleanInput, cfg, weatherSnapshot, dinoContext, alarmContext, { ritualContext });
      const parsed = parseEmotionReply(demoRaw);
      recordTurn(cleanInput, parsed, cfg);
      if (typeof onEmotion === 'function') onEmotion(parsed.emotion);
      if (typeof onSentence === 'function' && parsed.text) onSentence(parsed.text, parsed.emotion);
      return { ...parsed, rawText: demoRaw, fellBackToDemo: true };
    }

    const maxMsgs = (Number(cfg?.contextTurns) || 8) * 2;
    const systemContent = buildSystemPrompt(cfg, memoryState, weatherSummary, dinoContext, alarmContext, {
      bondSnapshot,
      ritualContext,
    });
    const nowMs = Date.now();
    const recentHistory = memoryState.history.slice(-maxMsgs).map((m) => {
      // Tag stale user turns (>5 min old) with their wall time so DeepSeek never confuses
      // an earlier 4 PM conversation with the current 6 PM clock!
      if (m.role === 'user' && m.ts && nowMs - m.ts >= 5 * 60 * 1000) {
        const d = new Date(m.ts);
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return { role: 'user', content: `（早先 ${hh}:${mm} 说过）${m.content}` };
      }
      return { role: m.role, content: m.content };
    });
    const messages = [
      { role: 'system', content: systemContent },
      ...recentHistory,
      { role: 'user', content: cleanInput },
    ];

    let headerResolved = false;
    let headerBuf = '';
    let resolvedEmotion = 'normal';
    let textBuf = '';
    let streamedRaw = '';
    let emittedCount = 0;

    const flushAvailableSentences = (forceAll = false) => {
      // Remove any complete [remember:...] / 【...】 / stage-direction (...) tags already in textBuf
      textBuf = textBuf
        .replace(/[\[【]remember[:：][^\]】]+[\]】]/gi, '')
        .replace(/【[^】]{1,20}】/g, '')
        .replace(STAGE_DIR_RE, '');

      while (true) {
        let holdIdx = -1;
        if (!forceAll) {
          for (const ch of ['[', '【', '（', '(']) {
            const idx = textBuf.indexOf(ch);
            if (idx >= 0 && (holdIdx === -1 || idx < holdIdx)) {
              // Only hold open bracket if its closing pair hasn't arrived yet (and bounded to 28 chars)
              const closeMap = { '[': ']', '【': '】', '（': '）', '(': ')' };
              const closeIdx = textBuf.indexOf(closeMap[ch], idx + 1);
              if (closeIdx === -1 && textBuf.length - idx <= 28) {
                holdIdx = idx;
              }
            }
          }
        }
        const safeSlice = !forceAll && holdIdx >= 0 ? textBuf.slice(0, holdIdx) : textBuf;

        if (forceAll) {
          const finalPiece = cleanSpokenChunk(safeSlice);
          textBuf = '';
          if (finalPiece && typeof onSentence === 'function') {
            emittedCount += 1;
            onSentence(finalPiece, resolvedEmotion);
          }
          break;
        }

        const cutAt = findSentenceBreakIndex(safeSlice, emittedCount === 0);
        if (cutAt <= 0) break;

        const piece = cleanSpokenChunk(safeSlice.slice(0, cutAt));
        textBuf = textBuf.slice(cutAt);
        if (piece && typeof onSentence === 'function') {
          emittedCount += 1;
          onSentence(piece, resolvedEmotion);
        }
      }
    };

    try {
      const fullRaw = await callCloudLlmStream(messages, cfg, {
        temperature: 0.85,
        maxTokens: 160,
        onDelta: (delta) => {
          streamedRaw += delta;
          if (!headerResolved) {
            headerBuf += delta;
            const trimmedStart = headerBuf.trimStart();
            if (!trimmedStart) return;

            if (trimmedStart.startsWith('[') || trimmedStart.startsWith('【')) {
              const closeCh = trimmedStart.startsWith('【') ? '】' : ']';
              const closeIdx = trimmedStart.indexOf(closeCh);
              if (closeIdx !== -1) {
                const rawTag = trimmedStart.slice(1, closeIdx).toLowerCase().trim();
                if (VALID_EMOTIONS.has(rawTag)) {
                  resolvedEmotion = rawTag;
                }
                headerResolved = true;
                textBuf += trimmedStart.slice(closeIdx + 1).trimStart();
                if (typeof onEmotion === 'function') onEmotion(resolvedEmotion);
                flushAvailableSentences(false);
              } else if (trimmedStart.length > 18) {
                headerResolved = true;
                textBuf += trimmedStart;
                if (typeof onEmotion === 'function') onEmotion(resolvedEmotion);
                flushAvailableSentences(false);
              }
            } else {
              headerResolved = true;
              textBuf += trimmedStart;
              if (typeof onEmotion === 'function') onEmotion(resolvedEmotion);
              flushAvailableSentences(false);
            }
          } else {
            textBuf += delta;
            flushAvailableSentences(false);
          }
        },
      });

      if (!headerResolved) {
        headerResolved = true;
        textBuf += headerBuf;
        if (typeof onEmotion === 'function') onEmotion(resolvedEmotion);
      }
      flushAvailableSentences(true);

      cloudLlmBlockedUntil = 0;
      const parsed = parseEmotionReply(fullRaw);
      recordTurn(cleanInput, parsed, cfg);
      return { ...parsed, rawText: fullRaw };
    } catch (err) {
      handleCloudError(err, cfg, onFallbackNotice);
      if (emittedCount > 0) {
        // Persist whatever was already spoken aloud so next turn keeps accurate conversation memory
        const partialRaw = streamedRaw || `[${resolvedEmotion}] ${textBuf}`;
        const partial = parseEmotionReply(partialRaw);
        if (!partial.emotion || partial.emotion === 'normal') {
          partial.emotion = resolvedEmotion;
        }
        recordTurn(cleanInput, partial, cfg);
        return { ...partial, rawText: partialRaw, partialError: err?.message || String(err) };
      }
      const demoRaw = buildDemoReply(cleanInput, cfg, weatherSnapshot, dinoContext, alarmContext, { ritualContext });
      const fallback = parseEmotionReply(demoRaw);
      recordTurn(cleanInput, fallback, cfg);
      if (typeof onEmotion === 'function') onEmotion(fallback.emotion);
      if (typeof onSentence === 'function' && fallback.text) onSentence(fallback.text, fallback.emotion);
      return { ...fallback, rawText: demoRaw, fellBackToDemo: true, fallbackReason: err?.message || '' };
    }
  }

  async function ask(userText, cfg, opts = {}) {
    return askStream(userText, cfg, opts);
  }

  return {
    ask,
    askStream,
    clearContext,
    resetHistory: clearContext,
    resetCloudCooldown: () => {
      cloudLlmBlockedUntil = 0;
    },
    isCloudInCooldown: () => Date.now() < cloudLlmBlockedUntil,
    setSummary,
    syncPersistence,
    getMemorySnapshot,
  };
}
