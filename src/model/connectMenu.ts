import { locatePorts, planBulkConnect } from './bulkConnect';
import type { BulkPlan } from './bulkConnect';
import { connectionIssues, rootSignalId } from './diagnostics';
import { isLinked, usedRefs } from './links';
import { findPortByRef, getPage } from './query';
import type { DiagramDocument, Page, PortRef } from './types';
import type { Port } from './ports';

/** 一覧に出すページの順。開いているページを先に、ほかはページの並び順 */
const menuPages = (doc: DiagramDocument, current: Page): Page[] => [current, ...doc.pages.filter((p) => p !== current)];
const byPosition = (page: Page) => [...page.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
const refKey = (r: PortRef) => JSON.stringify([r.nodeId, r.portId]);

/** 接続先の一覧の、機器1台ぶん */
export interface ConnectGroup {
  pageId: string;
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
 * ポートを右クリックしたときの、接続先の一覧。信号の種類が同じで空いているポートから、
 * 選ぶだけで警告の出る線ができないように、向きの合わない相手を除く。
 * すでに接続している相手と、同じ機器のポートも除く。開いているページを先に、ほかのページも出す。
 * 機器は「上から下、左から右」に並べる。
 */
export function planConnectMenu(doc: DiagramDocument, pageId: string, from: PortRef): ConnectMenuPlan {
  const page = getPage(doc, pageId);
  const start = findPortByRef(doc, pageId, from);
  if (!page || !start) return { reason: 'no-candidate', groups: [] };

  const same = (a: PortRef, b: PortRef) => a.nodeId === b.nodeId && a.portId === b.portId;
  if (!start.multi && usedRefs(doc, pageId).some((r) => same(r, from))) return { reason: 'occupied', groups: [] };

  const connected = (other: string, to: PortRef) =>
    other === pageId
      ? page.edges.some((e) => (same(e.from, from) && same(e.to, to)) || (same(e.from, to) && same(e.to, from)))
      : isLinked(doc, { pageId, ...from }, { pageId: other, ...to });
  const signal = rootSignalId(doc.signalTypes, start.signalType);

  const groups: ConnectGroup[] = [];
  for (const other of menuPages(doc, page)) {
    const used = new Set(usedRefs(doc, other.id).map(refKey));
    const open = locatePorts(doc, other.id).filter(
      (p) =>
        !(other.id === pageId && p.ref.nodeId === from.nodeId) &&
        rootSignalId(doc.signalTypes, p.port.signalType) === signal &&
        (p.port.multi || !used.has(refKey(p.ref))) &&
        !connected(other.id, p.ref) &&
        !connectionIssues(start, p.port, doc.signalTypes).includes('direction-mismatch'),
    );
    for (const node of byPosition(other)) {
      const targets = open.filter((p) => p.ref.nodeId === node.id).map((p) => ({ ref: p.ref, port: findPortByRef(doc, other.id, p.ref)! }));
      if (targets.length > 0) groups.push({ pageId: other.id, nodeId: node.id, nodeLabel: node.label, targets });
    }
  }
  return { reason: groups.length > 0 ? null : 'no-candidate', groups };
}

/** まとめて接続の一覧の、落とし先1つぶん */
export interface BulkOption {
  drop: PortRef;
  port: Port;
  plan: BulkPlan;
}

export interface BulkConnectGroup {
  pageId: string;
  nodeId: string;
  nodeLabel: string;
  /** 本数が最も多くなる、最初の落とし先 */
  best: BulkOption;
  /** この機器で落とし先にできる空きポート(機器内の並び順)。割り当ては options() で求める */
  drops: PortRef[];
}

export interface BulkConnectMenuPlan {
  reason: 'mixed-direction' | 'no-candidate' | null;
  groups: BulkConnectGroup[];
}

/**
 * 選んだ複数のポートを右クリックしたときの、接続先の一覧。
 * つなぐ組の決め方は、ドラッグでのまとめて接続(planBulkConnect)と同じ。選んだポートがある機器は出さない。
 */
export function planBulkConnectMenu(doc: DiagramDocument, pageId: string, selected: readonly PortRef[]): BulkConnectMenuPlan {
  const page = getPage(doc, pageId);
  const sources = selected.map((r) => findPortByRef(doc, pageId, r)).filter((p) => p !== undefined);
  if (!page || sources.length === 0) return { reason: 'no-candidate', groups: [] };

  const signals = new Set(sources.map((p) => rootSignalId(doc.signalTypes, p.signalType)));
  const sourceNodes = new Set(selected.map((r) => r.nodeId));

  const groups: BulkConnectGroup[] = [];
  for (const other of menuPages(doc, page)) {
    const used = new Set(usedRefs(doc, other.id).map(refKey));
    // 信号が合い、空いている(または複数可の)ポートだけを落とし先にする(計算を減らすためにも先に絞る)
    const open = locatePorts(doc, other.id).filter(
      (p) => !(other.id === pageId && sourceNodes.has(p.ref.nodeId)) && signals.has(rootSignalId(doc.signalTypes, p.port.signalType)) && (p.port.multi || !used.has(refKey(p.ref))),
    );
    for (const node of byPosition(other)) {
      const ofNode = open.filter((p) => p.ref.nodeId === node.id);
      let best: BulkOption | undefined;
      for (const p of ofNode) {
        const plan = planBulkConnect(doc, pageId, selected, p.ref, other.id);
        if (plan.refused === 'mixed-direction') return { reason: 'mixed-direction', groups: [] };
        if (plan.pairs.length > (best?.plan.pairs.length ?? 0)) best = { drop: p.ref, port: p.port, plan };
        if (best?.plan.pairs.length === sources.length) break; // 全部つながる落とし先が見つかれば、それ以上は調べない
      }
      if (best) groups.push({ pageId: other.id, nodeId: node.id, nodeLabel: node.label, best, drops: ofNode.map((p) => p.ref) });
    }
  }
  return { reason: groups.length > 0 ? null : 'no-candidate', groups };
}

/** 機器内の、落とし先を指定するための一覧(開いたときに求める)。1本もつながらない落とし先は除く */
export function bulkOptions(doc: DiagramDocument, pageId: string, selected: readonly PortRef[], drops: readonly PortRef[], dropPageId: string = pageId): BulkOption[] {
  return drops
    .map((drop) => ({ drop, port: findPortByRef(doc, dropPageId, drop)!, plan: planBulkConnect(doc, pageId, selected, drop, dropPageId) }))
    .filter((o) => o.plan.pairs.length > 0);
}
