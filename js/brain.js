import {
  LLM_ENDPOINTS,
  clearMemoryState,
  hasCloudLlm,
  loadMemoryState,
  saveMemoryState,
} from './config.js?v=20261210d';
import { formatChineseClockPhrase, getChineseNowSummary, isBirthdayToday } from './clock.js?v=20261210d';

const LLM_TIMEOUT_MS = 18000;
const VALID_EMOTIONS = new Set(['happy', 'shy', 'surprised', 'thinking', 'sleepy', 'sad', 'normal']);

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

export function parseEmotionReply(rawText) {
  let working = String(rawText || '').trim();
  const newMemories = [];

  // Extract optional [remember:...] tags anywhere in response
  working = working.replace(/\[remember[:：]\s*([^\]]+)\]/gi, (_, mem) => {
    const clean = String(mem || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (clean) newMemories.push(clean);
    return '';
  }).trim();

  const match = working.match(/^\[([a-z_]+)\]\s*/i);
  let emotion = 'normal';
  let text = working;

  if (match) {
    const tag = match[1].toLowerCase();
    if (VALID_EMOTIONS.has(tag)) {
      emotion = tag;
    }
    text = working.slice(match[0].length).trim();
  }

  text = text.replace(/[*_`#]/g, '').trim();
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

function buildSystemPrompt(cfg, memoryState, weatherSummary = '') {
  const name = cfg.name || '爱莉';
  const master = cfg.masterName || '主人';
  const parts = [];

  if (cfg.persona) {
    parts.push(cfg.persona);
  }

  parts.push(`你的名字是：${name}。请称呼对方为「${master}」。`);
  parts.push(`当前真实时间：${getChineseNowSummary(cfg.timeFormat)}。`);
  if (weatherSummary) {
    parts.push(`【当地实时天气】\n${weatherSummary}`);
  }

  const gapHint = formatTimeGapHint(memoryState.updatedAt);
  if (gapHint) {
    parts.push(gapHint);
  }

  // Master profile section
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

  // Pinned / fixed long-term memories
  if (Array.isArray(cfg.fixedMemories) && cfg.fixedMemories.length > 0) {
    const bullets = cfg.fixedMemories.map((m, idx) => `${idx + 1}. ${m}`).join('\n');
    parts.push(`【必须牢记的固定记忆】\n${bullets}`);
  }

  // Rolling conversation summary from earlier evicted turns
  if (memoryState.summary) {
    parts.push(`【近期聊过的事情摘要】\n${memoryState.summary}`);
  }

  const formatRules = [
    '请务必用口语化中文回复，简洁可爱，适合语音播报，并在最开头附带一个情绪标签如 [happy]。',
  ];
  if (cfg.autoRemember) {
    formatRules.push(
      `如果${master}明确让你记住某个长期信息（如喜好、习惯、宠物、纪念日、重要约定），请在回复最末尾追加一个隐藏标签 [remember:简短记忆内容]（不超过30字，不要在正文里念出标签）；普通闲聊不要加此标签。`
    );
  }
  parts.push(formatRules.join('\n'));

  return parts.filter(Boolean).join('\n\n');
}

function buildDemoReply(userText, cfg, weatherSnapshot = null) {
  const name = cfg.name || '爱莉';
  const master = cfg.masterName || '主人';
  const now = new Date();
  const t = userText.trim();

  // Demo support for voice "记住..." command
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
    const rainTip =
      s.isRain || (Number.isFinite(s.next3hRainProb) && s.next3hRainProb >= 40)
        ? `，未来三小时降雨概率百分之${s.next3hRainProb ?? 70}，出门记得带伞哦`
        : Number.isFinite(s.next3hRainProb)
          ? `，未来三小时降雨概率百分之${s.next3hRainProb}`
          : '';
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
  if (/可爱|喜欢|乖|好看|棒/.test(t)) {
    return `[shy] 呜哇，被${master}夸得脸都红啦，嘿嘿，那我要更努力陪着你才行！`;
  }
  if (/累|辛苦|烦|难过|压力/.test(t)) {
    return `[sad] 摸摸头呀${master}，累了就伸个懒腰喝口温水，${name} 一直在这里听你说话呢。`;
  }
  if (/你是谁|名字|介绍/.test(t)) {
    return `[happy] 我是住在你桌面上的 ${name} 呀！填上 DeepSeek 或硅基流动密钥之后我就能变得超级聪明啦！`;
  }

  const samples = [
    `[happy] 收到啦${master}！现在还是演示模式呢，去右上角设置里填上 DeepSeek 或硅基流动密钥，我就能真正陪你畅聊啦！`,
    `[shy] 嘿嘿，我听到${master}说“${t.slice(0, 14)}”啦~ 接上云端 API 后我就能记住更多我们聊过的话题哦！`,
    `[surprised] 哇，${master}主动跟我说话了！现在纯语音交互和口型同步效果还满意吗？`,
  ];
  return samples[Math.floor(Math.random() * samples.length)];
}

async function callLlmEndpoint(messages, cfg, { temperature = 0.85, maxTokens = 180 } = {}) {
  const proxy = (cfg.proxyUrl || '').trim().replace(/\/+$/, '');

  if (proxy) {
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.proxyToken && cfg.proxyToken.trim()) {
      headers['X-Access-Token'] = cfg.proxyToken.trim();
    }
    if (cfg.llmKey && cfg.llmKey.trim()) {
      headers.Authorization = `Bearer ${cfg.llmKey.trim()}`;
    }
    const res = await fetchWithTimeout(`${proxy}/api/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: cfg.llmProvider,
        model: cfg.llmModel || LLM_ENDPOINTS[cfg.llmProvider]?.defaultModel || 'deepseek-chat',
        customUrl: cfg.llmCustomUrl || '',
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`云端代理对话失败 (${res.status}) ${errBody.slice(0, 80)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || data.reply || '';
  }

  const endpoint =
    cfg.llmProvider === 'custom'
      ? (cfg.llmCustomUrl || '').trim()
      : LLM_ENDPOINTS[cfg.llmProvider]?.url || LLM_ENDPOINTS.deepseek.url;

  if (!endpoint) {
    throw new Error('自定义对话接口地址未填写');
  }

  const model =
    (cfg.llmModel || '').trim() ||
    LLM_ENDPOINTS[cfg.llmProvider]?.defaultModel ||
    'deepseek-chat';

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.llmKey.trim()}`,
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
    throw new Error(`LLM API 请求失败 (${res.status}) ${errBody.slice(0, 80)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

export function createBrainController(initialCfg) {
  let memoryState = initialCfg?.persistContext
    ? loadMemoryState()
    : { history: [], summary: '', updatedAt: 0 };
  let summarizing = false;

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
    if (summarizing || !evictedMessages.length || !hasCloudLlm(cfg)) return;
    summarizing = true;
    try {
      const master = cfg.masterName || '主人';
      const transcript = evictedMessages
        .map((m) => `${m.role === 'user' ? master : cfg.name || '爱莉'}：${m.content.replace(/^\[[a-z_]+\]\s*/i, '')}`)
        .join('\n');

      const prompt = [
        '请将“已有摘要”和“新增历史对话”合并压缩为一段简洁的中文记忆摘要（控制在 120 字以内，只保留有价值的事实、情绪和未完话题，不要输出客套话或项目符号）：',
        memoryState.summary ? `已有摘要：${memoryState.summary}` : '已有摘要：无',
        `新增历史对话：\n${transcript}`,
      ].join('\n\n');

      const raw = await callLlmEndpoint(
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

    // Preserve [emotion] prefix in assistant history so LLM maintains tag format across multi-turn chats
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

  async function ask(userText, cfg, { weatherSummary = '', weatherSnapshot = null } = {}) {
    const cleanInput = String(userText || '').trim();
    if (!cleanInput) {
      return { emotion: 'normal', text: '', newMemories: [] };
    }

    if (!hasCloudLlm(cfg)) {
      await new Promise((r) => setTimeout(r, 220));
      const parsed = parseEmotionReply(buildDemoReply(cleanInput, cfg, weatherSnapshot));
      recordTurn(cleanInput, parsed, cfg);
      return parsed;
    }

    const maxMsgs = (Number(cfg?.contextTurns) || 8) * 2;
    const systemContent = buildSystemPrompt(cfg, memoryState, weatherSummary);
    const messages = [
      { role: 'system', content: systemContent },
      ...memoryState.history.slice(-maxMsgs).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: cleanInput },
    ];

    const rawReply = await callLlmEndpoint(messages, cfg, { temperature: 0.85, maxTokens: 180 });
    const parsed = parseEmotionReply(rawReply);
    recordTurn(cleanInput, parsed, cfg);
    return parsed;
  }

  return {
    ask,
    clearContext,
    resetHistory: clearContext,
    setSummary,
    syncPersistence,
    getMemorySnapshot,
  };
}
