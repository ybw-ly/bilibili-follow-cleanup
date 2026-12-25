// 测试：页面上下文内 fetch + Node端WBI签名，能否绕过412读到穿小林林的投稿
import { chromium } from 'playwright';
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
    // 先访问一个 bilibili 页面让浏览器指纹/cookie 就位
    await page.goto('https://space.bilibili.com/' + MID + '/video', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(5000);

    // Node端取 wbi 密钥 + 签名
    const navR = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
    const nav = await navR.json();
    const img = nav.data.wbi_img.img_url, sub = nav.data.wbi_img.sub_url;
    const ik = img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.'));
    const sk = sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.'));
    const url = 'https://api.bilibili.com/x/space/wbi/arc/search?' + encWbi({ mid: MID, pn: 1, ps: 10, order: 'pubdate', platform: 'web' }, ik, sk);

    // 在页面上下文内 fetch（带浏览器指纹/cookie/Origin）
    const result = await page.evaluate(async (u) => {
      const r = await fetch(u, { credentials: 'include' });
      return { status: r.status, body: await r.text() };
    }, url);

    console.log('页面内 fetch arc/search status:', result.status);
    if (result.status === 200) {
      const j = JSON.parse(result.body);
      if (j.code === 0 && j.data?.list?.vlist) {
        console.log('总投稿:', j.data.page?.count);
        j.data.list.vlist.slice(0, 8).forEach(v => console.log(`  [分区${v.typeid}] ${v.title}`));
      } else console.log('返回code:', j.code, j.message);
    } else {
      console.log('body前150字:', result.body.slice(0, 150));
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
