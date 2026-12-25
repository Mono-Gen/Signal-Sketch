import { connectCandidates } from './connectCandidates';
import { connectionIssues } from './diagnostics';
import { findPortByRef, getPage } from './query';
import type { DiagramDocument, PortRef } from './types';
import type { Port } from './ports';

/** 接続先の一覧の、機器1台ぶん */
export interface ConnectGroup {
  nodeId: string;
  nodeLabel: string;
  /** つなげるポート(機器内の並び順) */
  targets: { ref: PortRef; port: Port }[];
}

export interface ConnectMenuPlan {
  /** 一覧を出せない理由。null なら groups に1件以上ある */
  reason: 'occupied' | 'no-candidate' | null;
  groups: ConnectGroup[];
}

/**
 * ポートを右クリックしたときの、接続先の一覧。ドラッグ中の候補(connectCandidates)から、
 * 選ぶだけで警告の出る線ができないように、向きの合わない相手を除く。
 * すでに同じ線がある相手と、同じ機器のポートも除く。機器は「上から下、左から右」に並べる。
 */
export function planConnectMenu(doc: DiagramDocument, pageId: string, from: PortRef): ConnectMenuPlan {
  const page = getPage(doc, pageId);
  const start = findPortByRef(doc, from);
  if (!page || !start) return { reason: 'no-candidate', groups: [] };

  const same = (a: PortRef, b: PortRef) => a.nodeId === b.nodeId && a.portId === b.portId;
  if (!start.multi && page.edges.some((e) => same(e.from, from) || same(e.to, from))) return { reason: 'occupied', groups: [] };

  const connected = (to: PortRef) => page.edges.some((e) => (same(e.from, from) && same(e.to, to)) || (same(e.from, to) && same(e.to, from)));
  const refs = connectCandidates(doc, pageId, from).filter((r) => r.nodeId !== from.nodeId && !connected(r));

  const groups: ConnectGroup[] = [];
  const nodes = [...page.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const node of nodes) {
    const targets = refs
      .filter((r) => r.nodeId === node.id)
      .map((ref) => ({ ref, port: findPortByRef(doc, ref)! }))
      .filter((x) => !connectionIssues(start, x.port, doc.signalTypes).includes('direction-mismatch'));
    if (targets.length > 0) groups.push({ nodeId: node.id, nodeLabel: node.label, targets });
  }
  return { reason: groups.length > 0 ? null : 'no-candidate', groups };
}
