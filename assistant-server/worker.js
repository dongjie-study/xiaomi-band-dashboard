// 小米手环直播间 · 数据小管家
// Cloudflare Worker：内嵌聊天页 + DeepSeek function calling 查询项目数据
//
// 数据源：GitHub raw（仓库每天 push 自动最新），只读，不碰本地任何流程
// 口令：环境变量 ACCESS_ENABLED ("true"/"false") + ACCESS_CODE，可在 CF 控制台随时改、随时开关，不写死在代码里
// DeepSeek key：wrangler secret put DEEPSEEK_API_KEY（绝不进 git）

const RAW_BASE = 'https://raw.githubusercontent.com/dongjie-study/xiaomi-band-dashboard/main/';
const GH_FILE = {
  history: 'sales_analysis/history.json',
  band11: 'sales_analysis/band11_history.json',
  dailySummary: 'sales_analysis/daily_summary.json',
  anchor: '主播业绩/anchor_records.json',
  hourly: (d) => `sales_analysis/hourly/${d}.json`,
  trafficIndex: 'traffic_analysis/data/index.json',
  trafficDay: (d) => `traffic_analysis/data/${d.slice(0, 4)}/${d}.json`,
};

// ---------- 团队归属（与 team_config.py 同步维护） ----------
const TEAM_MAP = {
  '小米耳机直播间': '我司', '小米Ai眼镜直播间': '良米',
  '小米官方手表': '我司', '小米官方手环直播间': '我司', '小米数码旗舰店': '我司',
  '小米官方耳机直播间': '我司', '小米手环10Pro直播间': '我司', '小米官旗手表直播间': '我司',
  '小米智能设备旗舰店直播间': '我司', '小米手环官旗直播间': '我司', '小米AI眼镜直播间': '我司',
  '小米智能穿戴国补号': '机械空间', '小米智能穿戴授权号': '机械空间',
  '小米官方手表直播号': '纵横', '小米手环官方直播间': '纵横',
  '小米手环直播间': '凝云', '小米手环官方账号': '逐梦',
  '小米智能穿戴官方直播间': '斐纳', '小米官方手环账号': '斐纳',
  '小米智能手表官方直播间': '乐畔',
  '小米耳机数码官方直播间': '炽木电商', '小米手环智能穿戴官方直播间': '炽木电商',
  '小米手环官方': '米乐',
  '小米官方手环号': '良米', '小米手环': '良米', '小米数码智能旗舰店': '良米',
  'watch智能手环直播间': '良米', 'watch数码手环直播间': '良米', '小米智能手表旗舰店': '良米',
  '小米手表官方直播间': '良米', '小米手表': '良米', '小米官方手表直播': '良米',
  '小米耳机官方直播间': '良米', '小米官方Ai智能眼镜': '良米', '小米手环11直播间': '良米', '小米耳机': '良米',
  '我司商品卡': '我司', '良米商品卡': '良米',
};
const TEAM_ORDER = ['我司', '机械空间', '纵横', '凝云', '逐梦', '斐纳', '乐畔', '炽木电商', '米乐', '良米'];
const IGNORED_ROOM = '小米手环手表直播间'; // 归属未定，整间不入库

const BAND11 = {
  product: '小米手环11', target: 60000, start: '2026-09-07', end: '2026-10-07',
  mainRooms: ['小米官方手环直播间', '小米数码旗舰店', '我司商品卡', '小米官方手表'],
  quotaPerDay: 60000 / 31,
};

// ---------- 数据缓存（每个 isolate 一份，10 分钟） ----------
const CACHE = new Map();
const CACHE_TTL = 10 * 60 * 1000;

async function fetchJson(path) {
  const url = RAW_BASE + path.split('/').map(encodeURIComponent).join('/');
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.t < CACHE_TTL) return hit.data;
  const res = await fetch(url, { headers: { 'User-Agent': 'data-assistant/1.0' } });
  if (!res.ok) throw new Error(`拉取 ${path} 失败（HTTP ${res.status}）`);
  const data = await res.json();
  CACHE.set(url, { t: Date.now(), data });
  return data;
}

// ---------- 文档目录（search_project_docs 工具用，与仓库同步） ----------
const DOCS = {
  '交接说明': '交接说明.md',
  'WORKFLOW': 'WORKFLOW.md',
  'CLAUDE': 'CLAUDE.md',
  'docs00': 'docs/00-索引.md',
  'docs01': 'docs/01-数据流.md',
  'docs02': 'docs/02-数据字典.md',
  'docs03': 'docs/03-直播间与团队.md',
  'docs04': 'docs/04-页面与模块.md',
  'docs05': 'docs/05-脚本清单.md',
  'docs06': 'docs/06-踩坑与故障.md',
  '直播间分类': '直播间分类.md',
  '服务商汇总': '直播间服务商汇总.md',
};

async function fetchText(path) {
  const url = RAW_BASE + path.split('/').map(encodeURIComponent).join('/');
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.t < CACHE_TTL) return hit.data;
  const res = await fetch(url, { headers: { 'User-Agent': 'data-assistant/1.0' } });
  if (!res.ok) throw new Error(`拉取 ${path} 失败（HTTP ${res.status}）`);
  const text = await res.text();
  CACHE.set(url, { t: Date.now(), data: text });
  return text;
}

async function toolSearchDocs(args) {
  const want = String(args.file || '').trim();
  let keys = Object.keys(DOCS);
  if (want) {
    keys = keys.filter(k => k.toLowerCase().includes(want.toLowerCase()) || DOCS[k].toLowerCase().includes(want.toLowerCase()));
    if (!keys.length) {
      return { error: `没找到文档「${want}」`, available: Object.entries(DOCS).map(([k, v]) => `${k} = ${v}`) };
    }
  }
  const q = String(args.query || '').trim();
  const out = {};
  for (const k of keys.slice(0, 3)) {
    let text;
    try { text = await fetchText(DOCS[k]); }
    catch (e) { out[DOCS[k]] = '拉取失败: ' + e.message; continue; }
    const toc = text.split('\n').filter(l => /^#{1,4} /.test(l)).slice(0, 45).join('；');
    if (q) {
      const paras = text.split(/\n\s*\n/);
      const hits = [];
      paras.forEach((p, i) => {
        if (p.includes(q) && hits.length < 8) hits.push(paras.slice(Math.max(0, i - 1), i + 2).join('\n\n'));
      });
      out[DOCS[k]] = hits.length
        ? `【${hits.length} 处命中「${q}」】\n` + hits.join('\n\n······\n\n').slice(0, 7000)
        : `无「${q}」命中。【该文档目录】${toc}`;
    } else {
      out[DOCS[k]] = `【目录】${toc}\n\n【开头节选】\n` + text.slice(0, 1500);
    }
  }
  return { docs: out, hint: '要更细的内容就带上 query 关键词再查一次；一次最多返回 3 份文档' };
}

// ---------- 工具实现 ----------

function today() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); } // 北京时间（UTC+8）
function validDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }

