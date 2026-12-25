// 重扫 v2：拦截空间页自身的 arc/search 响应（页面加载时浏览器自带指纹，无 412），
// 拿到 typeid(分区) + 标题 + bvid，精确判定 cos/舞蹈/颜值
// 用法: node rescan2.mjs <limit?>    limit 可选（抽样用）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

const tag = JSON.parse(fs.readFileSync(path.join(ROOT, 'tagscan.json'), 'utf8'));
const targets = (tag.NONE || []).filter(x => x.vidsChecked === 0);

// 目标分区：129舞蹈 155时尚 157美妆
const TARGET_TIDS = new Set([129, 155, 157]);
// 强特征标题关键词（避免"跳舞"这类泛词误判游戏视频）
const R_COS    = /cosplay|coser|集邮|c服|漫展|签售|正片|角色扮演/i;
const R_DANCE  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|腿|长发|自拍|摆拍/i;
// 隐性关键词（vlog/旅拍/清凉/沙滩 类，配合动态视频维度）
const R_VLOG   = /vlog|VLOG|旅拍|沙滩|海|度假|旅行|出差|日常vlog|记录/;
// 动态视频标题特征（区别于投稿：更多个人向内容）
const R_DYN    = /办卡|舰长|上舰|打卡|约|扩列|互关|私信|直播通知|二创授权/i;

async function main() {
  const limit = process.argv[2] ? parseInt(process.argv[2]) : targets.length;
  const todo = targets.slice(0, limit);
  console.log(`>>> 重扫 v2：待处理 ${todo.length} 人`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(3000);

    const hits = { DANCE: [], COS: [], BEAUTY: [] };
    const none = [];
    let i = 0, gotResponse = 0;

    for (const t of todo) {
      i++;
      let captured = null;
      const onResp = async resp => {
        const u = resp.url();
        if (u.includes('/x/space/wbi/arc/search') || u.includes('/x/space/arc/search')) {
          try {
            const j = await resp.json();
            if (j && j.data && j.data.list && Array.isArray(j.data.list.vlist)) captured = j.data.list.vlist;
          } catch {}
        }
      };
      page.on('response', onResp);
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 25000 });
        // 等待 arc/search 响应（最多 4 秒）
        for (let w = 0; w < 8 && !captured; w++) await sleep(500);
      } catch {}
      page.off('response', onResp);

      if (captured && captured.length) {
        gotResponse++;
        const vids = captured.slice(0, 10);
        let best = null;
        for (const v of vids) { const c = classifyOne(v); if (c) { best = { cat: c, v }; break; } }
        if (best) hits[best.cat].push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: best.cat, sample: `${best.v.title} (分区${best.v.typeid})` });
        else none.push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: 'NONE', titles: vids.slice(0, 2).map(v => v.title) });
      } else {
        none.push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: 'NO_RESP', titles: [] });
      }

      await sleep(jitter(800, 1500));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length} 有响应=${gotResponse}`);
    }

    const result = { DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: none, processed: i, gotResponse };
    fs.writeFileSync(path.join(ROOT, 'rescan2.json'), JSON.stringify(result, null, 2));
    console.log('='.repeat(60));
    console.log(`重扫完成（处理 ${i} 人，有响应 ${gotResponse}）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    console.log(`  NONE:  ${none.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k}（最多12例）---`);
        hits[k].slice(0, 12).forEach(x => console.log(`   ${x.uname} | ${x.sample}`));
      }
    });
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
