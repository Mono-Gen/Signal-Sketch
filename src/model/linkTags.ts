import { connectionLook } from './diagnostics';
import { linksOnPage } from './links';
import { smallTextWidth } from './nodeSize';
import { PORT_LABEL_SIZE } from './portMarker';
import { findPortByRef, layoutNodePorts } from './query';
import type { DiagramDocument, LinkEnd, PortRef, Side } from './types';

// ページをまたぐ接続の「札」の位置と文字。画面と画像の書き出しで共有する。

export const TAG_HEIGHT = PORT_LABEL_SIZE + 2;
/** ポートから札までの引き出し線の長さ */
const STUB = 14;
/** 札を重ねずにずらす間隔 */
const STEP = TAG_HEIGHT + 1;

export interface LinkTag {
  linkId: string;
  near: PortRef;
  far: LinkEnd;
  text: string;
  /** 線の信号(色と線種) */
  signalId: string;
  side: Side;
  box: { x: number; y: number; w: number; h: number };
  /** 引き出し線(ポートから札まで) */
  stub: { x: number; y: number }[];
}

export function layoutLinkTags(doc: DiagramDocument, pageId: string): LinkTag[] {
  const page = doc.pages.find((p) => p.id === pageId);
  if (!page) return [];
  const tags: LinkTag[] = [];
  const perPort = new Map<string, number>();
  const perSide = new Map<string, number>(); // 上辺・下辺は、隣のポートの札と重ならないよう、順にずらす
  for (const { link, near, far, nearIsFrom } of linksOnPage(doc, pageId)) {
    const node = page.nodes.find((n) => n.id === near.nodeId);
    const farPage = doc.pages.find((p) => p.id === far.pageId);
    const farNode = farPage?.nodes.find((n) => n.id === far.nodeId);
    const port = findPortByRef(doc, pageId, near);
    const farPort = findPortByRef(doc, far.pageId, far);
    if (!node || !farPage || !farNode || !port || !farPort) continue;
    const pl = layoutNodePorts(doc, node).find((p) => p.portId === near.portId);
    if (!pl) continue;

    const arrow = port.direction === 'in' ? '◁' : port.direction === 'out' ? '▷' : '◇';
    const unit = (farNode.count ?? 1) > 1 ? `(#${farPort.unit})` : '';
    const text = `${arrow} ${farPage.name} / ${farNode.label} ${farPort.label}${unit}`;
    const w = Math.ceil(smallTextWidth(text)) + 8;

    const x = node.x + pl.x;
    const y = node.y + pl.y;
    const vertical = pl.side === 'top' || pl.side === 'bottom';
    const counter = vertical ? perSide : perPort;
    const key = vertical ? `${near.nodeId}/${pl.side}` : `${near.nodeId}/${near.portId}`;
    const index = counter.get(key) ?? 0;
    counter.set(key, index + 1);

    // コネクタ表記があるときは、その先に札を置く
    const stubLength = port.connector ? Math.max(STUB, Math.ceil(smallTextWidth(port.connector)) + 10) : STUB;
    let bx: number;
    let by: number;
    if (pl.side === 'left') [bx, by] = [x - stubLength - w, y - TAG_HEIGHT / 2 + index * STEP];
    else if (pl.side === 'right') [bx, by] = [x + stubLength, y - TAG_HEIGHT / 2 + index * STEP];
    else if (pl.side === 'top') [bx, by] = [x - w / 2, y - stubLength - TAG_HEIGHT - index * STEP];
    else [bx, by] = [x - w / 2, y + stubLength + index * STEP];
    // ページの外へは出さない(外だと、画面でも画像でも欠ける)
    bx = Math.max(0, Math.min(bx, page.size.w - w));
    by = Math.max(0, Math.min(by, page.size.h - TAG_HEIGHT));

    const end = pl.side === 'left' ? { x: bx + w, y: by + TAG_HEIGHT / 2 } : pl.side === 'right' ? { x: bx, y: by + TAG_HEIGHT / 2 } : { x, y: pl.side === 'top' ? by + TAG_HEIGHT : by };
    const stub = vertical ? [{ x, y }, end] : [{ x, y }, { x: (x + end.x) / 2, y }, { x: (x + end.x) / 2, y: end.y }, end];
    const [fromPort, toPort] = nearIsFrom ? [port, farPort] : [farPort, port];
    tags.push({ linkId: link.id, near, far, text, signalId: connectionLook(doc.signalTypes, fromPort.signalType, toPort.signalType).line, side: pl.side, box: { x: bx, y: by, w, h: TAG_HEIGHT }, stub });
  }
  return tags;
}
