/* ============================================================================
 * 并发版深度重扫（四层判定）：
 *   签名 → 投稿标题(30条) → 视频tag(深度探测,每个视频的完整标签列表) → 动态文本(滚动抓取)
 *
 * 并发：worker 池，默认 5 个 tab 同时探测不同账号（可用参数调整 2-24）
 *   用法: node dyn_tag_scan.mjs [并发数]    例: node dyn_tag_scan.mjs 8
 * 风控防护：检测到验证码/风险页 → 全体 worker 冷却 5 分钟；tag API 412 → 冷却 2 分钟
 * 只收集命中，不取关（先展示名单等用户确认，符合既定流程）
 * 断点续跑：每 10 人 checkpoint
 * 空数据防护：抓取为空且页面无"暂无投稿/暂无动态"等空态文案 → 判定为页面未渲染，
 *   关旧 tab 换新 tab 重试（最多 3 次）；失败/空数据不记 done，写入 dyn_tag_failed.json 下轮重试
 *
 * tag 来源说明：空间页本身不展示视频 tag，改为对每个投稿视频的 bvid
 * 调公开接口 x/tag/archive/tags 取完整标签列表（每人最多 5 个视频）
 * 二游扩展：tag 层新增 GAME_T 强词 = 游戏名 + 游戏内角色名（cat=GAME，供人工复核）
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CKPT = path.join(ROOT, 'dyn_tag_ckpt.json');
const OUT = path.join(ROOT, 'dyn_tag_hits.json');
const FAILED = path.join(ROOT, 'dyn_tag_failed.json');
const FRESH = path.join(ROOT, 'fresh_following.json');
const OLD = path.join(ROOT, 'current_following.json');
const CONCURRENCY = Math.max(2, Math.min(24, parseInt(process.argv[2] || '5', 10) || 5));
const MAX_EMPTY_RETRY = 3;   /* 空数据换新 tab 重试上限 */

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* 已取关名单 */
const REMOVED = new Set([
  85122453, 291649149, 1198501323, 544214153,          // miss4
  3546591254285060, 191581, 121286338, 44364492,       // 批量1
  895617, 285099304, 4974304, 3461578053651308,        // 批量2
  2641500,                                              // 思涼poi
  2052138329, 3546595767355530, 3546810901597029, 1383020261, // 雯酱SAMA-/小狗耶鲁特/小椰抱枕ouo/吉香狗
  1395053138,                                              // 呆呆萱大王（tag Cosplay，用户确认取关）
]);
/* 保留名单（含用户确认保留的 头发Hair 7411635） */
const KEEP_MIDS = new Set([9717562, 252061392, 7411635]);
const FAMOUS_MIDS = new Set([
  546195, 703007996, 9614619, 27975004, 258150797, 1001901057, 2206456, 352610954, 72270557, 1467806687,
]);

/* ---- 签名层正则 ---- */
const R_COS_S    = /cosplay|coser|cos|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出片|场照|出[^\s]{0,3}角色|烤斯普雷/i;
const R_DANCE_S  = /舞见|宅舞|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈|舞担|舞区|摇一摇|一遍过/i;
const R_BEAUTY_S = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|坐胯|短裙|女团|嗨丝|肉腿|泳装照|女仆装|高p|纯欲系|清纯|门槛|口令|露脚|足控|助眠|ASMR|asmr/i;

/* ---- 标题/tag/动态层正则 ---- */
const STRONG_T = /cosplay|coser|集邮|c服|漫展|签售|cos正片|角色扮演|to签|寄拍|摄影会|约拍|场照|烤斯普雷|写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|女仆|水手服|泳装|比基尼|擦边|门槛|口令|露脚|足控|助眠|ASMR|asmr|宅舞|舞见|翻跳|编舞|韩舞|女团舞|手势舞|KPOP|抖舞|舞蹈|路演|兔女郎|体操服|椅子摇|萝莉摇|chinajoy|CJ展|cj展|cj拍|cj现场|cj看到|cos\b/i;
const WEAK_T = /摇一摇|一遍过|出片|正片|直拍|摆尾|短裙|嗨丝|肉腿|女仆装|JK|jk/i;

/* ---- 二游扩展：游戏名 + 游戏内角色名（tag 层强词，cat=GAME 供人工复核） ----
 * 覆盖漏网画像：二游 coser/舞蹈/福利号的视频 tag 常只挂游戏名与角色名
 * （如 碧蓝航线/胜利女神/绝区零/棕色尘埃2/NIKKE/兴登堡/拉毗/爱弥斯 等） */
