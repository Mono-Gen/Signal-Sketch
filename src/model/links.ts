import type { Action, ActionWarning } from './actions';
import { connectionIssues } from './diagnostics';
import { uniqueId } from './ids';
import { findPortByRef } from './query';
import type { DiagramDocument, DiagramLink, LinkEnd, PortRef } from './types';

// ページをまたぐ接続。データは接続1本につき1件で、図全体の links に持つ(各ページには、行き先を書いた札を出す)。

/** このページに端がある接続。near はこのページ側のポート、far は相手側 */
export interface PageLink {
  link: DiagramLink;
  near: PortRef;
  far: LinkEnd;
  /** near が、接続を引き始めた側か */
  nearIsFrom: boolean;
}

export function linksOnPage(doc: DiagramDocument, pageId: string): PageLink[] {
  const result: PageLink[] = [];
  for (const link of doc.links ?? []) {
    if (link.from.pageId === pageId) result.push({ link, near: { nodeId: link.from.nodeId, portId: link.from.portId }, far: link.to, nearIsFrom: true });
    else if (link.to.pageId === pageId) result.push({ link, near: { nodeId: link.to.nodeId, portId: link.to.portId }, far: link.from, nearIsFrom: false });
  }
  return result;
}

/** このページのポートのうち、線かページ跨ぎの接続で使っているもの(接続の数だけ、重複して返す) */
export function usedRefs(doc: DiagramDocument, pageId: string): PortRef[] {
  const page = doc.pages.find((p) => p.id === pageId);
  return [...(page?.edges.flatMap((e) => [e.from, e.to]) ?? []), ...linksOnPage(doc, pageId).map((l) => l.near)];
}

const sameEnd = (a: LinkEnd, b: LinkEnd) => a.pageId === b.pageId && a.nodeId === b.nodeId && a.portId === b.portId;
export const isLinked = (doc: DiagramDocument, a: LinkEnd, b: LinkEnd): boolean =>
  (doc.links ?? []).some((l) => (sameEnd(l.from, a) && sameEnd(l.to, b)) || (sameEnd(l.from, b) && sameEnd(l.to, a)));

/** 別のページのポートどうしを接続する。規則(1ポート1本・不一致は警告)は、ページ内の接続(addEdge)と同じ */
export function addLink(from: LinkEnd, to: LinkEnd): Action {
  return (doc) => {
    if (from.pageId === to.pageId) return { ok: false, error: 'invalid-value' };
    const pa = findPortByRef(doc, from.pageId, from);
    const pb = findPortByRef(doc, to.pageId, to);
    if (!pa || !pb) return { ok: false, error: 'unknown-port' };
    if (isLinked(doc, from, to)) return { ok: false, error: 'duplicate-edge' };
    const used = (end: LinkEnd) => usedRefs(doc, end.pageId).some((r) => r.nodeId === end.nodeId && r.portId === end.portId);
    if ((used(from) && !pa.multi) || (used(to) && !pb.multi)) return { ok: false, error: 'port-occupied' };
    const links = doc.links ?? [];
    links.push({ id: uniqueId('x', links.map((l) => l.id)), from: { pageId: from.pageId, nodeId: from.nodeId, portId: from.portId }, to: { pageId: to.pageId, nodeId: to.nodeId, portId: to.portId } });
    doc.links = links;
    const warnings: ActionWarning[] = connectionIssues(pa, pb, doc.signalTypes);
    return warnings.length === 0 ? { ok: true } : { ok: true, warning: warnings[0], warnings };
  };
}

/** 端のページ・機器・ポートが無くなった接続を捨てる(機器やページの削除、ポート構成の変更のあと) */
export function pruneLinks(doc: DiagramDocument): void {
  if (!doc.links) return;
  const kept = doc.links.filter((l) => l.from.pageId !== l.to.pageId && findPortByRef(doc, l.from.pageId, l.from) && findPortByRef(doc, l.to.pageId, l.to));
  if (kept.length === 0) delete doc.links;
  else if (kept.length !== doc.links.length) doc.links = kept;
}

/** ページをまたぐ接続をまとめて追加する(一括接続)。1件でも失敗したら全体を適用しない(ストアが複製に対して実行する) */
export function addLinks(fromPageId: string, toPageId: string, pairs: readonly { from: PortRef; to: PortRef }[]): Action {
  return (doc) => {
    if (pairs.length === 0) return { ok: false, error: 'invalid-value' };
    for (const pair of pairs) {
      const r = addLink({ pageId: fromPageId, ...pair.from }, { pageId: toPageId, ...pair.to })(doc);
      if (!r.ok) return r;
    }
    return { ok: true };
  };
}