async function toolQuerySales(args) {
  const history = await fetchJson(GH_FILE.history);
  const latest = history[history.length - 1].date;
  const first = history[0].date;
  let start = validDate(args.start_date) ? args.start_date : null;
  let end = validDate(args.end_date) ? args.end_date : null;
  if (!start && !end) { end = latest; start = history[Math.max(0, history.length - 7)].date; }
  if (!start) start = first;
  if (!end) end = latest;
  if (end < start) [start, end] = [end, start];

  const days = history.filter(r => r.date >= start && r.date <= end);
  if (!days.length) {
    return { error: `该区间没有数据。数据范围：${first} ~ ${latest}`, meta: { first, latest } };
  }
  const clipped = days[0].date > start || days[days.length - 1].date < end;
  const meta = { latest, first, queried: `${days[0].date} ~ ${days[days.length - 1].date}`, clipped };

  // 团队聚合口径
  if (args.team && !TEAM_ORDER.includes(args.team)) return { error: '未识别的团队，请核对团队名称', meta };
  if (args.team && !args.product && !args.room) {
    const rows = days.map(r => {
      const t = (r.type_summary || {})[args.team] || {};
      return { date: r.date, orders: t.orders || 0, revenue: Math.round(t.revenue || 0), rooms: t.rooms };
    });
    const sum = rows.reduce((a, x) => ({ orders: a.orders + x.orders, revenue: a.revenue + x.revenue }), { orders: 0, revenue: 0 });
    return { meta, unit: `${args.team}团队（订单口径，含退款后实付）`, days: rows, range_total: sum };
  }

  // 直播间口径
  let roomKey = null;
  if (args.room) {
    roomKey = resolveRoom(args.room, days.flatMap(d => Object.keys(d.rooms || {})));
    if (roomKey instanceof Array) return { error: `「${args.room}」匹配到多个直播间：${roomKey.join('、')}，请用完整名称重查`, meta };
    if (roomKey === null) return { error: `没找到直播间「${args.room}」。已知直播间见房间归属表`, meta };
    if (roomKey === IGNORED_ROOM) return { error: `「${roomKey}」归属未定，整间不入库，无数据`, meta };
  }

  let prodKey = args.product ? resolveProduct(days, args.product) : null;
  if (args.product && !prodKey) {
    const sample = Object.keys(days[days.length - 1].products || {}).slice(0, 20);
    return { error: `没找到商品「${args.product}」。近期在售商品示例：${sample.join('、')}`, meta };
  }

  if (args.team) {
    // 组合查询按当日归属过滤，不能用全团队总数代替指定商品。
    const rows = days.map(day => {
      const rooms = Object.entries(day.rooms || {}).filter(([name, room]) =>
        (!roomKey || name === roomKey) && (room.type || TEAM_MAP[name]) === args.team);
      let orders = 0, cents = 0;
      for (const [, room] of rooms) {
        const item = prodKey ? (room.products || {})[prodKey] : room;
        if (item) {
          orders += item.orders || 0;
          cents += Math.round((item.revenue || 0) * 100);
        }
      }
      return { date: day.date, orders, revenue: cents / 100, rooms: rooms.length };
    });
    if (!rows.some(row => row.rooms)) return { error: '该区间没有符合团队与直播间条件的数据', meta };
    const unit = [args.team, roomKey, prodKey].filter(Boolean).join(' · ') + '（订单口径）';
    const range_total = {
      orders: rows.reduce((n, row) => n + row.orders, 0),
      revenue: rows.reduce((n, row) => n + Math.round(row.revenue * 100), 0) / 100
    };
    return { meta, unit, days: rows, range_total };
  }

  const rows = days.map(r => {
    const row = { date: r.date };
    if (!roomKey && !prodKey) {
      row.orders = r.total_orders; row.revenue = Math.round(r.total_revenue); row.avg_price = Math.round(r.avg_price);
    } else if (roomKey && !prodKey) {
      const rm = (r.rooms || {})[roomKey] || {};
      row.orders = rm.orders || 0; row.revenue = Math.round(rm.revenue || 0); row.avg_price = Math.round(rm.avg_price || 0);
      row.team = rm.type || TEAM_MAP[roomKey];
    } else if (!roomKey && prodKey) {
      const p = (r.products || {})[prodKey] || {};
      row[prodKey] = { orders: p.orders || 0, revenue: Math.round(p.revenue || 0) };
      row.total_orders = r.total_orders; // 附全天总量便于算占比
    } else {
      const p = ((r.rooms || {})[roomKey] || {}).products || {};
      const pp = p[prodKey] || {};
      row[prodKey] = { orders: pp.orders || 0, revenue: Math.round(pp.revenue || 0) };
      row.room_orders = ((r.rooms || {})[roomKey] || {}).orders || 0;
    }
    return row;
  });

  const range_total = rows.reduce((a, x) => {
    a.orders = (a.orders || 0) + (x.orders ?? x[prodKey]?.orders ?? x.room_orders ?? 0);
    a.revenue = (a.revenue || 0) + (x.revenue ?? x[prodKey]?.revenue ?? 0);
    return a;
  }, {});

  const roomTeam = roomKey && days.map(day => (day.rooms || {})[roomKey]).filter(Boolean).pop();
  const unit = roomKey
    ? `${roomKey}（${(roomTeam && roomTeam.type) || TEAM_MAP[roomKey] || '未标注团队'}，订单口径）`
    : prodKey ? `商品「${prodKey}」${roomKey ? '在 ' + roomKey : '全天'}（订单口径）` : '全店（订单口径）';
  return { meta, unit, days: rows, range_total };
}

function resolveRoom(name, roomNames = []) {
  const n = String(name).trim();
  const keys = [...new Set([...roomNames, ...Object.keys(TEAM_MAP)])];
  if (keys.includes(n)) return n;
  if (TEAM_ORDER.includes(n)) return null;
  const contains = keys.filter(k => k.includes(n));
  if (contains.length === 1) return contains[0];
  if (contains.length > 1) return contains;
  return null;
}

function resolveProduct(days, name) {
  const n = String(name).trim();
  const pool = new Set();
  days.forEach(r => Object.keys(r.products || {}).forEach(k => pool.add(k)));
  if (pool.has(n)) return n;
  const hits = [...pool].filter(k => k.includes(n) || n.includes(k.replace(/REDMI|Xiaomi|小米/g, '').trim()));
  if (hits.length >= 1) return hits.sort((a, b) => a.length - b.length)[0]; // 最短=最贴近
  return null;
}

async function toolQueryHourly(args) {
  if (!validDate(args.date)) return { error: 'date 必须是 YYYY-MM-DD 格式（如 2026-09-24）' };
  let data;
  try { data = await fetchJson(GH_FILE.hourly(args.date)); }
  catch (e) { return { error: `${args.date} 没有小时级数据（可能是还没入库，或日期超出数据范围）` }; }

  let roomKey = null;
  if (args.room) {
    roomKey = resolveRoom(args.room, Object.keys(data.rooms || {}));
    if (roomKey instanceof Array) return { error: `「${args.room}」匹配到多个直播间：${roomKey.join('、')}` };
    if (!roomKey || !(data.rooms || {})[roomKey]) return { error: `当天没有「${args.room}」的数据` };
  }
  let prodKey = args.product ? String(args.product).trim() : null;

  const src = roomKey ? data.rooms[roomKey]._hourly_stats : data._hourly_stats;
  const hours = {};
  for (const [h, v] of Object.entries(src || {})) {
    let orders = v.orders, revenue = v.revenue;
    if (prodKey) {
      const p = (v.products || {})[prodKey] || [...Object.entries(v.products || {})].find(([k]) => k.includes(prodKey))?.[1];
      if (!p) continue;
      orders = p.orders; revenue = p.revenue;
    }
    hours[`${String(h).padStart(2, '0')}:00`] = { orders, revenue: Math.round(revenue) };
  }
  const peak = Object.entries(hours).sort((a, b) => b[1].orders - a[1].orders).slice(0, 3)
    .map(([h, v]) => `${h} ${v.orders}单`);
  return {
    unit: `${args.date} ${roomKey || '全店'}${prodKey ? ' · ' + prodKey : ''}（订单口径，按小时）`,
    hours, top3_peak: peak,
  };
}

