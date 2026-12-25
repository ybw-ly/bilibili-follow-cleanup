// 读取 B 站关注分组，找到"瑟瑟"分组并拉取全部成员，输出到 matches.json
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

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

    // 1. 列出所有关注分组
    console.log('>>> 读取关注分组列表…');
    const tagsR = await ctx.request.get('https://api.bilibili.com/x/relation/tags');
    const tagsJ = await tagsR.json();
    if (tagsJ.code !== 0) throw new Error(`分组列表失败: ${tagsJ.code} ${tagsJ.message}`);
    const tags = tagsJ.data || [];
    console.log(`>>> 共 ${tags.length} 个分组:`);
    tags.forEach(t => console.log(`  [tagid=${t.tagid}] ${t.name} (${t.count}人)`));

    // 2. 找"瑟瑟"分组
    const seseName = tags.find(t => t.name === '瑟瑟') || tags.find(t => t.name.includes('瑟瑟'));
    if (!seseName) {
      console.log('\n!!! 未找到"瑟瑟"分组，请检查上方列表中的分组名');
      return;
    }
    const tagid = seseName.tagid;
    console.log(`\n>>> 命中分组: ${seseName.name} (tagid=${tagid}, ${seseName.count}人)`);

    // 3. 分页拉取该分组全部成员
    const members = [];
    let pn = 1, total = Infinity;
    while (members.length < total) {
      const r = await ctx.request.get(`https://api.bilibili.com/x/relation/tag?tagid=${tagid}&pn=${pn}&ps=20`);
      const j = await r.json();
      if (j.code !== 0) { console.error(`分页失败: ${j.code} ${j.message}`); break; }
      total = j.data.total;
      members.push(...j.data.list);
      console.log(`  已读 ${members.length}/${total}`);
      if (members.length >= total) break;
      pn++;
      await sleep(jitter(250, 500));
    }

    console.log(`\n>>> "瑟瑟"分组共 ${members.length} 人:`);
    members.forEach((u, i) => console.log(`${String(i + 1).padStart(3)}. ${u.uname} (mid=${u.mid}) | ${(u.sign || '').slice(0, 40)}`));

    // 4. 写入 matches.json 供取关
    const list = members.map(u => ({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: 'SESE', src: '瑟瑟分组' }));
    fs.writeFileSync(path.join(ROOT, 'matches.json'), JSON.stringify(list, null, 2));
    console.log(`\n>>> 已写入 matches.json（${list.length} 人），运行 node run.mjs unfollow --auto 取关`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
