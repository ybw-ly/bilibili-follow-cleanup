/* ============================================================================
 * 黑名单深度复查（抽样动态+视频，再筛一遍黑名单）
 *
 * 目标：从 bl_final.json 的黑名单里捞出"误丢的目标领域账号"（游戏/动漫/音乐/绘画/科技/学术）。
 * 抓取复用 dyn_tag_scan.mjs 框架：签名 → 投稿标题(30) → 视频tag(每账号前5个视频完整标签) → 动态滚动
 * 判定反转：全字段合并后命中 WL 目标领域词 → 候选救回白名单；
 *   但命中 cos/舞蹈/擦边强排除词 → 维持黑名单（疑 coser/擦边号）；
 *   仅命中二游角色名(GAME_T)而无 WL 强词 → 维持黑名单（按用户规则：二游角色名不判白）。
 *
 * 输出：bl_rescan_hits.json（含证据/建议）；断点续跑 + 风控冷却（同 dyn_tag_scan）
 * 用法: node bl_rescan.mjs [并发数]
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { WL, GAME_NAMES } from './wl_words.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const BL = path.join(ROOT, 'bl_final.json');
const CKPT = path.join(ROOT, 'bl_rescan_ckpt.json');
const OUT = path.join(ROOT, 'bl_rescan_hits.json');
const FAILED = path.join(ROOT, 'bl_rescan_failed.json');
/* 慢速模式：BL_SLOW=1 → 单并发串行 + 超长间隔，接近真人浏览，降低风控触发 */
const SLOW = process.env.BL_SLOW === '1';
const CONCURRENCY = SLOW ? 1 : Math.max(2, Math.min(24, parseInt(process.argv[2] || '5', 10) || 5));
const MAX_EMPTY_RETRY = 3;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);
/* 慢速模式下的访问节奏：页面停留 / tag请求间隔 / 动态滚动间隔 */
const T_PAGE   = SLOW ? () => jitter(4500, 7500) : () => jitter(1600, 2400);
const T_TAG    = SLOW ? () => jitter(1500, 2600) : () => jitter(300, 600);
const T_DYN    = SLOW ? () => jitter(2000, 3000) : () => jitter(1100, 1500);
const DYN_ROUNDS = SLOW ? 3 : 5;

/* ---- 强排除词（cos/舞蹈/擦边/福利画像，命中即使有目标词也维持黑名单） ---- */
const REJECT_STRONG = /cosplay|coser|cos\b|擦边|写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|女仆装|水手服|泳装|比基尼|助眠|ASMR|asmr|宅舞|舞见|翻跳|韩舞|女团舞|手势舞|KPOP|抖舞|足控|露脚|福利|门槛|口令|嗨丝|肉腿|兔女郎|体操服|椅子摇|萝莉摇/i;
/* ---- 弱排除词（可共存，命中标记复核） ---- */
const REJECT_WEAK = /漫展|正片|出片|场照|约拍|妆造|c服|集邮|签售|舞蹈|舞担|摇一摇|一遍过|JK|jk|短裙|应援|路演/i;