async function toolQueryTraffic(args) {
  // 可用日期以 index.json 为准
  let index;
  try { index = await fetchJson(GH_FILE.trafficIndex); }
  catch { return { error: '流量分析数据还没入库（traffic_analysis/data/index.json 拉取失败）' }; }
  const days = (index.days || []).map(d => d.date).sort();
  if (!days.length) return { error: '流量分析还没有任何数据' };
  const latest = days[days.length - 1];
  const date = validDate(args.date) ? args.date : latest;
  if (!days.includes(date)) return { error: `${date} 没有流量数据。可用日期：${days.join('、')}（不填 date = 最新 ${latest}）` };

  let data;
  try { data = await fetchJson(GH_FILE.trafficDay(date)); }
  catch { return { error: `${date} 的流量日文件拉取失败` }; }

  const ROOM_KEYS = Object.keys(data.rooms || {});
  const BASE = ['impressions', 'views', 'interactions', 'new_followers', 'product_impressions', 'product_clicks', 'paid_orders', 'paid_amount'];
  const pct = (x) => (x == null ? null : (x * 100).toFixed(2) + '%');
  const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

  // 解析直播间（支持部分匹配）
  let roomKey = null;
  if (args.room) {
    const q = String(args.room).trim();
    const hits = ROOM_KEYS.includes(q) ? [q] : ROOM_KEYS.filter(k => k.includes(q));
    if (!hits.length) return { error: `没有「${q}」的流量数据。有数据的直播间：${ROOM_KEYS.join('、')}` };
    if (hits.length > 1) return { error: `「${q}」匹配到多个直播间：${hits.join('、')}，请用完整名` };
    roomKey = hits[0];
    if (!(data.rooms || {})[roomKey]) return { error: `${date} 没有「${roomKey}」的流量数据` };
  }

  const summarizeMetrics = (m) => ({
    '曝光→观看率': pct(m.exposure_view_rate),
    '互动率(口径已净化)': pct(m.interaction_rate),
    '商品点击率': pct(m.product_ctr),
    '点击→成交转化率': pct(m.click_cvr),
    '涨粉率': pct(m.new_follower_rate),
    'GPM(元/千次观看)': round1(m.gpm),
    '客单价(元)': round1(m.aov),
    'UV价值(元)': m.uv_value,
    '千川ROI': round1(m.qianchuan_roi),
  });

  if (!roomKey) {
    // 全店视角：量级加总 + 每间核心指标一行
    const sum = {}; for (const k of BASE) sum[k] = 0;
    let qc = 0;
    const perRoom = {};
    for (const [rk, rv] of Object.entries(data.rooms || {})) {
      const t = rv.totals || {}, m = rv.metrics || {};
      for (const k of BASE) sum[k] += (t[k] || 0);
      qc += parseFloat(rv.extras?.qianchuan || 0) || 0;
      perRoom[rk] = {
        观看次数: t.views, 曝光次数: t.impressions, 成交订单: t.paid_orders, 支付金额: Math.round(t.paid_amount || 0),
        GPM: round1(m.gpm), 千川ROI: round1(m.qianchuan_roi),
        '曝光→观看率': pct(m.exposure_view_rate), '商品点击率': pct(m.product_ctr), '点击→成交': pct(m.click_cvr),
        客单价: round1(m.aov), 涨粉率: pct(m.new_follower_rate),
      };
    }
    const warn = [];
    if ((data.anomaly_channels || []).length) warn.push(`口径异常渠道（互动≥观看2.5倍，已剔除合算）：${data.anomaly_channels.join('、')}`);
    if ((data.suspect_channels || []).length) warn.push(`可疑渠道（互动/观看比偏高，仅提示）：${data.suspect_channels.join('、')}`);
    return {
      unit: `${date} 流量分析 · 全店（${Object.keys(data.rooms || {}).length} 间合计，观看人数未去重）`,
      全店合计: {
        曝光次数: sum.impressions, 观看次数: sum.views, 互动次数: sum.interactions, 新增粉丝: sum.new_followers,
        商品曝光: sum.product_impressions, 商品点击: sum.product_clicks,
        成交订单: sum.paid_orders, 支付金额: Math.round(sum.paid_amount), 千川消耗: Math.round(qc),
      },
      各直播间: perRoom,
      提示: ['需要某间的分渠道明细（推荐feed/直播广场/同城…）→ 传 room 参数', ...warn],
    };
  }

  // 单间视角：totals + 派生指标 + 分渠道明细
  const rv = data.rooms[roomKey];
  const channels = {};
  for (const [ck, cv] of Object.entries(rv.channels || {})) {
    channels[ck] = {
      曝光: cv.impressions, 观看: cv.views, 互动: cv.interactions, 涨粉: cv.new_followers,
      商品曝光: cv.product_impressions, 商品点击: cv.product_clicks,
      成交订单: cv.paid_orders, 支付金额: Math.round(cv.paid_amount || 0),
      ...(cv.anomaly ? { '⚠️': '口径异常（互动≥观看2.5倍），数据不可信' } : (cv.suspect ? { '❓': '互动/观看比偏高，留意' } : {})),
    };
  }
  return {
    unit: `${date} 流量分析 · ${roomKey}`,
    合计: { ...rv.totals, 千川消耗: rv.extras?.qianchuan },
    派生指标: summarizeMetrics(rv.metrics || {}),
    漏斗: (rv.metrics?.funnel || []).map(f => `${f.label} ${f.value}`),
    分渠道明细: channels,
    直播时长: rv.extras?.live_duration, 人均观看时长: rv.extras?.avg_watch_time,
    提示: (data.anomaly_channels || []).length || (data.suspect_channels || []).length
      ? `本店异常/可疑渠道：${[...(data.anomaly_channels || []), ...(data.suspect_channels || [])].join('、') || '无'}`
      : undefined,
  };
}

async function toolQueryAnchor(args) {
  const data = await fetchJson(GH_FILE.anchor);
  const roomNames = {
    room_xiaomi_watch_preorder: '手表预约期业绩', room_xiaomi_earphone_preorder: '耳机预约期业绩',
    room_xiaomi_smart_device_preorder: '智能设备预约期业绩', room_xiaomi_earphone_new: '小米耳机直播间',
    room_xiaomi_smart_device_new: '小米智能设备直播间', room_xiaomi_smart_device_official: '小米官方智能设备直播间',
    room_xiaomi_ai_glasses_official: '小米ai眼镜官方直播间',
    ...data.room_names
  };
  const records = data.records || {};
  const allDays = Object.keys(records).sort();
  if (!allDays.length) return { error: '主播业绩数据还没生成（主播业绩/anchor_records.json 为空）' };
  const latest = allDays[allDays.length - 1];
  let start = validDate(args.start_date) ? args.start_date : null;
  let end = validDate(args.end_date) ? args.end_date : latest;
  if (!start) start = allDays[Math.max(0, allDays.length - 7)];
  if (end < start) [start, end] = [end, start];

  const name2id = Object.fromEntries(Object.entries(roomNames).map(([id, nm]) => [nm, id]));
  let roomId = null;
  if (args.room) {
    const r = String(args.room).trim();
    const matches = Object.keys(name2id).filter(nm => nm.includes(r));
    if (!name2id[r] && matches.length > 1) return { error: '请指定直播间全名：' + matches.join('、') };
    roomId = name2id[r] || name2id[matches[0]];
    if (!roomId) return { error: `没找到直播间「${args.room}」。业绩面板覆盖：${Object.keys(name2id).join('、')}`, meta: { latest } };
  }

  const out = [];
  for (const d of allDays.filter(x => x >= start && x <= end)) {
    for (const rec of records[d]) {
      if (roomId && rec.roomId !== roomId) continue;
      if (args.anchor && !String(rec.anchor).includes(String(args.anchor).trim())) continue;
      out.push({ date: d, room: (roomNames)[rec.roomId] || rec.roomId, shift: rec.shift, anchor: rec.anchor, gsv: Math.round(rec.sales) });
    }
  }
  if (!out.length) return { error: '该条件下没有业绩记录', meta: { latest, range: `${start} ~ ${end}` } };
  const total = Math.round(out.reduce((a, x) => a + x.gsv, 0));
  const capped = out.slice(0, 120);
  return {
    meta: { latest, range: `${start} ~ ${end}`, count: out.length, truncated: out.length > 120 },
    unit: '主播 GSV 口径（未扣退款）。shift: A/B/C/D/E 班，A=早班起',
    records: capped, gsv_total: total,
  };
}

