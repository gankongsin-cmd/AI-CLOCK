// Companion Bond / Intimacy System, Daily Omikuji Fortune & Dual-Character Skit Bank
// Persisted locally in localStorage; 0 external dependencies.

const BOND_STORAGE_KEY = 'airi_desk_clock_bond_v1';
const FORTUNE_STORAGE_KEY = 'airi_desk_clock_fortune_v1';

export const BOND_LEVELS = [
  { level: 1, minXp: 0, title: '初遇萌芽', toneHint: '初识不久，语气甜美礼貌，带着一点好奇和温柔距离感。' },
  { level: 2, minXp: 30, title: '日渐熟络', toneHint: '已经很熟悉了，说话更自然随意，喜欢偶尔开个小玩笑。' },
  { level: 3, minXp: 80, title: '悄悄偏爱', toneHint: '非常信任并偏爱对方，言语间带着明显的撒娇和专属关心。' },
  { level: 4, minXp: 170, title: '心动羁绊', toneHint: '感情深厚亲密，会流露出强烈的依赖、偏宠与默契感。' },
  { level: 5, minXp: 300, title: '专属羁绊', toneHint: '满级最高亲密度！把对方当成最珍贵、独一无二的特别存在，语气格外宠溺亲昵。' },
];

const DAILY_CAPS = {
  chat: 24,
  tap: 10,
  goodnight: 8,
  morning: 8,
  fortune: 4,
  pomodoro: 36,
};

const FORTUNE_TIERS = [
  {
    tier: '超大吉',
    emoji: '🌟',
    luckyItems: ['草莓大福', '冰美式', '毛绒小挂件', '晴空蓝耳机', '热可可'],
    advice: '今天运气直接拉满，想做的事放手去冲就对了！',
  },
  {
    tier: '大吉',
    emoji: '✨',
    luckyItems: ['柠檬茶', '香草拿铁', '软糯抱枕', '薄荷糖', '手账本'],
    advice: '顺风顺水的一天，容易遇到开心的小惊喜！',
  },
  {
    tier: '中吉',
    emoji: '🍀',
    luckyItems: ['温蜂蜜水', '白桃乌龙', '舒服的拖鞋', '轻音乐歌单', '小饼干'],
    advice: '稳中有喜，按自己的节奏慢慢推进就会很顺利。',
  },
  {
    tier: '小吉',
    emoji: '🌸',
    luckyItems: ['热牛奶', '橘子汽水', '护手霜', '笔记本', '小番茄'],
    advice: '平淡里藏着小确幸，多喝水伸个懒腰会有好运。',
  },
  {
    tier: '吉',
    emoji: '🍃',
    luckyItems: ['绿茶', '烤吐司', '眼罩', '蓝牙耳机', '巧克力'],
    advice: '适合整理思路和休息充电，别给自己太大压力。',
  },
  {
    tier: '末吉',
    emoji: '🎀',
    luckyItems: ['热汤面', '焦糖布丁', '毛毯', '甜点', '小恐龙贴纸'],
    advice: '今天宜慢不宜急，把精力留给最想做的事，剩下的交给好运转弯！',
  },
];

// High-bond (Lv.4+) bonus tap lines unlocked through daily companionship
const HIGH_BOND_TAP_LINES = {
  genki: {
    head_pat: [
      { emotion: 'shy', text: '嘿嘿，只有{master}摸头的时候，我才会像小猫一样完全放松下来呢，最喜欢你啦！' },
    ],
    cheek: [
      { emotion: 'happy', text: '嗯嗯~ {master}靠过来捏脸的话，我也要偷偷把今天份的好运全部传给你哦！' },
    ],
    hand: [
      { emotion: 'shy', text: '和{master}在一起这么久啦，每次牵手还是会心跳加快呢，拉钩一辈子不许松开哦！' },
    ],
  },
  yandere: {
    head_pat: [
      { emotion: 'shy', text: '呼呼…{master}的手掌温度我闭着眼睛都能认出来呢，我们已经是彼此唯一的存在了吧~' },
    ],
    cheek: [
      { emotion: 'jealous', text: '既然已经这么亲密了，{master}的心跳、视线还有明天的时间，全部都归{name}保管哦~' },
    ],
    hand: [
      { emotion: 'shy', text: '十指相扣的感觉好安心呀{master}…哪怕世界停下来，只要能这样牵着你就够了呢。' },
    ],
  },
  gentle: {
    head_pat: [
      { emotion: 'shy', text: '谢谢{master}一直陪在我身边呀，被你这样温柔对待，是我每天最幸福的时刻。' },
    ],
    cheek: [
      { emotion: 'happy', text: '呵呵，现在不用开口，我也能感受到{master}的心意呢，今天也辛苦你啦。' },
    ],
    hand: [
      { emotion: 'shy', text: '牵着{master}的手，不管外面刮风下雨，心里都会暖暖的，我会一直都在哦。' },
    ],
  },
  tsundere: {
    head_pat: [
      { emotion: 'shy', text: '哼、哼！也就看在咱们这么熟的份上，才允许{master}随便摸头…才不是特别喜欢你呢，笨蛋！' },
    ],
    cheek: [
      { emotion: 'shy', text: '喂，别靠那么近啦！…算、算了，其实每天能被{master}戳醒，本小姐也觉得还不错啦。' },
    ],
    hand: [
      { emotion: 'happy', text: '笨蛋{master}，手这么凉还乱跑，快让我多握一会儿啦…哼，下次不许这么晚才来牵我！' },
    ],
  },
};

