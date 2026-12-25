/* ============================================================================
 * 白名单分类器 v2（最终，纯本地）
 *
 * 目标：二分法 ——
 *   白名单 = 电子游戏 / 动漫 / 音乐 / 绘画 / 科技 / 学术（明确可判定）
 *   黑名单 = 其余所有（明确非目标领域 + 无法判别）
 *
 * 信号优先级：
 *   1) official_verify.desc 官方认证（权威）
 *   2) 历史保留 KEEP / 知名up手动映射 FAMOUS
 *   3) sign 签名自述
 *   4) uname 用户名（严格核心词，避免误判）
 * 产出：
 *   wl_final.json  白名单（含 cat + 依据）
 *   bl_final.json  黑名单（含 reason：明确非目标领域 / 无法判别）
 * ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { WL, GAME_NAMES, UN, BL } from './wl_words.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const FRESH = path.join(ROOT, 'fresh_following.json');

/* 已取关（历史 18 + 本轮 9） */
const REMOVED = new Set([
  85122453, 291649149, 1198501323, 544214153,
  3546591254285060, 191581, 121286338, 44364492,
  895617, 285099304, 4974304, 3461578053651308,
  2641500, 2052138329, 3546595767355530, 3546810901597029, 1383020261, 1395053138,
  3284752, 94660979, 382029901, 3690976717572600, 33514201,
  3546923501881636, 34260416, 15874940, 632887,
]);
/* 历史确认保留 */
const KEEP_MIDS = new Set([9717562, 252061392, 7411635]);
/* 知名up手动映射（仅对当前快照中存在且签名/认证判不出的） */
const FAMOUS_MAP = {
  546195: 'GAME',     // 老番茄 = 游戏区百大
  893053: 'GAME',     // 夏一可 = 魔兽/守望游戏主播
  63231: 'ANIME',     // 泛式 = 动画区头部up
  3379951: 'MUSIC',   // ilem = Vocaloid音乐人
  676498418: 'GAME',  // Paradox-P社 = Paradox Interactive官方
  12564758: 'TECH',   // TechQuickie = Linus科技频道
  297786973: 'ACADEMIC', // Chubbyemu = 医学科普
  11748267: 'ACADEMIC', // Teichmuller = 数学家
  1397229: 'DRAW',    // ocarina = 漫画《小绿和小蓝》作者
  1012092011: 'GAME', // 大主教的龙骑士 = 明日方舟终末地
  3901708: 'GAME',    // 恶海潮 = 明日方舟
  288987403: 'ANIME', // 莱星倒霉蛋 = 追番(黑色四叶草/当哒当)
  505407027: 'GAME',   // 丹丹德里恩 = 巫师3角色
  407183085: 'ANIME', // 沙理戰-動漫遊戲頻道- = 用户名直白动漫游戏
  15810: 'GAME',      // Mr.Quin = 知名游戏主播
  423895: 'GAME',     // 怕上火暴王老菊 = 知名游戏区up
  281341996: 'ANIME', // 下播型泛式录播组 = 泛式粉丝录播组
  260485060: 'ANIME', // 枝江若叶睦 = MyGO角色粉
  1847583: 'ANIME',   // 三玖は天下第一 = 五等分の花嫁角色粉
  1468903: 'ANIME',   // 爱的战士水银灯 = 蔷薇少女角色粉
};

function classifyByVerify(desc) {
  if (!desc) return null;
  const d = desc;
  if (/游戏UP主|游戏主播|游戏鉴赏家|游戏区|游戏赛事|电竞|星际|永劫无间|王者荣耀|英雄联盟|CSGO/i.test(d)) return { wl: 'GAME' };
  if (/动漫UP主|动画|漫画家|动漫/i.test(d)) return { wl: 'ANIME' };
  if (/音乐人|音乐|作曲|歌手|演唱|乐团|乐队/i.test(d)) return { wl: 'MUSIC' };
  if (/绘画UP主|画师|漫画家|设计师|艺术/i.test(d)) return { wl: 'DRAW' };
  if (/科技UP主|科技/i.test(d)) return { wl: 'TECH' };
  if (/科普UP主|知识领域|讲师|教授|博士|学者|研究员|课堂|学术|Science|Nature|3Blue1Brown/i.test(d)) return { wl: 'ACADEMIC' };
  // 非目标领域官方认证 → 明确黑名单
  if (/美食UP主|萌宠UP主|时尚|美妆|搞笑UP主|影视UP主|体育|运动|健身|汽车|音乐之外/i.test(d)) return { bl: '认证非目标' };
  return null;
}