const GAME_T = /原神|崩坏星穹铁道|崩坏：星穹铁道|星穹铁道|崩铁|星铁|绝区零|崩坏3|崩坏三|崩坏学园2|崩坏学园|明日方舟|明日方舟终末地|终末地|鸣潮|战双帕弥什|碧蓝航线|碧蓝玩家团|蔚蓝档案|碧蓝档案|公主连结|少女前线|尘白禁区|重返未来|无期迷途|深空之眼|交错战线|千年之旅|新月同行|归龙潮|幻塔|无限暖暖|闪耀暖暖|恋与深空|光与夜之恋|未定事件簿|阴阳师|决战平安京|第五人格|光遇|赛马娘|妮姬|胜利女神|NIKKE|棕色尘埃2|Brown Dust2|棕色尘埃|守望先锋|三角洲行动|王者荣耀世界|鹰角嘉年华|鹰角fes|P5X|女神异闻录|FGO|命运冠位指定|派蒙|可莉|胡桃|甘雨|刻晴|雷电将军|神里绫华|八重神子|纳西妲|芙宁娜|芙芙|钟离|魈|温迪|达达利亚|流浪者|散兵|优菈|宵宫|心海|七七|凝光|北斗|香菱|瑶瑶|赛诺|艾尔海森|妮露|提纳里|迪希雅|希格雯|克洛琳德|莱欧斯利|那维莱特|娜维娅|夏洛蒂|琳妮特|林尼|菲米尼|恰斯卡|基尼奇|玛拉妮|卡齐娜|茜特菈莉|梦见月|伊安珊|瓦雷莎|菈乌玛|阿蕾奇诺|玛薇卡|丝柯克|三月七|开拓者|流萤|卡芙卡|银狼|希儿|景元|镜流|丹恒|白露|彦卿|砂金|真理医生|知更鸟|飞霄|灵砂|黑塔|黄泉|乱破|停云|藿藿|符玄|青雀|花火|翡翠|云璃|椒丘|貊泽|阿格莱雅|缇宝|万敌|遐蝶|那刻夏|赛飞儿|风堇|琪亚娜|雷电芽衣|布洛妮娅|八重樱|德丽莎|符华|幽兰黛尔|爱莉希雅|阿米娅|能天使|德克萨斯|拉普兰德|斯卡蒂|凯尔希|银灰|塞雷娅|凛冬|星熊|夜莺|棘刺|水月|泥岩|缪尔赛思|陈晖洁|玛恩纳|焰尾|黍|煌|乌尔比安|逻各斯|艾雅法拉|浊心斯卡蒂|耀骑士临光|幽灵鲨|歌蕾蒂娅|炎客|傀影|伊内丝|赫德雷|维什戴尔|重岳|左乐|安比|妮可|猫又|苍角|露西|派派|格莉丝|珂蕾妲|朱鸢|艾莲|星见雅|月城柳|莱特|浅羽悠真|赛斯|贝尔法斯特|欧根亲王|俾斯麦|可畏|花园|新泽西|列克星敦|萨拉托加|赤城|加贺|大凤|武藏|岛风|能代|柴郡|天狼星|黛朵|布莱默顿|霞飞|黎塞留|埃吉尔|乌尔里希|让巴尔|兴登堡|信浓|爱宕|绫波|拉菲|独角兽|光辉|企业|拉毗|小红帽|玛丽安|阿妮斯|尼恩|露菲|神罚|桃乐丝|迪塞尔|红莲|格拉维|白雪公主|灰姑娘|爱丽丝|长发公主|漂泊者|秧秧|鉴心|忌炎|凌阳|卡卡罗|维里奈|釉瑚|椿|今汐|长离|折枝|相里要|守岸人|弗洛洛|赞妮|卡提希娅|坎特蕾拉|爱弥斯|布兰特|洛可可|王昭君|西施|孙尚香|上官婉儿|公孙离|云缨|茨木童子|酒吞童子|大天狗|姑获鸟|妖刀姬|鬼切|不知火|紧那罗|铃彦姬|阿修罗|帝释天|玛修|阿尔托莉雅|贞德|尼禄|吉尔伽美什|斯卡哈|远坂凛|迦勒底|摩根|奥伯龙|千子村正|金闪闪|saber|露西亚|卡列尼娜|赛琳娜|比安卡|七实|含英|薇拉|丽芙|薇儿丹蒂|陵光|庚辰|金乌|里芙|芬妮|安卡希雅|维尔汀|十四行诗|玛蒂尔达|斯奈德|卡卡尼亚|伊索尔德|特别周|东海帝王|无声铃鹿|目白麦昆|佩可莉姆|可可萝|凯露|日富美|亚瑠|白子|星野|未花|伊织/i;