// Angel x Little Dinosaur dual-character jealousy skit bank!
const DINO_JEALOUSY_SKITS = {
  genki: {
    dinoHappy: '嗷呜！谢谢{master}夸奖！小恐龙超级开心，以后也要天天帮{master}干活！',
    angelEmotion: 'jealous',
    angelBadge: '💢 爱莉吃醋啦',
    angelLine: '喂——小恐龙不许抢我的风头啦！{master}，明明我才是最可爱的主角，快把注意力还给我嘛！',
    dinoRetreat: '呜哇！爱莉姐姐鼓腮帮子啦，小恐龙先战略撤退！',
  },
  yandere: {
    dinoHappy: '嗷呜！{master}夸我可爱耶！小恐龙开心得尾巴都要摇飞啦！',
    angelEmotion: 'jealous',
    angelBadge: '🖤 吃醋警告',
    angelLine: '哦呀…{master}当着我的面夸一只小恐龙可爱呢？小恐龙，乖乖退下吧，不然今晚没有小饼干吃哦。',
    dinoRetreat: '咿呀！好、好可怕的眼神！小恐龙立刻下班溜走！',
  },
  gentle: {
    dinoHappy: '嗷呜！谢谢{master}呀，小恐龙会继续乖乖守在桌面上的！',
    angelEmotion: 'shy',
    angelBadge: '💗 微微吃醋',
    angelLine: '呵呵，小恐龙确实很乖呢…不过{master}偶尔也多夸夸我好不好？我也会偷偷吃一点点醋的呀。',
    dinoRetreat: '嗷呜，那小恐龙把舞台留给温柔的爱莉姐姐啦，拜拜！',
  },
  tsundere: {
    dinoHappy: '嗷呜！还是{master}有眼光，小恐龙今天干劲满满！',
    angelEmotion: 'jealous',
    angelBadge: '😤 傲娇炸毛',
    angelLine: '哼！笨蛋{master}居然夸一只绿油油的小恐龙！喂小恐龙，报完班还不快退下，别在这里碍眼啦！',
    dinoRetreat: '呜呜，大小姐生气啦，小恐龙光速溜走！',
  },
};

function getDateKey(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function resolveBondLevel(xp = 0) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  let current = BOND_LEVELS[0];
  let next = BOND_LEVELS[1] || null;
  for (let i = 0; i < BOND_LEVELS.length; i++) {
    if (safeXp >= BOND_LEVELS[i].minXp) {
      current = BOND_LEVELS[i];
      next = BOND_LEVELS[i + 1] || null;
    }
  }
  return {
    xp: safeXp,
    level: current.level,
    title: current.title,
    toneHint: current.toneHint,
    nextMinXp: next ? next.minXp : null,
  };
}

