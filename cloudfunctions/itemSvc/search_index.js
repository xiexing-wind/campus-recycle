// cloudfunctions/itemSvc/search_index.js
// [M6-1] 关键词搜索的「哈希表倒排索引」（数据结构课程 T03 落地）
//
// 结构：Map<string, number[]> —— 词（token） → 物品下标数组（倒排链，下标升序）
// 切词：中文按相邻两字切 2-gram（同时把单字也入表，保证单字关键词可查）；英文/数字按连续串整体成词。
//
// 复杂度：
//   建索引：O(N·L)   N = 物品数（≤ INDEX_LIMIT = 500），L = 平均标题长度（每标题切出约 L-1 个 2-gram）
//   单次查询：O(q·k + m)  q = 查询词数（关键词的 2-gram 数），k = 倒排链平均长度，m = 交集结果数
//     · 先取最短的倒排链作为起点，再用其余词的 Set 逐个过滤，交集代价约 O(k_min + m·q)
// 诚实说明：索引每次请求现场构建（云函数无长驻内存），在架候选 ≤ 500 条时构建开销可接受；
//           更大规模应缓存索引（如定时任务写集合）或上数据库全文索引。候选超过阈值时回退数据库正则。

const INDEX_LIMIT = 500;          // 参与建索引的物品上限
const FALLBACK_THRESHOLD = 1000;  // 候选总数超过此值 → 回退数据库正则
const CJK_RE = /[\u4e00-\u9fa5]/;
const ALNUM_RE = /[a-z0-9]/;

/**
 * 把文本切成 token 列表（小写化）。
 * 中文：相邻两字 2-gram + 每个单字（单字仅用于单字查询命中）；
 * 英文/数字：连续串整体作为一个 token。
 */
function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s.charAt(i);
    if (ALNUM_RE.test(ch)) {
      let j = i;
      while (j < s.length && ALNUM_RE.test(s.charAt(j))) {
        j += 1;
      }
      tokens.push(s.slice(i, j));
      i = j;
    } else if (CJK_RE.test(ch)) {
      let j = i;
      while (j < s.length && CJK_RE.test(s.charAt(j))) {
        j += 1;
      }
      const seg = s.slice(i, j);
      for (let k = 0; k < seg.length; k += 1) {
        if (seg.length === 1) {
          tokens.push(seg.charAt(k));
        } else {
          if (k + 1 < seg.length) {
            tokens.push(seg.slice(k, k + 2));
          }
          tokens.push(seg.charAt(k)); // 单字也入表，供单字关键词查询
        }
      }
      i = j;
    } else {
      i += 1; // 空白/标点跳过
    }
  }
  return tokens;
}

/**
 * 构建倒排索引。
 * @param {Array<{_id:string,title:string}>} items 参与建索引的物品（调用方已按在架/未删除过滤）
 * @returns {{postings: Map<string, number[]>, ids: string[], titles: string[]}}
 */
function buildIndex(items) {
  const list = Array.isArray(items) ? items.slice(0, INDEX_LIMIT) : [];
  const postings = new Map();
  const ids = [];
  const titles = [];

  for (let idx = 0; idx < list.length; idx += 1) {
    const item = list[idx] || {};
    ids.push(String(item._id || ''));
    titles.push(String(item.title || ''));
    const tokens = tokenize(item.title);
    const seen = new Set();
    for (let t = 0; t < tokens.length; t += 1) {
      const tok = tokens[t];
      if (seen.has(tok)) {
        continue; // 同一物品的同一 token 只记一次
      }
      seen.add(tok);
      if (!postings.has(tok)) {
        postings.set(tok, []);
      }
      postings.get(tok).push(idx);
    }
  }

  return { postings: postings, ids: ids, titles: titles };
}

/**
 * 查询：把关键词切 token，取所有 token 倒排链的交集，返回命中的 itemId 数组（按索引下标升序）。
 * 无 token 或任一 token 不在表中 → 空数组。
 */
function query(index, keyword) {
  if (!index || !index.postings) {
    return [];
  }
  const tokens = tokenize(keyword);
  if (tokens.length === 0) {
    return [];
  }

  // 去重
  const uniq = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (uniq.indexOf(tokens[i]) < 0) {
      uniq.push(tokens[i]);
    }
  }

  let lists = [];
  for (let i = 0; i < uniq.length; i += 1) {
    const chain = index.postings.get(uniq[i]);
    if (!chain || chain.length === 0) {
      return []; // 任一词不在倒排表 → 无交集
    }
    lists.push(chain);
  }

  // 取最短倒排链作为起点（手工选出最短链，不使用 Array.sort），再逐个用 Set 过滤
  let shortest = 0;
  for (let i = 1; i < lists.length; i += 1) {
    if (lists[i].length < lists[shortest].length) {
      shortest = i;
    }
  }
  const base = lists[shortest];
  const extraSets = [];
  for (let i = 0; i < lists.length; i += 1) {
    if (i !== shortest) {
      extraSets.push(new Set(lists[i]));
    }
  }
  const hit = [];
  for (let b = 0; b < base.length; b += 1) {
    const idx = base[b];
    let ok = true;
    for (let s = 0; s < extraSets.length; s += 1) {
      if (!extraSets[s].has(idx)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      hit.push(idx);
    }
  }

  const out = [];
  for (let h = 0; h < hit.length; h += 1) {
    const id = index.ids[hit[h]];
    if (id) {
      out.push(id);
    }
  }
  return out;
}

module.exports = {
  INDEX_LIMIT: INDEX_LIMIT,
  FALLBACK_THRESHOLD: FALLBACK_THRESHOLD,
  tokenize: tokenize,
  buildIndex: buildIndex,
  query: query
};