function classify(sign, titles, tags, dyns) {
  if (sign) {
    if (R_COS_S.test(sign)) return { cat: 'COS', src: '签名:' + sign.slice(0, 30) };
    if (R_DANCE_S.test(sign)) return { cat: 'DANCE', src: '签名:' + sign.slice(0, 30) };
    if (R_BEAUTY_S.test(sign)) return { cat: 'BEAUTY', src: '签名:' + sign.slice(0, 30) };
  }
  const hay = titles.join(' ');
  const m = hay.match(STRONG_T);
  if (m) return { cat: 'TITLE', src: '标题强词:' + m[0] };
  const tWeak = titles.filter(t => WEAK_T.test(t));
  if (tWeak.length >= 2) return { cat: 'TITLE', src: `标题弱词x${tWeak.length}:` + tWeak[0].slice(0, 25) };
  /* ---- 视频 tag 层（深度探测） ---- */
  if (tags && tags.length) {
    const tg = tags.find(t => STRONG_T.test(t));
    if (tg) return { cat: 'TAG', src: '视频tag:' + tg };
    const tgG = tags.find(t => GAME_T.test(t));
    if (tgG) return { cat: 'GAME', src: '视频tag游戏名:' + tgG };
    const tgW = tags.filter(t => WEAK_T.test(t));
    if (tgW.length >= 2) return { cat: 'TAG', src: `tag弱词x${tgW.length}:` + tgW[0] };
  }
  /* ---- 动态层 ---- */
  if (dyns && dyns.length) {
    const dHit = dyns.find(d => STRONG_T.test(d));
    if (dHit) return { cat: 'DYN', src: '动态强词:' + (dHit.match(STRONG_T) || [''])[0] + ' | ' + dHit.slice(0, 40) };
    const dWeak = dyns.filter(d => WEAK_T.test(d));
    if (dWeak.length >= 2) return { cat: 'DYN', src: `动态弱词x${dWeak.length}:` + dWeak[0].slice(0, 30) };
  }
  return null;
}

async function fetchFreshList(page) {
  const all = [];
  for (let pn = 1; pn <= 40; pn++) {
    try {
      const res = await page.evaluate(async ({ vmid, pn }) => {
        const r = await fetch(
          `https://api.bilibili.com/x/relation/followings?vmid=${vmid}&pn=${pn}&ps=24&order=desc&jsonp=jsonp`,
          { credentials: 'include' },
        );
        return { status: r.status, body: await r.text() };
      }, { vmid: VMID, pn });
      if (res.status !== 200) { console.warn(`  快照 pn=${pn} HTTP ${res.status}`); break; }
      const j = JSON.parse(res.body);
      const list = j?.data?.list || [];
      if (!list.length) break;
      all.push(...list);
      if (list.length < 24) break;
      await sleep(jitter(700, 1200));
    } catch (e) { console.warn(`  快照 pn=${pn} 失败: ${e.message}`); break; }
  }
  return all;
}