/* ---- 二游角色名/游戏名 tag（非白名单证据，仅用于标注"仅二游tag"维持黑名单） ---- */
const GAME_T = /原神|崩坏星穹铁道|崩坏：星穹铁道|星穹铁道|崩铁|星铁|绝区零|崩坏3|崩坏三|崩坏学园2|崩坏学园|明日方舟|明日方舟终末地|终末地|鸣潮|战双帕弥什|碧蓝航线|碧蓝玩家团|蔚蓝档案|碧蓝档案|公主连结|少女前线|尘白禁区|重返未来|无期迷途|深空之眼|交错战线|千年之旅|新月同行|归龙潮|幻塔|无限暖暖|闪耀暖暖|恋与深空|光与夜之恋|未定事件簿|阴阳师|决战平安京|第五人格|光遇|赛马娘|妮姬|胜利女神|NIKKE|棕色尘埃2|Brown Dust2|守望先锋|三角洲行动|王者荣耀世界|鹰角嘉年华|鹰角fes|P5X|女神异闻录|FGO|命运冠位指定|派蒙|可莉|胡桃|甘雨|刻晴|雷电将军|神里绫华|八重神子|纳西妲|芙宁娜|芙芙|钟离|魈|温迪|达达利亚|流浪者|散兵|优菈|宵宫|心海|七七|凝光|北斗|香菱|瑶瑶|赛诺|艾尔海森|妮露|提纳里|迪希雅|希格雯|克洛琳德|莱欧斯利|那维莱特|娜维娅|夏洛蒂|琳妮特|林尼|菲米尼|恰斯卡|基尼奇|玛拉妮|卡齐娜|茜特菈莉|梦见月|伊安珊|瓦雷莎|菈乌玛|阿蕾奇诺|玛薇卡|丝柯克|三月七|开拓者|流萤|卡芙卡|银狼|希儿|景元|镜流|丹恒|白露|彦卿|砂金|真理医生|知更鸟|飞霄|灵砂|黑塔|黄泉|乱破|停云|藿藿|符玄|青雀|花火|翡翠|云璃|椒丘|貊泽|阿格莱雅|缇宝|万敌|遐蝶|那刻夏|赛飞儿|风堇|琪亚娜|雷电芽衣|布洛妮娅|八重樱|德丽莎|符华|幽兰黛尔|爱莉希雅|阿米娅|能天使|德克萨斯|拉普兰德|斯卡蒂|凯尔希|银灰|塞雷娅|凛冬|星熊|夜莺|棘刺|水月|泥岩|缪尔赛思|陈晖洁|玛恩纳|焰尾|黍|煌|乌尔比安|逻各斯|艾雅法拉|浊心斯卡蒂|耀骑士临光|幽灵鲨|歌蕾蒂娅|炎客|傀影|伊内丝|赫德雷|维什戴尔|重岳|左乐|安比|妮可|猫又|苍角|露西|派派|格莉丝|珂蕾妲|朱鸢|艾莲|星见雅|月城柳|莱特|浅羽悠真|赛斯|贝尔法斯特|欧根亲王|俾斯麦|可畏|花园|新泽西|列克星敦|萨拉托加|赤城|加贺|大凤|武藏|岛风|能代|柴郡|天狼星|黛朵|布莱默顿|霞飞|黎塞留|埃吉尔|乌尔里希|让巴尔|兴登堡|信浓|爱宕|绫波|拉菲|独角兽|光辉|企业|拉毗|小红帽|玛丽安|阿妮斯|尼恩|露菲|神罚|桃乐丝|迪塞尔|红莲|格拉维|白雪公主|灰姑娘|爱丽丝|长发公主|漂泊者|秧秧|鉴心|忌炎|凌阳|卡卡罗|维里奈|釉瑚|椿|今汐|长离|折枝|相里要|守岸人|弗洛洛|赞妮|卡提希娅|坎特蕾拉|爱弥斯|布兰特|洛可可|王昭君|西施|孙尚香|上官婉儿|公孙离|云缨|茨木童子|酒吞童子|大天狗|姑获鸟|妖刀姬|鬼切|不知火|紧那罗|铃彦姬|阿修罗|帝释天|玛修|阿尔托莉雅|贞德|尼禄|吉尔伽美什|斯卡哈|远坂凛|迦勒底|摩根|奥伯龙|千子村正|金闪闪|saber|露西亚|卡列尼娜|赛琳娜|比安卡|七实|含英|薇拉|丽芙|薇儿丹蒂|陵光|庚辰|金乌|里芙|芬妮|安卡希雅|维尔汀|十四行诗|玛蒂尔达|斯奈德|卡卡尼亚|伊索尔德|特别周|东海帝王|无声铃鹿|目白麦昆|佩可莉姆|可可萝|凯露|日富美|亚瑠|白子|星野|未花|伊织/i;

/* ---- 判定：全字段合并，目标词 vs 排除词 ---- */
function classifyRescan(sign, titles, tags, dyns) {
  const hay = [sign || '', ...(titles || []), ...(tags || []), ...(dyns || [])].join(' ');
  if (!hay.trim()) return null;

  const rejectS = hay.match(REJECT_STRONG);
  const rejectW = hay.match(REJECT_WEAK);

  /* 目标领域强信号（WL 领域词 + GAME_NAMES 游戏名；不含二游角色名） */
  const wlHit = [];
  for (const [cat, re] of Object.entries(WL)) {
    const m = hay.match(re);
    if (m) wlHit.push({ cat, word: m[0] });
  }
  const gn = hay.match(GAME_NAMES);
  if (gn) wlHit.push({ cat: 'GAME', word: gn[0] });

  if (wlHit.length) {
    const first = wlHit[0];
    if (rejectS) {
      return { verdict: 'BL', cat: 'REJECT', src: `目标词[${first.cat}:${first.word}] 但含强排除词[${rejectS[0]}]` };
    }
    if (rejectW) {
      return { verdict: 'REVIEW', cat: first.cat, src: `目标词[${first.cat}:${first.word}] 含弱排除词[${rejectW[0]}]` };
    }
    return { verdict: 'WL', cat: first.cat, src: `命中[${first.cat}:${first.word}]` };
  }

  /* 无 WL 强词但命中二游角色名/游戏tag → 维持黑名单（用户规则），仅标注 */
  const gtag = (tags || []).find(t => GAME_T.test(t));
  const gtitle = (titles || []).find(t => GAME_T.test(t));
  if (gtag || gtitle) {
    return { verdict: 'BL', cat: 'GAME_T', src: `仅二游tag:${(gtag || gtitle).slice(0, 24)}（无WL强词，维持黑名单）` };
  }
  return null;
}

