import type { Action } from './actions';
import { minNodeSize } from './actions';
import type { NodeStatus } from './types';

// 改修工事の区分(既設・新設・撤去)。既設は何も持たない。図では、色だけに頼らず文字(と撤去の×印)を添える。

export const NODE_STATUSES: readonly NodeStatus[] = ['new', 'removed'];
/** 新設・撤去の色(画面と画像の書き出しで共通) */
export const STATUS_COLOR = '#e03131';
/** 機器の右上に出す区分の文字のぶん、名前の幅に足す量 */
export const STATUS_MARK_WIDTH = 30;

export function setNodesStatus(pageId: string, nodeIds: readonly string[], status: NodeStatus | undefined): Action {
  return (doc) => {
    const page = doc.pages.find((p) => p.id === pageId);
    if (!page) return { ok: false, error: 'unknown-page' };
    if (status !== undefined && !NODE_STATUSES.includes(status)) return { ok: false, error: 'invalid-value' };
    for (const id of nodeIds) {
      const node = page.nodes.find((n) => n.id === id);
      if (!node) return { ok: false, error: 'unknown-node' };
      if (status) node.status = status;
      else delete node.status;
      const need = minNodeSize(node, doc);
      node.w = Math.max(node.w, need.w);
    }
    return { ok: true };
  };
}
