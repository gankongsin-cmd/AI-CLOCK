import { LLM_ENDPOINTS, hasCloudLlm } from './config.js';
import { getChineseNowSummary } from './clock.js';

const MAX_HISTORY_MESSAGES = 12; // 6 turns, keeps memory & token cost tiny
const VALID_EMOTIONS = new Set(['happy', 'shy', 'surprised', 'thinking', 'sleepy', 'sad', 'normal']);

export function parseEmotionReply(rawText) {
  const trimmed = String(rawText || '').trim();
  const match = trimmed.match(/^\[([a-z_]+)\]\s*/i);
  let emotion = 'normal';
  let text = trimmed;

  if (match) {
    const tag = match[1].toLowerCase();
    if (VALID_EMOTIONS.has(tag)) {
      emotion = tag;
    }
    text = trimmed.slice(match[0].length).trim();
  }

  text = text.replace(/[*_`#]/g, '').trim();
  return { emotion, text: text || '嗯嗯，我在听呢~' };
}

function buildDemoReply(userText, cfg) {
  const name = cfg.name || '爱莉';
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const t = userText.trim();

  if (/几点|时间|日期|星期/.test(t)) {
    return `[happy] 现在是 ${hh} 点 ${mm} 分啦，${getChineseNowSummary()}，记得照顾好自己哦！`;
  }
  if (/早安|早上好/.test(t)) {
    return `[happy] 主人早安呀！今天 ${name} 也会乖乖在桌面上陪你一整天呢！`;
  }
  if (/晚安|睡觉|困/.test(t)) {
    return `[sleepy] 晚安啦主人，盖好被子早点睡，明天醒来我还在桌子上等你哦~`;
  }
  if (/可爱|喜欢|乖|好看|棒/.test(t)) {
    return `[shy] 呜哇，被主人夸得脸都红啦，嘿嘿，那我要更努力陪着你才行！`;
  }
  if (/累|辛苦|烦|难过|压力/.test(t)) {
    return `[sad] 摸摸头呀，累了就伸个懒腰喝口温水，${name} 一直在这里听你说话呢。`;
  }
  if (/你是谁|名字|介绍/.test(t)) {
    return `[happy] 我是住在你桌面上的 ${name} 呀！填上 DeepSeek 密钥之后我就能变得超级聪明啦！`;
  }

  const samples = [
    `[happy] 收到啦！现在还是演示模式呢，去右上角设置里填上 DeepSeek 或硅基流动密钥，我就能真正陪你畅聊啦！`,
    `[shy] 嘿嘿，我听到你说“${t.slice(0, 14)}”啦~ 在设置里接上云端 API，我就能用更聪明的脑袋回答你哦！`,
    `[surprised] 哇，主人居然主动跟我搭话了！现在的语音和口型同步效果还满意吗？`,
  ];
  return samples[Math.floor(Math.random() * samples.length)];
}

export function createBrainController() {
  let history = [];

  function resetHistory() {
    history = [];
  }

  async function ask(userText, cfg) {
    const cleanInput = String(userText || '').trim();
    if (!cleanInput) {
      return { emotion: 'normal', text: '' };
    }

    if (!hasCloudLlm(cfg)) {
      // Friendly local demo mode when API key is not set yet
      await new Promise((r) => setTimeout(r, 260));
      return parseEmotionReply(buildDemoReply(cleanInput, cfg));
    }

    const systemContent = [
      cfg.persona || '',
      `当前真实时间：${getChineseNowSummary()}。`,
      `你的名字是：${cfg.name || '爱莉'}。`,
      '请务必用口语化中文回复，简洁可爱，适合语音播报，并在最开头附带一个情绪标签如 [happy]。',
    ]
      .filter(Boolean)
      .join('\n');

    const messages = [
      { role: 'system', content: systemContent },
      ...history.slice(-MAX_HISTORY_MESSAGES),
      { role: 'user', content: cleanInput },
    ];

    const proxy = (cfg.proxyUrl || '').trim().replace(/\/+$/, '');
    let rawReply = '';

    if (proxy) {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.proxyToken && cfg.proxyToken.trim()) {
        headers['X-Access-Token'] = cfg.proxyToken.trim();
      }
      if (cfg.llmKey && cfg.llmKey.trim()) {
        headers.Authorization = `Bearer ${cfg.llmKey.trim()}`;
      }
      const res = await fetch(`${proxy}/api/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          provider: cfg.llmProvider,
          model: cfg.llmModel || LLM_ENDPOINTS[cfg.llmProvider]?.defaultModel || 'deepseek-chat',
          customUrl: cfg.llmCustomUrl || '',
          messages,
          temperature: 0.85,
          max_tokens: 180,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`云端代理对话失败 (${res.status}) ${errBody.slice(0, 80)}`);
      }
      const data = await res.json();
      rawReply = data.choices?.[0]?.message?.content || data.reply || '';
    } else {
      const endpoint =
        cfg.llmProvider === 'custom'
          ? (cfg.llmCustomUrl || '').trim()
          : LLM_ENDPOINTS[cfg.llmProvider]?.url || LLM_ENDPOINTS.deepseek.url;

      const model =
        (cfg.llmModel || '').trim() ||
        LLM_ENDPOINTS[cfg.llmProvider]?.defaultModel ||
        'deepseek-chat';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.llmKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.85,
          max_tokens: 180,
          stream: false,
        }),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`DeepSeek API 请求失败 (${res.status}) ${errBody.slice(0, 80)}`);
      }
      const data = await res.json();
      rawReply = data.choices?.[0]?.message?.content || '';
    }

    const parsed = parseEmotionReply(rawReply);

    history.push({ role: 'user', content: cleanInput });
    history.push({ role: 'assistant', content: parsed.text });
    if (history.length > MAX_HISTORY_MESSAGES) {
      history = history.slice(-MAX_HISTORY_MESSAGES);
    }

    return parsed;
  }

  return { ask, resetHistory };
}