async function main() {
  let done = [], hits = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    done = ck.done || []; hits = ck.hits || [];
    console.log(`>>> 恢复进度: 已处理 ${done.length} 人, 累计命中 ${hits.length} 人`);
  } catch {}

  const bl = JSON.parse(fs.readFileSync(BL, 'utf8'));
  const todo = bl.filter(u =>
    u.reason === '无法判别' &&           /* 只复查"无法判别"，明确非目标的不动 */
    !/账号已注销/.test(u.name) &&        /* 注销号跳过 */
    !done.includes(u.mid),
  );
  console.log(`>>> 黑名单 ${bl.length} 人, 待复查(无法判别且未处理) ${todo.length} 人`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page1 = ctx.pages()[0] || await ctx.newPage();
  const workerPages = [];
  for (let i = 0; i < CONCURRENCY; i++) workerPages.push(await ctx.newPage());
  console.log(`>>> 并发 worker: ${CONCURRENCY} 个 tab`);

  try {
    await page1.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);

    let cooldownUntil = 0;
    const failed = [];

    /* 通用风控/验证码检测：极验滑块、B站安全验证、risk 弹窗、验证 iframe 等 */
    const checkRisk = (page) => page.evaluate(() => {
      const sels = [
        '#risk-modal', '.risk-container', '[class*="risk-center"]', '[class*="riskCtrl"]',
        '.geetest_panel', '.geetest_slider', '[class*="geetest"]',      /* 极验滑块 */
        '.captcha', '[class*="captcha"]', '[class*="verify"]',          /* 验证码/安全验证 */
        '[class*="安全验证"]', '[class*="verify-"]',
        'iframe[src*="geetest"]', 'iframe[src*="captcha"]', 'iframe[src*="verify"]',
      ];
      return sels.some(s => document.querySelector(s));
    });

    const pageHas = (page, re) => page.evaluate(s => {
      const r = new RegExp(s);
      const host = document.querySelector('bili-dyn-list');
      const parts = [document.body ? (document.body.innerText || '') : ''];
      if (host && host.shadowRoot) parts.push(host.shadowRoot.innerText || '');
      return r.test(parts.join(' '));
    }, re);

    const probe = async (u, page) => {
      try {
        /* 1. 视频页：签名 + 标题(30) + bvid 列表 */
        await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.bringToFront();
        await sleep(T_PAGE());
        if (await checkRisk(page)) {
          cooldownUntil = Date.now() + 10 * 60 * 1000;
          console.log('  ⚠ 检测到验证码/风控页，全体 worker 暂停 10 分钟');
          throw new Error('risk');
        }
        const info = await page.evaluate(() => {
          const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
          const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
          const titles = [], seen = new Set(), bvids = [];
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
            const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
            if (t && !seen.has(t)) { seen.add(t); titles.push(t.slice(0, 55)); }
          });
          document.querySelectorAll('a[href*="/video/BV"]').forEach(a => {
            const mm = (a.getAttribute('href') || '').match(/\/video\/(BV[0-9A-Za-z]+)/);
            if (mm && !bvids.includes(mm[1]) && bvids.length < 10) bvids.push(mm[1]);
          });
          return { sign, titles: titles.slice(0, 30), bvids };
        });
        let vidEmpty = false;
        if (!info.titles.length && !info.bvids.length) {
          vidEmpty = !(await pageHas(page, '还没有.{0,12}投稿|暂无投稿|还没有.{0,12}视频|暂无视频'));
        }

        /* 2. tag 深度探测（前5个视频完整标签） */
        const tags = [];
        for (const bv of info.bvids.slice(0, 5)) {
          const r = await page.evaluate(async (bv) => {
            const res = await fetch(`https://api.bilibili.com/x/tag/archive/tags?bvid=${bv}`, { credentials: 'include' });
            if (res.status !== 200) return { status: res.status, tags: null };
            const j = await res.json();
            return { status: 200, tags: (j?.data || []).map(t => t.tag_name).filter(Boolean) };
          }, bv);
          if (r.status === 412 || r.status === 403) {
            cooldownUntil = Date.now() + 2 * 60 * 1000;
            console.log('  ⚠ tag API 限频(412)，全体 worker 冷却 2 分钟');
            break;
          }
          if (r.tags) r.tags.forEach(t => { if (!tags.includes(t)) tags.push(t); });
          await sleep(T_TAG());
        }

        /* 3. 动态页：滚动抓文本 */
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.bringToFront();
        await sleep(T_PAGE());
        if (await checkRisk(page)) {
          cooldownUntil = Date.now() + 10 * 60 * 1000;
          console.log('  ⚠ 检测到验证码/风控页，全体 worker 暂停 10 分钟');
          throw new Error('risk');
        }
        const texts = new Set();
        for (let r = 0; r < DYN_ROUNDS; r++) {
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await sleep(T_DYN());
          const batch = await page.evaluate(() => {
            const out = [];
            const host = document.querySelector('bili-dyn-list');
            const root = host && host.shadowRoot ? host.shadowRoot : document;
            root.querySelectorAll('.bili-dyn-item').forEach(el => {
              const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
              if (t) out.push(t.slice(0, 120));
            });
            return out;
          });
          batch.forEach(t => texts.add(t));
        }
        const dyns = [...texts].slice(0, 15);
        let dynEmpty = false;
        if (!dyns.length) dynEmpty = !(await pageHas(page, '还没有.{0,12}动态|暂无动态'));

        return { u, info: { ...info, tags, dyns }, empty: vidEmpty || dynEmpty };
      } catch (e) {
        return { u, info: null, err: e.message };
      }
    };

    const writeCkpt = () => {
      fs.writeFileSync(CKPT, JSON.stringify({ done, hits }, null, 2));
      fs.writeFileSync(OUT, JSON.stringify(hits, null, 2));
      fs.writeFileSync(FAILED, JSON.stringify(failed, null, 2));
    };

    let finished = 0;
    const processOne = (r) => {
      const { u, info, err, empty } = r;
      finished++;
      if (err || !info || empty) {
        const reason = err || (empty ? '空数据' : '无内容');
        failed.push({ mid: u.mid, name: u.name, reason });
        console.log(`  ✗ 未完成 ${u.name} (mid=${u.mid}): ${reason}，不记 done`);
        return;
      }
      if (!done.includes(u.mid)) done.push(u.mid);
      const cls = classifyRescan(info.sign || u.sign || '', info.titles, info.tags, info.dyns);
      if (cls) {
        const h = {
          mid: u.mid, name: u.name,
          sign: (info.sign || u.sign || '').slice(0, 60),
          verdict: cls.verdict, cat: cls.cat, src: cls.src,
          sample: info.titles[0] || '',
          tagSample: (info.tags || [])[0] || '',
          dynSample: (info.dyns || [])[0] || '',
        };
        hits.push(h);
        console.log(`  [${cls.verdict}][${cls.cat}] ${u.name} (mid=${u.mid}) | ${cls.src}`);
      } else {
        console.log(`  - ${u.name} (mid=${u.mid}) 无目标特征`);
      }
      if (finished % 10 === 0) {
        writeCkpt();
        console.log(`  --- 进度 ${finished}/${todo.length}, 命中 ${hits.length}, 未完成 ${failed.length} ---`);
      }
    };

    let idx = 0;
    await Promise.all(workerPages.map(async (page, w) => {
      while (idx < todo.length) {
        if (Date.now() < cooldownUntil) {
          const wait = cooldownUntil - Date.now();
          console.log(`  [w${w}] 验证码冷却 ${Math.round(wait / 1000)}s...`);
          await sleep(wait);
          continue;
        }
        const i = idx++;
        if (i >= todo.length) break;
        let r = await probe(todo[i], page);
        let retries = 0;
        while (r && r.empty && retries < MAX_EMPTY_RETRY) {
          retries++;
          console.log(`  [w${w}] ${todo[i].name} (mid=${todo[i].mid}) 数据为空, 换新 tab 重试 ${retries}/${MAX_EMPTY_RETRY}`);
          try { await page.close(); } catch {}
          page = await ctx.newPage();
          await sleep(jitter(800, 1500));
          r = await probe(todo[i], page);
        }
        processOne(r);
      }
    }));

    writeCkpt();
    console.log('\n' + '='.repeat(60));
    console.log(`黑名单复查完成: 处理 ${done.length} 人, 命中 ${hits.length} 人, 未完成 ${failed.length} 人`);
    const wlHit = hits.filter(h => h.verdict === 'WL');
    const revHit = hits.filter(h => h.verdict === 'REVIEW');
    const blHit = hits.filter(h => h.verdict === 'BL');
    console.log(`\n>>> 建议救回白名单 ${wlHit.length} 人:`);
    wlHit.forEach((h, i) => console.log(`  ${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src} | 例: ${h.sample || h.tagSample || h.dynSample}`));
    console.log(`\n>>> 需人工复核 ${revHit.length} 人:`);
    revHit.forEach((h, i) => console.log(`  ${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src} | 例: ${h.sample || h.tagSample || h.dynSample}`));
    console.log(`\n>>> 维持黑名单(目标词+排除词 / 仅二游tag) ${blHit.length} 人:`);
    blHit.forEach((h, i) => console.log(`  ${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src}`));
    if (failed.length) {
      console.log('\n未完成(下轮重试):');
      failed.forEach(f => console.log(`  - ${f.name} (mid=${f.mid}) | ${f.reason}`));
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