async function main() {
  let done = [], hits = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    done = ck.done || [];
    hits = ck.hits || [];
    console.log(`>>> 恢复进度: 已处理 ${done.length} 人, 累计命中 ${hits.length} 人`);
  } catch {}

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

    let list = await fetchFreshList(page1);
    if (list.length < 100) {
      console.warn(`>>> 最新快照仅 ${list.length} 人，回退旧快照 current_following.json`);
      const old = JSON.parse(fs.readFileSync(OLD, 'utf8'));
      list = Array.isArray(old) ? old : (old.data || old.list || []);
    } else {
      fs.writeFileSync(FRESH, JSON.stringify(list, null, 2));
    }

    const todo = list.filter(u =>
      !REMOVED.has(u.mid) && !KEEP_MIDS.has(u.mid) && !FAMOUS_MIDS.has(u.mid) &&
      (u.official_verify?.type || -1) === -1 && !done.includes(u.mid),
    );
    console.log(`>>> 快照 ${list.length} 人, 需扫描 ${todo.length} 人 (已处理 ${done.length} 跳过)`);

    /* ---- 风控冷却共享状态 ---- */
    let cooldownUntil = 0;
    /* ---- 抓取失败/空数据名单（不记 done，下轮自动重试） ---- */
    const failed = [];

    const checkRisk = (page) => page.evaluate(() =>
      !!document.querySelector('#risk-modal, .risk-container, [class*="risk-center"], [class*="riskCtrl"]'),
    );

    /* 页面空态检测：正文或 bili-dyn-list shadowRoot 中是否有"真没投稿/动态"类文案 */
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
        await sleep(jitter(1600, 2400));
        if (await checkRisk(page)) {
          cooldownUntil = Date.now() + 5 * 60 * 1000;
          console.log('  ⚠ 检测到风控/验证码页，全体 worker 冷却 5 分钟');
          throw new Error('risk');
        }
        const info = await page.evaluate(() => {
          const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
          const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
          const titles = [];
          const seen = new Set();
          const bvids = [];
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
        /* 空数据检测：标题/bvid 全空且页面无"暂无投稿"空态文案 → 判定未渲染 */
        let vidEmpty = false;
        if (!info.titles.length && !info.bvids.length) {
          vidEmpty = !(await pageHas(page, '还没有.{0,12}投稿|暂无投稿|还没有.{0,12}视频|暂无视频'));
        }

        /* 2. tag 深度探测：对每人最多 5 个视频取完整标签列表 */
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
          await sleep(jitter(300, 600));
        }

        /* 3. 动态页：滚动抓文本 */
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.bringToFront();
        await sleep(2200);
        if (await checkRisk(page)) {
          cooldownUntil = Date.now() + 5 * 60 * 1000;
          console.log('  ⚠ 检测到风控/验证码页，全体 worker 冷却 5 分钟');
          throw new Error('risk');
        }
        const texts = new Set();
        for (let r = 0; r < 5; r++) {
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await sleep(jitter(1100, 1500));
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
        /* 空数据检测：动态全空且页面无"暂无动态"空态文案 → 判定未渲染 */
        let dynEmpty = false;
        if (!dyns.length) {
          dynEmpty = !(await pageHas(page, '还没有.{0,12}动态|暂无动态'));
        }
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
        /* 失败或空数据：不记 done，下轮自动重试 */
        const reason = err || (empty ? '空数据(换tab重试仍空)' : '无内容');
        failed.push({ mid: u.mid, name: u.uname, reason });
        console.log(`  ✗ 未完成 ${u.uname} (mid=${u.mid}): ${reason}，不记 done`);
      } else {
        if (!done.includes(u.mid)) done.push(u.mid);
        const cls = classify(info.sign || u.sign || '', info.titles, info.tags, info.dyns);
        if (cls) {
          const h = {
            mid: u.mid, name: u.uname,
            sign: (info.sign || u.sign || '').slice(0, 60),
            cat: cls.cat, src: cls.src,
            sample: info.titles[0] || '',
            tagSample: (info.tags || []).find(t => STRONG_T.test(t)) || (info.tags || []).find(t => GAME_T.test(t)) || (info.tags || [])[0] || '',
            dynSample: (info.dyns || []).find(d => STRONG_T.test(d)) || (info.dyns || [])[0] || '',
          };
          hits.push(h);
          console.log(`  [命中][${cls.cat}] ${u.uname} (mid=${u.mid}) | ${cls.src}`);
        } else {
          console.log(`  - ${u.uname} (mid=${u.mid}) 无特征`);
        }
      }
      if (finished % 10 === 0) {
        writeCkpt();
        console.log(`  --- 进度 ${finished}/${todo.length}, 命中 ${hits.length}, 未完成 ${failed.length}, 冷却中: ${Date.now() < cooldownUntil ? '是' : '否'} ---`);
      }
    };

    /* ---- worker 池（空数据自动关旧 tab、换新 tab 重试） ---- */
    let idx = 0;
    await Promise.all(workerPages.map(async (page, w) => {
      while (idx < todo.length) {
        if (Date.now() < cooldownUntil) {
          const wait = Math.min(cooldownUntil - Date.now(), 5 * 60 * 1000);
          console.log(`  [w${w}] 风控冷却 ${Math.round(wait / 1000)}s...`);
          await sleep(wait);
          continue;
        }
        const i = idx++;
        if (i >= todo.length) break;
        let r = await probe(todo[i], page);
        let retries = 0;
        while (r && r.empty && retries < MAX_EMPTY_RETRY) {
          retries++;
          console.log(`  [w${w}] ${todo[i].uname} (mid=${todo[i].mid}) 数据为空(疑似页面未渲染), 换新 tab 重试 ${retries}/${MAX_EMPTY_RETRY}`);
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
    console.log(`并发深度重扫完成: 扫描 ${done.length} 人, 命中 ${hits.length} 人, 未完成 ${failed.length} 人(见 dyn_tag_failed.json)`);
    hits.forEach((h, i) => console.log(`${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src} | 例: ${h.sample || h.tagSample || h.dynSample}`));
    if (failed.length) {
      console.log('\n未完成名单(不记 done, 下轮自动重试):');
      failed.forEach(f => console.log(`  - ${f.name} (mid=${f.mid}) | ${f.reason}`));
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });
