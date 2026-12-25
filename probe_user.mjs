// 一次性查询：穿小林林(mid=378106787) 的投稿分区/标题/tags，确认漏网原因
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 378106787;

const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
const getMixinKey = o => MIXIN_TAB.map(n => o[n]).join('').slice(0, 32);
const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');
function encWbi(p, ik, sk) {
  const mixin = getMixinKey(ik + sk);
  p.wts = Math.floor(Date.now() / 1000);
  const qs = Object.keys(p).sort().filter(k => k !== 'w_rid')
    .map(k => { let v = p[k]; if (typeof v === 'string' && /[^\w!$&'()*+,.\-:=?@\[\]~]/.test(v)) v = ''; return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`; })
    .join('&');
  return `${qs}&w_rid=${md5(qs + mixin)}`;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    const navR = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
    const nav = await navR.json();
    console.log('登录:', nav.data?.uname || nav.message);
    const img = nav.data.wbi_img.img_url, sub = nav.data.wbi_img.sub_url;
    const wbi = { img_key: img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.')), sub_key: sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.')) };

    const q = encWbi({ mid: MID, pn: 1, ps: 10, order: 'pubdate', platform: 'web' }, wbi.img_key, wbi.sub_key);
    const ar = await ctx.request.get(`https://api.bilibili.com/x/space/wbi/arc/search?${q}`, {
      headers: { Referer: `https://space.bilibili.com/${MID}/` },
    });
    const aj = await ar.json();
    const vlist = (aj.code === 0 && aj.data?.list?.vlist) ? aj.data.list.vlist : [];
    console.log(`\n投稿数: ${vlist.length}`);
    const TNAME = { 129: '舞蹈', 155: '时尚', 157: '美妆', 4: '游戏', 3: '音乐', 138: '生活', 20: '知识', 160: '其他' };
    for (const v of vlist) {
      console.log(`  [分区${v.typeid}(${TNAME[v.typeid]||'?'})] ${v.title}`);
      try {
        const tr = await ctx.request.get(`https://api.bilibili.com/x/tag/archive/tags?bvid=${v.bvid}`, {
          headers: { Referer: `https://www.bilibili.com/video/${v.bvid}` },
        });
        const tj = await tr.json();
        if (tj.code === 0 && Array.isArray(tj.data)) console.log(`      tags: ${tj.data.map(x => x.tag_name).join(', ')}`);
      } catch (e) { console.log('      tags读取失败'); }
      await sleep(200);
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
