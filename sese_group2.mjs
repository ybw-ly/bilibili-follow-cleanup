// 读取"瑟瑟"关注分组全部成员（data 直接是数组结构）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TAGID = 82592272;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    const members = [];
    let pn = 1;
    const PS = 50;
    while (true) {
      const r = await ctx.request.get(`https://api.bilibili.com/x/relation/tag?tagid=${TAGID}&pn=${pn}&ps=${PS}`);
      const j = await r.json();
      if (j.code !== 0) { console.error(`接口失败: ${j.code} ${j.message}`); break; }
      const arr = Array.isArray(j.data) ? j.data : (j.data && j.data.list) || [];
      members.push(...arr);
      console.log(`  第${pn}页: ${arr.length}条，累计 ${members.length}`);
      if (arr.length < PS) break;
      pn++;
      await sleep(jitter(250, 500));
    }

    console.log(`\n>>> "瑟瑟"分组共 ${members.length} 人:`);
    members.forEach((u, i) => console.log(`${String(i + 1).padStart(3)}. ${u.uname} (mid=${u.mid}) | ${(u.sign || '').slice(0, 40)}`));

    const list = members.map(u => ({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: 'SESE', src: '瑟瑟分组' }));
    fs.writeFileSync(path.join(ROOT, 'matches.json'), JSON.stringify(list, null, 2));
    console.log(`\n>>> 已写入 matches.json（${list.length} 人）`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