function hitWL(text) {
  for (const [cat, re] of Object.entries(WL)) {
    if (re.test(text)) return cat;
  }
  // GAME 补充游戏名词表（签名层）
  if (GAME_NAMES.test(text)) return 'GAME';
  return null;
}
function hitBL(text) {
  for (const [cat, re] of Object.entries(BL)) {
    if (re.test(text)) return cat;
  }
  return null;
}
function hitUN(name) {
  if (/games?|gaming|game/i.test(name)) return 'GAME';
  for (const [cat, re] of Object.entries(UN)) {
    if (re.test(name)) return cat;
  }
  return null;
}

const main = () => {
  const list = JSON.parse(fs.readFileSync(FRESH, 'utf8'));
  const wl = [], bl = [];
  const wlStat = {}, blStat = {};

  list.forEach(u => {
    if (REMOVED.has(u.mid)) return;
    const verifyDesc = ((u.official_verify && u.official_verify.desc) || '').trim();
    const sign = (u.sign || '').trim();
    const name = (u.uname || '').trim();

    // 1) 官方认证
    const v = classifyByVerify(verifyDesc);
    if (v && v.wl) {
      wl.push({ mid: u.mid, name, cat: v.wl, src: '认证:' + verifyDesc.slice(0, 30) });
      wlStat[v.wl] = (wlStat[v.wl] || 0) + 1; return;
    }
    if (v && v.bl) {
      bl.push({ mid: u.mid, name, reason: v.bl + ':' + verifyDesc.slice(0, 30) });
      blStat[v.bl] = (blStat[v.bl] || 0) + 1; return;
    }
    // 2) 历史保留
    if (KEEP_MIDS.has(u.mid)) {
      wl.push({ mid: u.mid, name, cat: 'KEEP', src: '历史保留' });
      wlStat.KEEP = (wlStat.KEEP || 0) + 1; return;
    }
    // 3) 知名up手动映射
    if (FAMOUS_MAP[u.mid]) {
      wl.push({ mid: u.mid, name, cat: FAMOUS_MAP[u.mid], src: '知名up手动' });
      wlStat[FAMOUS_MAP[u.mid]] = (wlStat[FAMOUS_MAP[u.mid]] || 0) + 1; return;
    }
    // 4) 签名
    if (sign) {
      const c = hitWL(sign);
      if (c) {
        wl.push({ mid: u.mid, name, cat: c, src: '签名:' + sign.slice(0, 30) });
        wlStat[c] = (wlStat[c] || 0) + 1; return;
      }
      const b = hitBL(sign);
      if (b) {
        bl.push({ mid: u.mid, name, reason: '签名非目标[' + b + ']', sign: sign.slice(0, 40) });
        blStat[b] = (blStat[b] || 0) + 1; return;
      }
    }
    // 5) 用户名（严格核心词）
    const un = hitUN(name);
    if (un) {
      wl.push({ mid: u.mid, name, cat: un, src: '用户名:' + name.slice(0, 20) });
      wlStat[un] = (wlStat[un] || 0) + 1; return;
    }
    // 6) 无法判别 → 黑名单
    bl.push({ mid: u.mid, name, reason: '无法判别', sign: sign.slice(0, 40) });
    blStat['无法判别'] = (blStat['无法判别'] || 0) + 1;
  });

  fs.writeFileSync(path.join(ROOT, 'wl_final.json'), JSON.stringify(wl, null, 2));
  fs.writeFileSync(path.join(ROOT, 'bl_final.json'), JSON.stringify(bl, null, 2));

  console.log('=== 白名单分类 v2 ===');
  console.log('白名单', wl.length, '人');
  Object.entries(wlStat).forEach(([k, v]) => console.log(`  [WL] ${k}: ${v}`));
  console.log('黑名单', bl.length, '人');
  Object.entries(blStat).forEach(([k, v]) => console.log(`  [BL] ${k}: ${v}`));
  console.log('合计(白+黑):', wl.length + bl.length);
};

main();
