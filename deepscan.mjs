/* ============================================================================
 * 深度核实：对【仍然关注】的账号做多信号交叉分类
 *
 *   node deepscan.mjs partA  第一层（免浏览器）：基于 followings.json 快照，
 *                             用 昵称/签名/官方认证 的扩展关键词分类
 *   node deepscan.mjs partB  第二层（需浏览器+登录）：重新拉取当前关注，
 *                             对第一层未命中的账号查近期投稿分区，二次补判
 *
 * 输出：
 *   deepscan_a.json  partA 结果
 *   deepscan_b.json  partB 结果
 *   deepscan.json    合并结果 { DANCE, COS, BEAUTY, SUSPECT, CLEAN }
 *   打印每类命中数与样例
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const ARCHIVE_COUNT = 6;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---------------- 已处理集合 ---------------- */
const loadJson = f => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { return []; } };
function getRemovedMids() {
  const backup = loadJson('matches_215_backup.json');      // 全部 215
  const inflight = loadJson('matches.json');               // 断点清单（取关进行中）
  const done = backup.slice(0, Math.max(0, 215 - inflight.length)); // 已完成的 100
  return new Set([...done.map(x => x.mid), ...inflight.map(x => x.mid)]);
}
const KEEP_MIDS = new Set([9717562, 252061392, 525262749]); // 星际老男孩 / PoizonZ零零零 / 刺青师豆芽

/* ---------------- 扩展关键词（相对第一轮更宽） ---------------- */
const R_DANCE  = /舞见|宅舞|舞蹈|跳舞|翻跳|编舞|街舞|爵士|中国舞|拉丁|韩舞|女团舞|手势舞|古典舞|舞力|dancer|舞蹈区|随机舞蹈|kpop翻跳|kpop舞蹈|KPOP/i;
const R_COS    = /cosplay|coser|出cos|接cos|漫展|c服|cos正片|c圈|cos\b/i;
const R_BEAUTY = /颜值|写真|美图|美女|女神|性感|福利|图包|写真集|纯欲|御姐|甜妹|软妹|萌妹|模特|出片|美妆|仿妆|擦边|丝袜|黑丝|白丝/i;
const R_SUSPECT= /直播|开播|上舰|舰长|提督|打赏|送礼物|应援团|私信(获取|解锁|福利)|加v|充值|充电解锁/i;

function classifyHay(hay) {
  if (R_DANCE.test(hay)) return 'DANCE';
  if (R_COS.test(hay)) return 'COS';
  if (R_BEAUTY.test(hay)) return 'BEAUTY';
  if (R_SUSPECT.test(hay)) return 'SUSPECT';
  return 'CLEAN';
}

/* ================= PART A：免浏览器快照分类 ================= */
function partA() {
  const all = loadJson('followings.json');           // 1478 快照
  const removed = getRemovedMids();
  const rest = all.filter(u => !removed.has(u.mid) && !KEEP_MIDS.has(u.mid));
  const groups = { DANCE: [], COS: [], BEAUTY: [], SUSPECT: [], CLEAN: [] };
  for (const u of rest) {
    const hay = [u.uname, u.sign || '', (u.official_verify && u.official_verify.desc) || ''].join(' ');
    groups[classifyHay(hay)].push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: classifyHay(hay) });
  }
  fs.writeFileSync(path.join(ROOT, 'deepscan_a.json'), JSON.stringify(groups, null, 2));
  console.log('='.repeat(60));
  console.log(`PART A（免浏览器，基于 ${all.length} 人快照）`);
  console.log(`  剩余待判（已扣掉 215 命中 + 3 保留）: ${rest.length}`);
  for (const k of ['DANCE', 'COS', 'BEAUTY', 'SUSPECT', 'CLEAN']) {
    console.log(`  ${k}: ${groups[k].length}${groups[k].length ? '  例: ' + groups[k].slice(0, 5).map(x => x.uname).join(' / ') : ''}`);
  }
  console.log('\n>>> 下一步: 登录态下跑  node deepscan.mjs partB  对 CLEAN+SUSPECT 查投稿分区');
  return groups;
}