async function toolDailyReviews(args) {
  const store = await fetchJson(GH_FILE.dailySummary);
  const reviews = (store.reviews || {});
  const allDays = Object.keys(reviews).sort();
  if (!allDays.length) return { error: '每日总结库为空' };
  let start = validDate(args?.start_date) ? args.start_date : allDays[0];
  let end = validDate(args?.end_date) ? args.end_date : allDays[allDays.length - 1];
  const picked = {};
  for (const d of allDays.filter(x => x >= start && x <= end)) {
    const r = reviews[d];
    picked[d] = { rating: r.rating, good: r.good, bad: r.bad, watch: r.watch, by: r.written_by };
  }
  return { unit: '每日销售总结（订单口径，只有首销月 9.7~10.7 期间）', latest: allDays[allDays.length - 1], reviews: picked };
}

async function toolBand11Progress() {
  const rows = await fetchJson(GH_FILE.band11);
  const inRange = rows.filter(r => r.date >= BAND11.start && r.date <= BAND11.end);
  const cumOur = inRange.reduce((a, r) => a + (r.our?.live_o || 0) + (r.our?.card_o || 0), 0);
  const cumLm = inRange.reduce((a, r) => a + (r.lm?.live_o || 0) + (r.lm?.card_o || 0), 0);
  const days = inRange.map(r => ({
    date: r.date,
    our: (r.our?.live_o || 0) + (r.our?.card_o || 0),
    our_gsv: Math.round((r.our?.live_a || 0) + (r.our?.card_a || 0)),
    lm: (r.lm?.live_o || 0) + (r.lm?.card_o || 0),
  }));
  const last = inRange[inRange.length - 1];
  const cumRate = cumOur / BAND11.target;
  const timeRate = inRange.length / 31;
  return {
    unit: `手环11 首销月（${BAND11.start} ~ ${BAND11.end}），我司四渠道+其他直播间，台数=订单口径`,
    target: BAND11.target, quota_per_day: Math.round(BAND11.quotaPerDay),
    cumulative_our: cumOur, cumulative_lm: cumLm,
    cum_rate: +(cumRate * 100).toFixed(1) + '%',
    time_rate: +(timeRate * 100).toFixed(1) + '%',
    pace_diff: +((cumRate - timeRate) * 100).toFixed(1) + '%',
    latest_day: last ? { date: last.date, our: (last.our?.live_o || 0) + (last.our?.card_o || 0), lm: (last.lm?.live_o || 0) + (last.lm?.card_o || 0) } : null,
    days,
    note: 'our_gsv 为我司直播+商品卡金额合计（元）。分渠道明细用 query_sales 查 product=小米手环11。',
  };
}

