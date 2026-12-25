// 第三层筛查：从投稿 tags 里再筛舞蹈/cos/颜值 类账号
// 目标：partB 未定性（SUSPECT+CLEAN）的账号，查其最近投稿的 tags
// 用法：node tagscan.mjs   需要已登录的浏览器 profile（可复用）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MAX_VIDS = 3;          // 每账号最多查几个视频的 tags

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const save = (f, d) => fs.writeFileSync(path.join(ROOT, f), JSON.stringify(d, null, 2));

/* 标签关键词（比标题/分区更直接指向内容） */
const T_DANCE  = /宅舞|舞蹈|舞见|翻跳|编舞|韩舞|kpop|KPOP|女团舞|随机舞蹈|手势舞|跳舞|舞力|cover|舞蹈区/i;
const T_COS    = /cosplay|coser|cos\b|c服|漫展|cos正片|c圈/i;
const T_BEAUTY = /写真|美图|颜值|美妆|仿妆|擦边|丝袜|黑丝|白丝|福利|模特|御姐|甜妹|软妹|萌妹|变装|美女|纯欲/i;

function classifyByTags(tags) {
  const hay = tags.join(' ');
  if (T_DANCE.test(hay)) return 'DANCE';
  if (T_COS.test(hay)) return 'COS';
  if (T_BEAUTY.test(hay)) return 'BEAUTY';
  return null;
}

/* ---------------- WBI 签名（arc/search 需要） ---------------- */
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

async function main() {
  const b = load('deepscan_b.json');
  const targets = [...b.SUSPECT, ...b.CLEAN];
  console.log(`>>> 待 tag 筛查: ${targets.length} 人`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    const navR = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
    const nav = await navR.json();
    if (!(nav.code === 0 && nav.data && nav.data.isLogin)) throw new Error('未登录');
    const img = nav.data.wbi_img.img_url, sub = nav.data.wbi_img.sub_url;
    const wbi = { img_key: img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.')), sub_key: sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.')) };
    console.log('>>> 登录成功:', nav.data.uname);

    const hits = { DANCE: [], COS: [], BEAUTY: [] };
    const missed = [];
    let i = 0;
    for (const t of targets) {
      i++;
      let classified = null;
      let checked = 0;
      try {
        const q = encWbi({ mid: t.mid, pn: 1, ps: MAX_VIDS, order: 'pubdate', platform: 'web' }, wbi.img_key, wbi.sub_key);
        const ar = await ctx.request.get(`https://api.bilibili.com/x/space/wbi/arc/search?${q}`, {
          headers: { Referer: `https://space.bilibili.com/${t.mid}/` },
        });
        const aj = await ar.json();
        const vlist = (aj.code === 0 && aj.data && aj.data.list && aj.data.list.vlist) ? aj.data.list.vlist : [];
        for (const v of vlist.slice(0, MAX_VIDS)) {
          checked++;
          const tr = await ctx.request.get(`https://api.bilibili.com/x/tag/archive/tags?bvid=${v.bvid}`, {
            headers: { Referer: `https://www.bilibili.com/video/${v.bvid}` },
          });
          const tj = await tr.json();
          if (tj.code === 0 && Array.isArray(tj.data)) {
            classified = classifyByTags(tj.data.map(x => x.tag_name));
            if (classified) break;
          }
          await sleep(jitter(150, 350));
        }
      } catch { /* 单用户失败跳过 */ }
      if (classified) {
        hits[classified].push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: classified });
      } else {
        missed.push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: 'NONE', vidsChecked: checked });
      }
      await sleep(jitter(200, 450));
      if (i % 100 === 0) console.log(`    已查 ${i}/${targets.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length}`);
    }

    save('tagscan.json', { DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: missed });
    console.log('='.repeat(60));
    console.log('TAG 筛查完成');
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    console.log(`  NONE:  ${missed.length}`);
  } finally {
    await ctx.close();
  }
}

main().catch(e => { console.error('出错:', e.message); process.exit(1); });