/* ================= PART B：浏览器分区复核 ================= */
/* ---------------- WBI 签名 ---------------- */
const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
const getMixinKey = orig => MIXIN_TAB.map(n => orig[n]).join('').slice(0, 32);
const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');
function encWbi(params, img_key, sub_key) {
  const mixin_key = getMixinKey(img_key + sub_key);
  params.wts = Math.floor(Date.now() / 1000);
  const qs = Object.keys(params).sort().filter(k => k !== 'w_rid')
    .map(k => { let v = params[k]; if (typeof v === 'string' && /[^\w!$&'()*+,.\-:=?@\[\]~]/.test(v)) v = ''; return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`; })
    .join('&');
  return `${qs}&w_rid=${md5(qs + mixin_key)}`;
}

async function partB() {
  const a = JSON.parse(fs.readFileSync(path.join(ROOT, 'deepscan_a.json'), 'utf8'));
  // 待查：PART A 里没定性的
  const targets = [...a.SUSPECT, ...a.CLEAN];
  console.log(`>>> PART B 待查投稿分区: ${targets.length} 人`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    const navR = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
    const nav = await navR.json();
    if (!(nav.code === 0 && nav.data && nav.data.isLogin)) throw new Error('未登录，请先扫码');
    const img = nav.data.wbi_img.img_url, sub = nav.data.wbi_img.sub_url;
    const wbi = { img_key: img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.')), sub_key: sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.')) };
    console.log('>>> 登录成功:', nav.data.uname);

    const b = { DANCE: [], COS: [], BEAUTY: [], SUSPECT: [], CLEAN: [] };
    let i = 0;
    for (const t of targets) {
      i++;
      try {
        const q = encWbi({ mid: t.mid, pn: 1, ps: ARCHIVE_COUNT, order: 'pubdate', platform: 'web' }, wbi.img_key, wbi.sub_key);
        const r = await ctx.request.get(`https://api.bilibili.com/x/space/wbi/arc/search?${q}`, {
          headers: { Referer: `https://space.bilibili.com/${t.mid}/` },
        });
        const j = await r.json();
        const vlist = (j.code === 0 && j.data && j.data.list && j.data.list.vlist) ? j.data.list.vlist : [];
        const typeids = vlist.map(x => x.typeid);
        const titles = vlist.map(x => (x.title || '')).join(' ');
        const hay = t.sign + ' ' + titles;
        let cat = classifyHay(hay);
        if (cat === 'CLEAN') {
          if (typeids.includes(129)) cat = 'DANCE';
          else if (typeids.includes(155) || typeids.includes(157)) cat = 'BEAUTY';
        }
        b[cat].push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: cat });
      } catch { b.SUSPECT.push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: 'SUSPECT' }); }
      await sleep(jitter(200, 450));
      if (i % 100 === 0) console.log(`    已查 ${i}/${targets.length}  DANCE=${b.DANCE.length} COS=${b.COS.length} BEAUTY=${b.BEAUTY.length} SUSPECT=${b.SUSPECT.length}`);
    }
    fs.writeFileSync(path.join(ROOT, 'deepscan_b.json'), JSON.stringify(b, null, 2));
    console.log('='.repeat(60));
    for (const k of ['DANCE', 'COS', 'BEAUTY', 'SUSPECT', 'CLEAN']) {
      console.log(`  ${k}: ${b[k].length}${b[k].length ? '  例: ' + b[k].slice(0, 8).map(x => x.uname).join(' / ') : ''}`);
    }
  } finally {
    await ctx.close();
  }
}

const cmd = process.argv[2];
if (cmd === 'partA') partA();
else if (cmd === 'partB') partB().catch(e => { console.error('出错:', e.message); process.exit(1); });
else { partA(); }