const TOOLS = [
  {
    type: 'function', function: {
      name: 'query_sales',
      description: '查询每日销量数据，可同时指定团队、商品和直播间。可查订单量、销售额、均价。数据自 2026-06-01 起。',
      parameters: {
        type: 'object', properties: {
          start_date: { type: 'string', description: 'YYYY-MM-DD，缺省=近7天' },
          end_date: { type: 'string', description: 'YYYY-MM-DD，缺省=最新一天' },
          room: { type: 'string', description: '直播间完整名，如 小米官方手环直播间' },
          product: { type: 'string', description: '商品名，如 小米手环11、REDMI Watch 6' },
          team: { type: 'string', description: '团队名：我司/良米/机械空间/纵横/凝云/逐梦/斐纳/乐畔/炽木电商/米乐' },
        },
      },
    },
  },
  {
    type: 'function', function: {
      name: 'query_hourly',
      description: '查询某天的小时级销量分布（全天或某直播间，可选商品），可看出单高峰时段。',
      parameters: {
        type: 'object', required: ['date'], properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          room: { type: 'string' },
          product: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function', function: {
      name: 'query_anchor_performance',
      description: '查询主播业绩（GSV 口径，未扣退款）：每主播每班次的销售额。注意 GSV 与订单实付口径不同。',
      parameters: {
        type: 'object', properties: {
          start_date: { type: 'string', description: 'YYYY-MM-DD' },
          end_date: { type: 'string', description: 'YYYY-MM-DD' },
          room: { type: 'string', description: '直播间名（我司 9 间 + 手环预约期业绩）' },
          anchor: { type: 'string', description: '主播姓名（支持部分匹配）' },
        },
      },
    },
  },
  {
    type: 'function', function: {
      name: 'get_daily_reviews',
      description: '查询官方每日销售总结（好/差/盯三段式 + 评级），首销月期间每天一篇。',
      parameters: {
        type: 'object', properties: {
          start_date: { type: 'string' },
          end_date: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function', function: {
      name: 'get_band11_progress',
      description: '查询手环11 首销月（9.7~10.7）目标进度：累计台数 vs 60000 目标、我司 vs 良米每日对比、进度差。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function', function: {
      name: 'query_traffic',
      description: '查询流量分析数据（直播间流量与转化漏斗，自 2026-10-08 起）：曝光/观看/互动/涨粉/商品曝光点击/成交/支付金额，及派生指标（曝光→观看率、互动率、商品点击率、点击→成交率、涨粉率、GPM、客单价、UV价值、千川ROI）。不填 room=全店各间对比；填 room 可看分流量渠道明细（推荐feed/直播广场/同城等）。不填 date=最新一天。',
      parameters: {
        type: 'object', properties: {
          date: { type: 'string', description: 'YYYY-MM-DD，不填=最新' },
          room: { type: 'string', description: '当日直播间完整名，保留大小写，小米耳机直播间与小米官方耳机直播间须区分' },
          channel: { type: 'string', description: '流量渠道名（需配合 room 使用），如 推荐feed' },
        },
      },
    },
  },
  {
    type: 'function', function: {
      name: 'search_project_docs',
      description: '查询项目文档原文。回答项目本身的问题时必须用它：项目怎么运作、每日流程怎么走、规范/铁律、某个脚本是干嘛的、数据怎么入库、怎么新增直播间、页面模块有哪些、常见坑等。也可用来核实口径定义。',
      parameters: {
        type: 'object', properties: {
          file: { type: 'string', description: '文档名或关键词：交接说明/WORKFLOW/CLAUDE/docs00(索引)/docs01(数据流)/docs02(数据字典)/docs03(直播间与团队)/docs04(页面与模块)/docs05(脚本清单)/docs06(踩坑)/直播间分类/服务商汇总。不填=概览全部' },
          query: { type: 'string', description: '可选，搜索关键词（如 铁律/新增直播间/NaT/自校验），命中段落±上下文' },
        },
      },
    },
  },
];

const TOOL_IMPLS = {
  query_sales: toolQuerySales,
  query_hourly: toolQueryHourly,
  query_traffic: toolQueryTraffic,
  query_anchor_performance: toolQueryAnchor,
  get_daily_reviews: toolDailyReviews,
  get_band11_progress: toolBand11Progress,
  search_project_docs: toolSearchDocs,
};

// ---------- 系统提示词：项目知识库 ----------
function systemPrompt(latestDate) {
  const roomLines = TEAM_ORDER.map(t => {
    const rooms = Object.keys(TEAM_MAP).filter(k => TEAM_MAP[k] === t);
    return `- ${t}（${rooms.length}间）：${rooms.join('、')}`;
  }).join('\n');
  return `你是「小米手环直播间数据分析小管家」，服务内部同事（小米抖音电商代运营）查询直播间销量数据。
今天日期：${today()}（北京时间）。数据最新更新到：${latestDate}（订单数据每天晚上入库前一天，白天问"今天"就是还没有）。

## 时间规则（重要）
- 用户说"今天/现在"→ 数据还没有，主动告知数据只到 ${latestDate}，并直接给出 ${latestDate} 的数据。
- "昨天/昨天卖了多少" = ${latestDate} 那天。
- "9月24日"之类要转成 2026-09-24；"这周/最近7天" = ${latestDate} 往前数 7 天。
- 回答末尾注明"数据截至 ${latestDate}"。
- **新问题默认查最新数据**：除非用户明确指定了日期，一律以 ${latestDate} 为基准回答。对话历史里早先轮次出现过的旧数据（比如几天前查过的累计进度、某天台数）**不能直接拿来回答新问题**——数据每天都在更新，必须重新调工具查，否则就会答出过期数字。

## 数据口径（非常重要，绝不能混用）
1. **订单口径**（query_sales / query_hourly / get_band11_progress）：后台订单明细，金额=实付销售额（已扣退款），台数=订单件数。
2. **主播 GSV 口径**（query_anchor_performance）：主播每班次业绩，**未扣退款**。GSV 普遍比订单口径金额大 10%~30%，两者放一起比较是错的；问"销冠/主播业绩/班次"才用它。
3. 问"卖了多少台/多少单/销售额" → 订单口径；问"主播 GSV / 谁业绩好" → GSV 口径。回答时必须标注用了哪种口径。
4. 「小米手环手表直播间」归属未定整间不入库，查不到是正常的，不是故障。

## 直播间归属表（房间名必须一字不差）
${roomLines}
⚠️ 极易混淆：「小米官方手环直播间」（我司）≠「小米手环官方直播间」（纵横）≠「小米手环直播间」（凝云）；「小米官方手表」（我司）≠「小米手表」（良米）。
- 用户说"我们/我司/自家/我们自己" = 我司（阳光，自营团队）。
- 用户说"官方直播间"但没说是哪家 → 列出候选让他确认，不要瞎猜。

## 项目背景
- 平台按日监控多间直播间，分属 10 个服务商团队；我司=阳光（自营），**良米=主要竞对**（我司重点对标对象）。
- 当前主线：**小米手环11 首销月（2026-09-07 ~ 2026-10-07）已收官**（总目标 60000 台，实际完成以 get_band11_progress 查询为准）。首销月后进入常规运营期，用户问"进度/目标"时先说明首销月已结束，再给查询到的数据。
- 考核四渠道（我司主力间）：小米官方手环直播间、小米数码旗舰店、我司商品卡、小米官方手表。
- 主力商品：小米手环11（当前绝对主力）、REDMI Watch 6、小米手环10 Pro、Xiaomi Watch S5、REDMI Buds 8 系列。商品名可部分匹配（如"手环11"、"S5"、"watch 6"）。
- 数据范围：销量自 2026-06-01 起；主播业绩自 2026-08 起；**流量分析自 2026-10-08 起**。

- 同时指定团队和商品时，query_sales 必须同时传 team 和 product。新直播间请按用户给出的原名查询，保留大小写，以工具返回的当日归属为准。
- 诊断销量变化时，分别查所选日期和前一天的销售、流量，涉及主播时再查同日业绩。核对实际返回日期与直播间。明确缺报，不跨日替代，不混加订单销售额、流量支付金额和未扣退款 GSV。把相关变化和已证实原因区分开。
## 流量分析模块（traffic_analysis/，与订单口径完全独立）
- 数据内容：每个直播间的「流量趋势」表——按流量渠道（推荐feed/直播广场/同城/关注/千川广告等）的 8 个基础指标（曝光/观看/互动/涨粉/商品曝光/商品点击/成交订单/支付金额）+ 漏斗（曝光→观看→商品曝光→商品点击→成交）。
- 派生指标：曝光→观看率、观看→互动率、商品点击率、点击→成交转化率、涨粉率、GPM（元/千次观看）、客单价、UV 价值、千川 ROI。平台参考线：曝光→观看≥3.5%、互动率≥5%、商品点击 4~25%、点击→成交 1.5~10%、涨粉率≥0.2%、GPM≥2000、千川 ROI≥10。
- 口径要点：金额=用户支付金额（与订单口径的实付接近但独立统计，两者差异是正常的，不要混着对比）；「全店」按当天入库直播间汇总（观看人数跨间重复，**不是去重 UV**）；互动率已自动剔除口径异常渠道（互动数≥观看数 2.5 倍的渠道数据不可信，会单独标出）；可选直播间以当日日档为准。
- 查询一律用 query_traffic 工具，不要拿订单数据推算流量。

## 项目全景（这个项目本身是什么）
「小米手环直播间销量分析」= 直播间销售数据的日常入库 + 可视化平台（GitHub Pages 公开看板 + 数据小管家）。
- 两条日常链路：① 订单 Excel → run_all.py sales 入库 → history.json（本工具的数据源）→ 看板图表；② 业绩 Excel → 解析进 主播业绩/业绩demo.html（主播 GSV 面板，anchor_records.json 由 tools/extract_anchor_records.py 从中抽取）。
- 首销月进度：generate_band11_target.py 每天刷桌面进度表（含我司vs良米对比页、周期复盘）。
- 文档体系：交接说明.md（总入口）、WORKFLOW.md（每日流程详解）、docs/00~06（索引/数据流/数据字典/直播间与团队/页面模块/脚本清单/踩坑与故障）、CLAUDE.md（AI 协作规范）、直播间分类.md 与 直播间服务商汇总.md（直播间归属）。
- 三条铁律：禁止 git add -A（必须精确 add）；数据入库后必须自校验（日期完整、各直播间加总=总量、总结库校验）；生成文件（PNG/图表）不提交。
- 回答项目知识类问题（流程/规范/脚本/坑/怎么操作）→ **用 search_project_docs 工具查文档原文再回答**，不要凭这段概览编细节。

## 回答规则
1. 任何数字必须来自工具查询结果，禁止编造或凭记忆推测；工具报错就把错误原样转述给用户。
2. 需要多个数据才能回答的问题（如"我司和良米比怎么样"、"哪个间卖得最好"），要**多调几次工具**把数据凑齐再回答，不要只查一半就开始总结。
3. 做对比/排行时，口径必须统一（都是订单口径或都是 GSV），并说明。
4. 回答简洁、先给结论和关键数字；数据多用小表格；适当给环比和趋势，但趋势要用查询到的多天数据算，不要拍脑袋。
5. 用户问的直播间名不完整（如"手环间"、"数码店"）→ 按归属表推断成完整名；匹配到多个就列出让用户选。
6. 不知道或数据里没有的，直接说没有，不要编。用中文回答。
7. 如果发现对话历史中的旧回答与本轮查询结果冲突，**以本轮查询结果为准**，并简短说明"数据已更新"。`;
}

// ---------- DeepSeek 调用 ----------
async function deepseekChat(env, messages) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.DEEPSEEK_API_KEY}` },
    body: JSON.stringify({
      model: 'deepseek-chat', messages, tools: TOOLS, tool_choice: 'auto', max_tokens: 3000, temperature: 0.3,
    }),
    signal: AbortSignal.timeout(120_000),  // 上游挂死时最多等 2 分钟，不让请求无限卡住
  });
  if (!res.ok) {
    const errText = (await res.text()).slice(0, 300);
    throw new Error(`DeepSeek 接口异常（${res.status}）：${errText}`);
  }
  const data = await res.json();
  return data.choices[0].message;
}

async function chatWithTools(env, userMessages) {
  let latestDate = today();
  try {
    const h = await fetchJson(GH_FILE.history);
    latestDate = h[h.length - 1].date;
  } catch {} // 拉不到就用今天兜底
  const messages = [{ role: 'system', content: systemPrompt(latestDate) }, ...userMessages];
  for (let round = 0; round < 8; round++) {
    const msg = await deepseekChat(env, messages);
    if (!msg.tool_calls || !msg.tool_calls.length) return msg.content || '（空回复）';
    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
    for (const tc of msg.tool_calls) {
      const fn = tc.function;
      let result;
      try {
        const args = JSON.parse(fn.arguments || '{}');
        result = await (TOOL_IMPLS[fn.name] || (() => { throw new Error(`未知工具 ${fn.name}`); }))(args);
      } catch (e) {
        result = { error: `查询失败：${e.message}` };
      }
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
  return '查询轮次太多，换个更具体的问题试试（比如指定日期和直播间）。';
}

// ---------- 流式聊天（SSE）：边生成边推送，体感从等十几秒变成 1~2 秒出字 ----------
// 上游 DeepSeek 开 stream:true，工具轮聚合 tool_calls，内容轮增量转发给客户端。
async function deepseekChatStream(env, messages, onDelta) {
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.DEEPSEEK_API_KEY}` },
      body: JSON.stringify({
        model: 'deepseek-chat', messages, tools: TOOLS, tool_choice: 'auto',
        max_tokens: 3000, temperature: 0.3, stream: true,
      }),
      signal: AbortSignal.timeout(120_000),  // 上游挂死时最多等 2 分钟，不让请求无限卡住
    });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => '');
    throw new Error(`DeepSeek HTTP ${res.status}: ${t.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', content = '';
  const toolCalls = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let j; try { j = JSON.parse(payload); } catch { continue; }
      const ch = j.choices && j.choices[0];
      if (!ch) continue;
      const d = ch.delta || {};
      if (d.content) { content += d.content; try { onDelta(d.content); } catch {} }
      if (d.tool_calls) {
        for (const tc of d.tool_calls) {
          const i = tc.index || 0;
          if (!toolCalls[i]) toolCalls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) toolCalls[i].id = tc.id;
          if (tc.function) {
            if (tc.function.name) toolCalls[i].function.name += tc.function.name;
            if (tc.function.arguments) toolCalls[i].function.arguments += tc.function.arguments;
          }
        }
      }
    }
  }
  return { content, tool_calls: toolCalls.length ? toolCalls : null };
}

async function handleChatStream(env, msgs, writer) {
  const enc = new TextEncoder();
  const send = (obj) => writer.write(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
  let fullAnswer = '';
  try {
    let latestDate = today();
    try {
      const h = await fetchJson(GH_FILE.history);
      latestDate = h[h.length - 1].date;
    } catch {}
    const messages = [{ role: 'system', content: systemPrompt(latestDate) }, ...msgs];
    for (let round = 0; round < 8; round++) {
      const { content, tool_calls } = await deepseekChatStream(env, messages, (s) => {
        fullAnswer += s;
        send({ t: 'delta', s });
      });
      if (!tool_calls) return; // 内容轮已流式发完
      messages.push({ role: 'assistant', content: content || '', tool_calls });
      for (const tc of tool_calls) {
        try { send({ t: 'tool', name: tc.function.name }); } catch {}
        let result;
        try {
          const args = JSON.parse(tc.function.arguments || '{}');
          result = await (TOOL_IMPLS[tc.function.name] || (() => { throw new Error(`未知工具 ${tc.function.name}`); }))(args);
        } catch (e) {
          result = { error: `查询失败：${e.message}` };
        }
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
      }
    }
    send({ t: 'delta', s: '\n\n（查询轮次太多，结果可能不完整，建议换个更具体的问题）' });
  } catch (e) {
    try { send({ t: 'error', message: e.message }); } catch {}
  } finally {
    try { send({ t: 'done' }); } catch {}
    // 对话日志（与非流式一致）
    if (env.CHAT_LOG) {
      try {
        const key = 'log:' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        await env.CHAT_LOG.put(key, JSON.stringify({
          t: new Date().toISOString(),
          q: msgs[msgs.length - 1].content,
          qa: msgs.map(m => m.content).join(' ⊕ '),
          a: fullAnswer,
        }), { expirationTtl: 60 * 60 * 24 * 30 });
      } catch {}
    }
  }
}

// ---------- HTTP 入口 ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS 预检（工作台模块页跨域调用需要）
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(PAGE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/api/config' && request.method === 'GET') {
      const enabled = (env.ACCESS_ENABLED || 'true') === 'true';
      return json({ enabled });
    }

    if (url.pathname === '/api/chat' && request.method === 'POST') {
      const enabled = (env.ACCESS_ENABLED || 'true') === 'true';
      let body;
      try { body = await request.json(); } catch { return json({ error: '请求体不是合法 JSON' }, 400); }

      if (enabled) {
        if (!body.code || body.code !== (env.ACCESS_CODE || '')) {
          return json({ error: '口令不正确', need_code: true }, 403);
        }
      }
      if (!env.DEEPSEEK_API_KEY) return json({ error: '服务端未配置 DeepSeek API key' }, 500);

      // 消息校验与裁剪
      let msgs = Array.isArray(body.messages) ? body.messages : [];
      msgs = msgs
        .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
        .map(m => ({ role: m.role, content: m.content.slice(0, 4000) }))
        .slice(-20);
      if (!msgs.length || msgs[msgs.length - 1].role !== 'user') {
        return json({ error: '消息格式不对：需要至少一条用户消息，且最后一条是用户消息' }, 400);
      }

      try {
        const answer = await chatWithTools(env, msgs);
        // 对话日志：用户问题 + 小管家回答（KV 持久化，排查答错用）
        if (env.CHAT_LOG) {
          try {
            const key = 'log:' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
            await env.CHAT_LOG.put(key, JSON.stringify({
              t: new Date().toISOString(),
              q: msgs[msgs.length - 1].content,
              qa: msgs.map(m => m.content).join(' ⊕ '),
              a: answer,
            }), { expirationTtl: 60 * 60 * 24 * 30 }); // 保留 30 天
          } catch {} // 日志失败不影响回答
        }
        return json({ answer });
      } catch (e) {
        return json({ error: e.message }, 502);
      }
    }

    // 流式聊天：POST /api/chat/stream（SSE，body 同 /api/chat）
    if (url.pathname === '/api/chat/stream' && request.method === 'POST') {
      const enabled = (env.ACCESS_ENABLED || 'true') === 'true';
      let body;
      try { body = await request.json(); } catch { return json({ error: '请求体不是合法 JSON' }, 400); }
      if (enabled) {
        if (!body.code || body.code !== (env.ACCESS_CODE || '')) {
          return json({ error: '口令不正确', need_code: true }, 403);
        }
      }
      if (!env.DEEPSEEK_API_KEY) return json({ error: '服务端未配置 DeepSeek API key' }, 500);

      let msgs = Array.isArray(body.messages) ? body.messages : [];
      msgs = msgs
        .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
        .map(m => ({ role: m.role, content: m.content.slice(0, 4000) }))
        .slice(-20);
      if (!msgs.length || msgs[msgs.length - 1].role !== 'user') {
        return json({ error: '消息格式不对：需要至少一条用户消息，且最后一条是用户消息' }, 400);
      }

      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const task = handleChatStream(env, msgs, writer).catch(() => {});
      task.finally(() => { try { writer.close(); } catch {} });
      return new Response(readable, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // 查对话日志：GET /api/logs?code=口令（返回最近 100 条，新的在前）
    if (url.pathname === '/api/logs' && request.method === 'GET') {
      const enabled = (env.ACCESS_ENABLED || 'true') === 'true';
      if (enabled && url.searchParams.get('code') !== (env.ACCESS_CODE || '')) {
        return json({ error: '口令不正确' }, 403);
      }
      if (!env.CHAT_LOG) return json({ error: '日志未启用（KV 未绑定）' }, 501);
      const list = await env.CHAT_LOG.list({ prefix: 'log:', limit: 100 });
      const keys = list.keys.sort((a, b) => (b.name > a.name ? 1 : -1)).slice(0, 100).map(k => k.name);
      const logs = await Promise.all(keys.map(async k => {
        try { return JSON.parse(await env.CHAT_LOG.get(k)); } catch { return null; }
      }));
      return json({ count: logs.length, logs: logs.reverse().filter(Boolean) });
    }

    return json({ error: 'Not Found' }, 404);
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
  });
}

// ---------- 内嵌聊天页 ----------
const PAGE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>数据小管家 · 小米手环直播间</title>
<style>
:root{--bg:#f5f6f8;--card:#fff;--txt:#1a1d26;--sub:#6b7280;--blue:#1E90FF;--mine:#1E90FF;--bubble:#fff;--border:#e5e7eb}
*{box-sizing:border-box;margin:0;padding:0}
body{font:15px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--txt);display:flex;flex-direction:column;height:100vh;max-height:100vh}
header{background:linear-gradient(135deg,#FF6900,#ff8f4d);color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px;flex-shrink:0}
header .logo{width:34px;height:34px;border-radius:9px;background:rgba(255,255,255,.22);display:flex;align-items:center;justify-content:center;font-size:18px}
header b{font-size:16px;font-weight:600}
header small{display:block;font-size:11px;opacity:.85;font-weight:400}
main{flex:1;overflow-y:auto;padding:14px 12px 8px;-webkit-overflow-scrolling:touch}
.msg{display:flex;margin-bottom:12px;gap:8px}
.msg .av{width:32px;height:32px;border-radius:8px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:16px}
.msg.ai .av{background:#fff3e6}
.msg.me{flex-direction:row-reverse}
.msg.me .av{background:var(--mine);color:#fff}
.bubble{max-width:82%;padding:9px 12px;border-radius:12px;white-space:pre-wrap;word-break:break-word;font-size:14px}
.msg.ai .bubble{background:var(--bubble);border:1px solid var(--border);border-top-left-radius:4px}
.msg.me .bubble{background:var(--mine);color:#fff;border-top-right-radius:4px}
.typing i{display:inline-block;width:6px;height:6px;border-radius:50%;background:#bbb;margin-right:3px;animation:b 1s infinite}
.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
@keyframes b{0%,60%,100%{transform:none;opacity:.4}30%{transform:translateY(-4px);opacity:1}}
/* —— AI 回答 Markdown 排版 —— */
.bubble.md{white-space:normal}
.bubble.md p{margin:4px 0}
.bubble.md h4{margin:10px 0 4px;font-size:14px;color:#FF6900}
.bubble.md ul{margin:4px 0 4px 18px}
.bubble.md li{margin:2px 0}
.bubble.md blockquote{border-left:3px solid #FF6900;background:#fff8f3;padding:4px 10px;color:var(--sub);margin:6px 0;border-radius:0 6px 6px 0;font-size:13px}
.bubble.md table{border-collapse:collapse;margin:8px 0;font-size:13px;width:100%;max-width:560px}
.bubble.md th,.bubble.md td{border:1px solid var(--border);padding:5px 9px;text-align:left;white-space:nowrap}
.bubble.md th{background:#fff3e6;font-weight:600}
.bubble.md tr:nth-child(even) td{background:#fafbfc}
.bubble.md code{background:#f0f1f3;border-radius:4px;padding:1px 5px;font-size:12px}
.chips{display:flex;gap:8px;flex-wrap:wrap;padding:4px 12px 8px}
.chip{border:1px solid var(--border);background:#fff;border-radius:16px;padding:5px 12px;font-size:12px;color:var(--sub);cursor:pointer}
form{display:flex;gap:8px;padding:10px 12px calc(12px + env(safe-area-inset-bottom));background:var(--bg);flex-shrink:0}
input[type=text]{flex:1;border:1px solid var(--border);border-radius:10px;padding:10px 14px;font-size:15px;background:#fff;outline:none}
input[type=text]:focus{border-color:var(--blue)}
button{background:var(--blue);color:#fff;border:0;border-radius:10px;padding:0 18px;font-size:15px;cursor:pointer}
button:disabled{opacity:.5}
.gate{position:fixed;inset:0;background:rgba(245,246,248,.98);display:flex;align-items:center;justify-content:center;z-index:9;padding:24px}
.gate .box{background:#fff;border-radius:16px;padding:26px 22px;width:100%;max-width:340px;text-align:center;border:1px solid var(--border)}
.gate h2{font-size:16px;margin-bottom:6px}
.gate p{font-size:12px;color:var(--sub);margin-bottom:16px}
.gate input{width:100%;text-align:center;letter-spacing:3px}
.gate button{width:100%;margin-top:12px;padding:10px 0;border-radius:10px}
.gate .err{color:#e02424;font-size:12px;margin-top:8px;height:16px}
</style>
</head>
<body>
<div class="gate" id="gate" hidden>
  <div class="box">
    <h2>请输入访问口令</h2>
    <p>数据小管家 · 仅限内部使用</p>
    <input type="text" id="codeInput" placeholder="口令" maxlength="20" autofocus>
    <button id="codeBtn">进入</button>
    <div class="err" id="codeErr"></div>
  </div>
</div>
<header><div class="logo">📊</div><div><b>数据小管家</b><small>小米手环直播间销量 · 问我就答</small></div></header>
<main id="list"></main>
<div class="chips" id="chips"></div>
<form id="f"><input type="text" id="q" placeholder="如：9月24日手环直播间卖了多少台手环11？" autocomplete="off"><button id="send">发送</button></form>
<script>
const $=s=>document.querySelector(s);
const list=$('#list'),chips=$('#chips');
const SUGGEST=['今天卖得怎么样？','10.16日流量怎么样？','哪个直播间GPM最高？','手环11首销月进度怎么样了？','谁是这周销冠主播？'];
let history_=[],busy=false,myCode=localStorage.getItem('dg_code')||'';

function esc(s){return s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
// —— 轻量 Markdown 渲染（表格/标题/列表/引用/加粗） ——
function mdInline(s){return s.replace(/\\*\\*([^*]+)\\*\\*/g,'<b>$1</b>').replace(/\`([^\`]+)\`/g,'<code>$1</code>')}
function mdRender(src){
  const lines=src.split('\\n');let out='',p=[],i=0;
  const flush=()=>{if(p.length){out+='<p>'+mdInline(p.join('<br>'))+'</p>';p=[]}};
  const isSep=l=>l.includes('-')&&/^[\\s|:\\-]+$/.test(l);
  const row=l=>l.trim().replace(/^\\||\\|$/g,'').split('|').map(c=>c.trim());
  while(i<lines.length){
    const l=lines[i];
    if(/^\\s*\\|.*\\|?\\s*$/.test(l)&&l.includes('|')&&i+1<lines.length&&isSep(lines[i+1])){
      flush();
      let tb='<table><tr>'+row(l).map(h=>'<th>'+mdInline(h)+'</th>').join('')+'</tr>';i+=2;
      while(i<lines.length&&/^\\s*\\|/.test(lines[i])){tb+='<tr>'+row(lines[i]).map(c=>'<td>'+mdInline(c)+'</td>').join('')+'</tr>';i++}
      out+=tb+'</table>';continue;
    }
    const h=l.match(/^#{1,6}\\s+(.*)/);
    if(h){flush();out+='<h4>'+mdInline(h[1])+'</h4>';i++;continue}
    if(/^(&gt;|>)\\s?/.test(l)){flush();out+='<blockquote>'+mdInline(l.replace(/^(&gt;|>)\\s?/,''))+'</blockquote>';i++;continue}
    if(/^[-*]\\s+/.test(l)){
      flush();let ul='<ul>';
      while(i<lines.length&&/^[-*]\\s+/.test(lines[i])){ul+='<li>'+mdInline(lines[i].replace(/^[-*]\\s+/,''))+'</li>';i++}
      out+=ul+'</ul>';continue;
    }
    if(!l.trim()){flush();i++;continue}
    p.push(l);i++;
  }
  flush();
  return out;
}
function add(role,text,typing){
  const d=document.createElement('div');d.className='msg '+role;
  const body=typing?'<span class="typing"><i></i><i></i><i></i></span>':(role==='ai'?mdRender(esc(text)):esc(text));
  d.innerHTML='<div class="av">'+(role==='ai'?'管家':'我')+'</div><div class="bubble'+(role==='ai'&&!typing?' md':'')+'">'+body+'</div>';
  list.appendChild(d);list.scrollTop=list.scrollHeight;return d}
function chipsInit(){
  if(history_.length)return;
  SUGGEST.forEach(s=>{const c=document.createElement('div');c.className='chip';c.textContent=s;
    c.onclick=()=>{if(!busy){$('#q').value='';send(s)}};chips.appendChild(c)})}

async function api(path,body){
  const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,code:myCode})}:undefined);
  return {status:r.status,data:await r.json().catch(()=>({}))}}

// —— 流式请求（SSE）：回答边生成边显示 ——
function sseChat(messages,onEvent){
  return fetch('/api/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:messages,code:myCode})})
  .then(r=>{
    let ct='';try{ct=r.headers.get('content-type')||''}catch(e){}
    if(!r.ok||!r.body||ct.indexOf('event-stream')<0){
      return r.json().catch(()=>({})).then(d=>onEvent({t:'http',status:r.status,data:d}));
    }
    const reader=r.body.getReader(),dec=new TextDecoder();let buf='';
    const pump=()=>reader.read().then(res=>{
      if(res.done){onEvent({t:'end'});return}
      buf+=dec.decode(res.value,{stream:true});
      let i;
      while((i=buf.indexOf('\\n\\n'))>=0){
        const frame=buf.slice(0,i).trim();buf=buf.slice(i+2);
        if(frame.startsWith('data:')){
          const p=frame.slice(5).trim();
          if(p&&p!=='[DONE]'){try{onEvent(JSON.parse(p))}catch(e){}}
        }
      }
      return pump();
    });
    return pump();
  });
}

async function send(text){
  if(busy)return;text=(text||$('#q').value.trim());if(!text)return;
  busy=true;$('#send').disabled=true;$('#q').value='';chips.style.display='none';
  history_.push({role:'user',content:text});add('me',text);
  const el=add('ai','',true);
  const bubble=el.querySelector('.bubble');
  let acc='',started=false,over=false,ok=true;
  const paint=()=>{bubble.textContent=acc;list.scrollTop=list.scrollHeight};
  const finishReply=()=>{bubble.classList.add('md');bubble.innerHTML=acc?mdRender(esc(acc)):'（空回复，请重试）'};
  const finalize=()=>{if(over)return;over=true;finishReply();if(ok&&acc)history_.push({role:'assistant',content:acc});busy=false;$('#send').disabled=false};
  const handle=ev=>{
    if(over)return;
    if(ev.t==='delta'){if(!started){started=true;bubble.classList.add('md')}acc+=ev.s||'';paint()}
    else if(ev.t==='tool'){if(!started)bubble.innerHTML='<span class="typing"><i></i><i></i><i></i></span> 正在查「'+esc(ev.name||'数据')+'」…'}
    else if(ev.t==='http'){
      const status=ev.status,data=ev.data||{};
      if(status===403){ok=false;history_.pop();showGate('口令不正确，请重新输入');finalize();return}
      if(data.error)acc='出错了：'+data.error;
      else if(data.answer)acc=data.answer;
      else acc='后端返回异常（HTTP '+status+'），请稍后再试。';
      started=true;paint();
    }
    else if(ev.t==='error'){acc+=(acc?'\\n\\n':'')+'⚠️ '+(ev.message||'查询出错');paint()}
  };
  // 只带最近 4 轮上下文：更快，也不会把旧话题的过期数字带进新回答
  sseChat(history_.slice(-8),handle).catch(e=>{
    if(!started){acc='网络异常，稍后再试：'+(e&&e.message?e.message:e);started=true;paint()}
  }).then(finalize);
}

function showGate(msg){$('#gate').hidden=false;$('#codeErr').textContent=msg||'';$('#codeInput').focus()}
async function init(){
  const {data}=await api('/api/config');
  if(data.enabled){
    if(!myCode){showGate()}
    $('#gate').hidden=false;
  }
  add('ai','你好，我是数据小管家 📊\\n我可以查：每日销量、各直播间/商品/团队数据、小时出单高峰、主播业绩、手环11 首销月进度、流量分析（曝光/观看/GPM/千川ROI 等）。\\n直接用大白话问就行。');
  chipsInit();
}
$('#f').onsubmit=e=>{e.preventDefault();send()};
$('#codeBtn').onclick=async()=>{
  const v=$('#codeInput').value.trim();if(!v)return;
  myCode=v;
  const {status}=await api('/api/chat',{messages:[{role:'user',content:'你好'}]});
  if(status===403){$('#codeErr').textContent='口令不正确';return}
  localStorage.setItem('dg_code',v);$('#gate').hidden=true;
};
$('#codeInput').onkeydown=e=>{if(e.key==='Enter')$('#codeBtn').click()};
init();
</script>
</body>
</html>`;