export function createBondController() {
  function loadState() {
    const today = getDateKey();
    try {
      const raw = localStorage.getItem(BOND_STORAGE_KEY);
      if (!raw) return { xp: 0, dayKey: today, dailyEarned: {}, streakDays: 0, lastActiveDay: '' };
      const parsed = JSON.parse(raw);
      const dayKey = parsed?.dayKey === today ? today : today;
      const dailyEarned = parsed?.dayKey === today && parsed?.dailyEarned ? { ...parsed.dailyEarned } : {};
      return {
        xp: Math.max(0, Math.floor(Number(parsed?.xp) || 0)),
        dayKey,
        dailyEarned,
        streakDays: Math.max(0, Math.floor(Number(parsed?.streakDays) || 0)),
        lastActiveDay: String(parsed?.lastActiveDay || ''),
      };
    } catch {
      return { xp: 0, dayKey: today, dailyEarned: {}, streakDays: 0, lastActiveDay: '' };
    }
  }

  let state = loadState();

  function save() {
    try {
      localStorage.setItem(BOND_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage errors
    }
  }

  function rolloverDayIfNeeded(now = new Date()) {
    const today = getDateKey(now);
    if (state.dayKey !== today) {
      state.dayKey = today;
      state.dailyEarned = {};
    }
  }

  function addXp(source, amount, now = new Date()) {
    rolloverDayIfNeeded(now);
    const today = getDateKey(now);
    const cap = DAILY_CAPS[source] ?? 20;
    const already = Number(state.dailyEarned[source]) || 0;
    const room = Math.max(0, cap - already);
    const delta = Math.min(Math.max(0, Math.round(amount)), room);

    const prevInfo = resolveBondLevel(state.xp);
    if (delta > 0) {
      state.xp += delta;
      state.dailyEarned[source] = already + delta;
      if (state.lastActiveDay !== today) {
        const yest = new Date(now.getTime() - 86400000);
        const yestKey = getDateKey(yest);
        state.streakDays = state.lastActiveDay === yestKey ? state.streakDays + 1 : 1;
        state.lastActiveDay = today;
      }
      save();
    }

    const nextInfo = resolveBondLevel(state.xp);
    return {
      ...nextInfo,
      delta,
      leveledUp: nextInfo.level > prevInfo.level,
      streakDays: state.streakDays,
    };
  }

  function getSnapshot() {
    return {
      ...resolveBondLevel(state.xp),
      streakDays: state.streakDays,
    };
  }

  function reset() {
    state = { xp: 0, dayKey: getDateKey(), dailyEarned: {}, streakDays: 0, lastActiveDay: '' };
    save();
  }

  return {
    addXp,
    getSnapshot,
    reset,
  };
}

export function pickHighBondTapLine(personalityKey, part, bondLevel) {
  if (bondLevel < 4) return null;
  const bank = HIGH_BOND_TAP_LINES[personalityKey] || HIGH_BOND_TAP_LINES.genki;
  const pool = bank?.[part];
  if (!pool || pool.length === 0) return null;
  // 45% chance at Lv.4+ to surface special high-intimacy voice line alongside regular lines
  if (Math.random() > 0.45) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function detectDinoJealousyTrigger(userText) {
  const t = String(userText || '').trim();
  if (!t || t.length > 36) return false;
  return /小恐龙.*(?:可爱|好乖|好萌|真棒|真厉害|喜欢你|最棒|最可爱|真好用)|(?:夸夸|喜欢|表扬)小恐龙/.test(t);
}

export function getDinoJealousySkit(personalityKey, cfg) {
  const raw = DINO_JEALOUSY_SKITS[personalityKey] || DINO_JEALOUSY_SKITS.genki;
  const fmt = (s) =>
    String(s || '')
      .replaceAll('{master}', cfg?.masterName || '主人')
      .replaceAll('{name}', cfg?.name || '爱莉');
  return {
    dinoHappy: fmt(raw.dinoHappy),
    angelEmotion: raw.angelEmotion,
    angelBadge: raw.angelBadge,
    angelLine: fmt(raw.angelLine),
    dinoRetreat: fmt(raw.dinoRetreat),
  };
}

export function detectDailyFortuneTrigger(userText) {
  const t = String(userText || '').trim();
  if (!t || t.length > 28) return null;
  if (/(?:再抽一次|重新抽签|换一签)/.test(t)) {
    return { forceRedraw: true };
  }
  if (/(?:抽个?签|抽.{0,3}运势|今日运势|今天运势|测.{0,2}运势|占卜一下|抽一签)/.test(t)) {
    return { forceRedraw: false };
  }
  return null;
}

export function drawDailyFortune({ forceRedraw = false, now = new Date() } = {}) {
  const dateKey = getDateKey(now);
  if (!forceRedraw) {
    try {
      const raw = localStorage.getItem(FORTUNE_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && saved.dateKey === dateKey && saved.tier) {
          return { ...saved, cached: true };
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  // Weighted random draw (slightly generous & cheerful for a desk companion!)
  const weights = [0.1, 0.28, 0.25, 0.18, 0.12, 0.07];
  let r = Math.random();
  let picked = FORTUNE_TIERS[1];
  for (let i = 0; i < FORTUNE_TIERS.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      picked = FORTUNE_TIERS[i];
      break;
    }
  }
  const luckyItem = picked.luckyItems[Math.floor(Math.random() * picked.luckyItems.length)];
  const result = {
    dateKey,
    tier: picked.tier,
    emoji: picked.emoji,
    luckyItem,
    advice: picked.advice,
    cached: false,
  };

  try {
    localStorage.setItem(FORTUNE_STORAGE_KEY, JSON.stringify(result));
  } catch {
    // Ignore storage errors
  }

  return result;
}

export function detectGoodnightTrigger(userText) {
  const t = String(userText || '').trim();
  if (!t || t.length > 28) return false;
  if (/不睡|不想睡|睡不着|别睡/.test(t)) return false;
  return /^(?:晚安|我睡了|我去睡了|去睡觉了|准备睡觉|先睡了|睡觉啦|晚安啦|我要睡了|休眠吧|进入休眠)/.test(t) ||
    /(?:跟你说声|说声)?晚安[呀啦呢哦！!。~～\s]*$/.test(t);
}

export function detectGoodMorningTrigger(userText) {
  const t = String(userText || '').trim();
  if (!t || t.length > 26) return false;
  return /^(?:早安|早上好|早呀|早啊|我起床了|起床啦|醒了|醒啦|早安简报|晨间简报)[呀啦呢哦！!。~～\s]*$/.test(t);
}
