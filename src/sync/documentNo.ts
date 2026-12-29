/**
 * 跨机单号去重
 *
 * 背景：局域网同步是「离线优先」的，多台机器可能同时离线开单。两台机器
 * 各自从本地流水取号，会开出**同一张单号**（如两台都是 XS2612280001）。
 * 冻结规格要求单号格式固定为「前缀 + YYMMDD + 4 位流水」，不能改成
 * 机器码后缀，因此只能在数据合并阶段消解。
 *
 * 消解规则（确定性，保证各端收敛到同一结果）：
 * 1. 同一账套内，单号必须唯一。发现重复时，按**单据 id 字典序**决定
 *    保留哪一张：id 较小者保留原单号（各端独立计算结果一致）。
 * 2. 需要改号的单据，领取同前缀同日期下的下一个可用流水号。
 * 3. 改号后同步修正其关联的库存流水（stockFlows.docNo）与往来帐款
 *    （ledgerEntries.docNo），保证打印与查询口径一致。
 * 4. 改号本身作为一条 documents 变更登记并推送，让其他机器学到新单号。
 */

import { db, nowIso } from '../db/database';
import { DOCUMENT_PREFIX, formatDocumentNo } from '../db/numbering';
import type { DocumentType, StockDocument } from '../db/types';
import { recordUpdate } from './capture';

/** 从单号解析出前缀与流水号；解析失败返回 null */
export function parseDocumentNo(no: string): { prefix: string; sequence: number } | null {
  const m = /^([A-Z]{2})(\d{6})(\d{4})$/.exec(no.trim());
  if (!m) return null;
  return { prefix: m[1], sequence: Number(m[3]) };
}

/** 单据类型 → 前缀（反向映射） */
function typeOfPrefix(prefix: string): DocumentType | null {
  for (const [type, p] of Object.entries(DOCUMENT_PREFIX)) {
    if (p === prefix) return type as DocumentType;
  }
  return null;
}

/**
 * 检测并修复同一账套内的重复单号。
 *
 * @returns 被改号的单据数
 */
export async function dedupeDocumentNos(accountId: string): Promise<number> {
  const docs = await db.documents.where('accountId').equals(accountId).toArray();
  if (docs.length === 0) return 0;

  // 按单号分组
  const byNo = new Map<string, StockDocument[]>();
  for (const doc of docs) {
    const list = byNo.get(doc.no) ?? [];
    list.push(doc);
    byNo.set(doc.no, list);
  }

  const duplicates = [...byNo.entries()].filter(([, list]) => list.length > 1);
  if (duplicates.length === 0) return 0;

  // 各类型当日已占用的流水号，用于挑选下一个可用号
  const used = new Map<string, Set<number>>();
  for (const doc of docs) {
    const parsed = parseDocumentNo(doc.no);
    if (!parsed) continue;
    const key = `${parsed.prefix}|${doc.date}`;
    const set = used.get(key) ?? new Set<number>();
    set.add(parsed.sequence);
    used.set(key, set);
  }

  let renamed = 0;
  for (const [no, list] of duplicates) {
    // id 字典序最小者保留原单号 —— 各端独立计算结果一致
    const sorted = [...list].sort((a, b) => a.id.localeCompare(b.id));
    const keep = sorted[0];
    const conflicts = sorted.slice(1);

    const parsed = parseDocumentNo(no);
    const type = parsed ? typeOfPrefix(parsed.prefix) : null;
    if (!parsed || !type) continue;

    for (const doc of conflicts) {
      const key = `${parsed.prefix}|${doc.date}`;
      const set = used.get(key) ?? new Set<number>();
      let seq = parsed.sequence;
      while (set.has(seq)) seq += 1;
      if (seq > 9999) continue; // 流水号耗尽，跳过（极罕见）
      set.add(seq);
      used.set(key, set);

      const newNo = formatDocumentNo(type, doc.date, seq);
      await db.transaction('rw', [db.documents, db.stockFlows, db.ledgerEntries, db.syncChanges, db.syncMeta], async () => {
        await db.documents.update(doc.id, { no: newNo, updatedAt: nowIso() });
        // 关联的库存流水与帐款单号一并修正
        await db.stockFlows.where('docId').equals(doc.id).modify({ docNo: newNo });
        await db.ledgerEntries.where('docId').equals(doc.id).modify({ docNo: newNo });
        await recordUpdate(accountId, 'documents', doc.id, { no: newNo });
      });
      renamed += 1;
    }
    void keep;
  }

  return renamed;
}
