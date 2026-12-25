// 页面内 fetch 方式重试 arc/search：确认能否绕过 412 读到穿小林林的投稿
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
    await page.goto('https://space.bilibili.com/' + MID + '/video', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(4000); // 等页面加载，让 buvid 指纹就位

    const result = await page.evaluate(async (mid) => {
      // 页面内 MD5 + WBI 签名（避免 412）
      const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
      const getMixinKey = o => MIXIN_TAB.map(n => o[n]).join('').slice(0, 32);
      // 页面内 MD5 实现（纯 JS）
      function md5js(s) {
        function rotl(x, c) { return (x << c) | (x >>> (32 - c)); }
        function toBytes(str) { const out = []; for (let i = 0; i < str.length * 8; i += 8) out[i >> 5] |= (str.charCodeAt(i / 8) & 0xff) << (i % 32); return out; }
        function toHex(a) { let h = ''; const hex = '0123456789abcdef'; for (let i = 0; i < a.length * 4; i++) h += hex[(a[i >> 2] >> ((i % 4) * 8 + 4)) & 0xf] + hex[(a[i >> 2] >> ((i % 4) * 8)) & 0xf]; return h; }
        const K = [0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391];
        let x = toBytes(s), len = s.length * 8;
        x[len >> 5] |= 0x80 << (len % 32);
        x[(((len + 64) >>> 9) << 4) + 14] = len;
        let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
        function F(x, y, z) { return (x & y) | (~x & z); } function G(x, y, z) { return (x & z) | (y & ~z); } function H(x, y, z) { return x ^ y ^ z; } function I(x, y, z) { return y ^ (x | ~z); }
        function FF(a, b, c, d, x, s, ac) { a = a + F(b, c, d) + x + ac; a = rotl(a, s) + b; return a; }
        function GG(a, b, c, d, x, s, ac) { a = a + G(b, c, d) + x + ac; a = rotl(a, s) + b; return a; }
        function HH(a, b, c, d, x, s, ac) { a = a + H(b, c, d) + x + ac; a = rotl(a, s) + b; return a; }
        function II(a, b, c, d, x, s, ac) { a = a + I(b, c, d) + x + ac; a = rotl(a, s) + b; return a; }
        for (let i = 0; i < x.length; i += 16) {
          const oa = a, ob = b, oc = c, od = d;
          a = FF(a, b, c, d, x[i], 7, K[0]); d = FF(d, a, b, c, x[i + 1], 12, K[1]); c = FF(c, d, a, b, x[i + 2], 17, K[2]); b = FF(b, c, d, a, x[i + 3], 22, K[3]);
          a = FF(a, b, c, d, x[i + 4], 7, K[4]); d = FF(d, a, b, c, x[i + 5], 12, K[5]); c = FF(c, d, a, b, x[i + 6], 17, K[6]); b = FF(b, c, d, a, x[i + 7], 22, K[7]);
          a = FF(a, b, c, d, x[i + 8], 7, K[8]); d = FF(d, a, b, c, x[i + 9], 12, K[9]); c = FF(c, d, a, b, x[i + 10], 17, K[10]); b = FF(b, c, d, a, x[i + 11], 22, K[11]);
          a = FF(a, b, c, d, x[i + 12], 7, K[12]); d = FF(d, a, b, c, x[i + 13], 12, K[13]); c = FF(c, d, a, b, x[i + 14], 17, K[14]); b = FF(b, c, d, a, x[i + 15], 22, K[15]);
          a = GG(a, b, c, d, x[i + 1], 5, K[16]); d = GG(d, a, b, c, x[i + 6], 9, K[17]); c = GG(c, d, a, b, x[i + 11], 14, K[18]); b = GG(b, c, d, a, x[i], 20, K[19]);
          a = GG(a, b, c, d, x[i + 5], 5, K[20]); d = GG(d, a, b, c, x[i + 10], 9, K[21]); c = GG(c, d, a, b, x[i + 15], 14, K[22]); b = GG(b, c, d, a, x[i + 4], 20, K[23]);
          a = GG(a, b, c, d, x[i + 9], 5, K[24]); d = GG(d, a, b, c, x[i + 14], 9, K[25]); c = GG(c, d, a, b, x[i + 3], 14, K[26]); b = GG(b, c, d, a, x[i + 8], 20, K[27]);
          a = GG(a, b, c, d, x[i + 13], 5, K[28]); d = GG(d, a, b, c, x[i + 2], 9, K[29]); c = GG(c, d, a, b, x[i + 7], 14, K[30]); b = GG(b, c, d, a, x[i + 12], 20, K[31]);
          a = HH(a, b, c, d, x[i + 5], 4, K[32]); d = HH(d, a, b, c, x[i + 8], 11, K[33]); c = HH(c, d, a, b, x[i + 11], 16, K[34]); b = HH(b, c, d, a, x[i + 14], 23, K[35]);
          a = HH(a, b, c, d, x[i + 1], 4, K[36]); d = HH(d, a, b, c, x[i + 4], 11, K[37]); c = HH(c, d, a, b, x[i + 7], 16, K[38]); b = HH(b, c, d, a, x[i + 10], 23, K[39]);
          a = HH(a, b, c, d, x[i + 13], 4, K[40]); d = HH(d, a, b, c, x[i], 11, K[41]); c = HH(c, d, a, b, x[i + 3], 16, K[42]); b = HH(b, c, d, a, x[i + 6], 23, K[43]);
          a = HH(a, b, c, d, x[i + 9], 4, K[44]); d = HH(d, a, b, c, x[i + 12], 11, K[45]); c = HH(c, d, a, b, x[i + 15], 16, K[46]); b = HH(b, c, d, a, x[i + 2], 23, K[47]);
          a = II(a, b, c, d, x[i], 6, K[48]); d = II(d, a, b, c, x[i + 7], 10, K[49]); c = II(c, d, a, b, x[i + 14], 15, K[50]); b = II(b, c, d, a, x[i + 5], 21, K[51]);
          a = II(a, b, c, d, x[i + 12], 6, K[52]); d = II(d, a, b, c, x[i + 3], 10, K[53]); c = II(c, d, a, b, x[i + 10], 15, K[54]); b = II(b, c, d, a, x[i + 1], 21, K[55]);
          a = II(a, b, c, d, x[i + 8], 6, K[56]); d = II(d, a, b, c, x[i + 15], 10, K[57]); c = II(c, d, a, b, x[i + 6], 15, K[58]); b = II(b, c, d, a, x[i + 13], 21, K[59]);
          a = II(a, b, c, d, x[i + 4], 6, K[60]); d = II(d, a, b, c, x[i + 11], 10, K[61]); c = II(c, d, a, b, x[i + 2], 15, K[62]); b = II(b, c, d, a, x[i + 9], 21, K[63]);
          a = a + oa; b = b + ob; c = c + oc; d = d + od;
        }
        return toHex([a, b, c, d]);
      }
      function encWbi(p, ik, sk) {
        const mixin = getMixinKey(ik + sk);
        p.wts = Math.floor(Date.now() / 1000);
        const qs = Object.keys(p).sort().filter(k => k !== 'w_rid')
          .map(k => { let v = p[k]; if (typeof v === 'string' && /[^\w!$&'()*+,.\-:=?@\[\]~]/.test(v)) v = ''; return encodeURIComponent(k) + '=' + encodeURIComponent(v); })
          .join('&');
        return qs + '&w_rid=' + md5js(qs + mixin);
      }
      // 页面内拿 wbi 密钥
      const navR = await fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' });
      const nav = await navR.json();
      const img = nav.data.wbi_img.img_url, sub = nav.data.wbi_img.sub_url;
      const ik = img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.'));
      const sk = sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.'));
      const url = 'https://api.bilibili.com/x/space/wbi/arc/search?' + encWbi({ mid, pn: 1, ps: 10, order: 'pubdate', platform: 'web' }, ik, sk);
      const r = await fetch(url, { credentials: 'include', headers: { Referer: 'https://space.bilibili.com/' + mid + '/video' } });
      return { status: r.status, body: await r.text() };
    }, MID);

    console.log('页面内 fetch arc/search status:', result.status);
    if (result.status === 200) {
      const j = JSON.parse(result.body);
      if (j.code === 0 && j.data) {
        const vlist = j.data.list?.vlist || [];
        console.log('总投稿:', j.data.page?.count);
        console.log('本次返回:', vlist.length);
        vlist.slice(0, 10).forEach(v => console.log(`  [分区${v.typeid}] ${v.title} (${v.bvid})`));
        // 顺便查这些视频的 tags
        for (const v of vlist.slice(0, 3)) {
          const tr = await page.evaluate(async bvid => {
            const r = await fetch('https://api.bilibili.com/x/tag/archive/tags?bvid=' + bvid, { credentials: 'include', headers: { Referer: 'https://www.bilibili.com/video/' + bvid } });
            return { status: r.status, body: await r.text() };
          }, v.bvid);
          try { const tj = JSON.parse(tr.body); console.log(`    tags: ${tj.data ? tj.data.map(x => x.tag_name).join(', ') : '(空)'}`); } catch { console.log('    tags解析失败', tr.status); }
          await sleep(300);
        }
      } else {
        console.log('返回code:', j.code, j.message);
      }
    } else {
      console.log('body前120字:', result.body.slice(0, 120));
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
