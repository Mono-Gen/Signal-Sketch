import { describe, expect, it } from 'vitest';
import { addEdge, addNodeFromTemplate, lostEdgeIds, removeItems } from '../../src/model/actions';
import { planBulkConnectMenu, planConnectMenu } from '../../src/model/connectMenu';
import { createEmptyDocument } from '../../src/model/defaults';
import { diagnose } from '../../src/model/diagnostics';
import { addLink, addLinks } from '../../src/model/links';
import { layoutLinkTags } from '../../src/model/linkTags';
import { addPage, removePage } from '../../src/model/pageActions';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import { getNodePorts } from '../../src/model/query';
import { validateDocument } from '../../src/model/validate';
import { DocumentStore } from '../../src/state/store';
import { buildCableCsv } from '../../src/io/csvExport';
import { buildSvg } from '../../src/io/svgExport';

const template = presetToTemplate(PRESETS.find((p) => p.id === 'switch')!, 'switch');

/** 2ページに、スイッチを1台ずつ置いた図。機器IDはページごとに同じになる */
function setup() {
  const store = new DocumentStore(createEmptyDocument());
  store.apply(addPage('page-1', 'Page 2'));
  store.apply(addNodeFromTemplate('page-1', template, 'SW-A'));
  store.apply(addNodeFromTemplate('page-2', template, 'SW-B'));
  const node = (page: number) => store.doc.pages[page].nodes[0];
  const ports = getNodePorts(store.doc, node(0));
  const end = (page: number, i: number) => ({ pageId: `page-${page + 1}`, nodeId: node(page).id, portId: ports[i].id });
  return { store, node, ports, end };
}

describe('ページをまたぐ接続', () => {
  it('右クリックの一覧に、ほかのページの機器が出る。まとめて接続でも同じ', () => {
    const { store, end } = setup();
    const single = planConnectMenu(store.doc, 'page-1', end(0, 0));
    expect(single.groups.map((g) => [g.pageId, g.nodeLabel])).toEqual([['page-2', 'SW-B']]);
    const bulk = planBulkConnectMenu(store.doc, 'page-1', [end(0, 0), end(0, 1)]);
    expect(bulk.groups[0].best.plan.toPageId).toBe('page-2');
    expect(bulk.groups[0].best.plan.pairs).toHaveLength(2);
    expect(store.apply(addLinks('page-1', 'page-2', bulk.groups[0].best.plan.pairs)).ok).toBe(true);
    expect(store.doc.links).toHaveLength(2);
  });

  it('使ったポートは、どちらのページでも空きではない', () => {
    const { store, end } = setup();
    expect(store.apply(addLink(end(0, 0), end(1, 0))).ok).toBe(true);
    expect(store.apply(addLink(end(0, 1), end(1, 0))).ok).toBe(false);
    expect(planConnectMenu(store.doc, 'page-2', end(1, 0)).reason).toBe('occupied');
    store.apply(addNodeFromTemplate('page-2', template, 'SW-C'));
    const other = store.doc.pages[1].nodes[1].id;
    expect(store.apply(addEdge('page-2', end(1, 0), { nodeId: other, portId: end(1, 0).portId })).ok).toBe(false);
  });

  it('画像の書き出しに札が入り、引き出し線は札より先に描く', () => {
    const { store, end } = setup();
    store.apply(addLinks('page-1', 'page-2', [0, 1].map((i) => ({ from: end(0, i), to: end(1, i) }))));
    const svg = buildSvg(store.doc, 'page-1', { edgePoints: new Map(), countText: String, legendTitle: 'L' });
    expect(svg.match(/Page 2 \/ SW-B/g)).toHaveLength(2);
    expect(svg.lastIndexOf('<path ')).toBeLessThan(svg.indexOf('Page 2 / SW-B'));
  });

  it('両方のページに、相手を書いた札が出る', () => {
    const { store, end, ports } = setup();
    store.apply(addLink(end(0, 0), end(1, 1)));
    expect(layoutLinkTags(store.doc, 'page-1')[0].text).toContain(`Page 2 / SW-B ${ports[1].label}`);
    expect(layoutLinkTags(store.doc, 'page-2')[0].text).toContain(`SW-A ${ports[0].label}`);
  });

  it('機器・ページの削除で一緒に消え、元に戻すと戻る', () => {
    const { store, end, node } = setup();
    store.apply(addLink(end(0, 0), end(1, 0)));
    store.apply(removeItems('page-2', { nodeIds: [node(1).id] }));
    expect(store.doc.links).toBeUndefined();
    store.undo();
    expect(store.doc.links).toHaveLength(1);
    store.apply(removePage('page-2'));
    expect(store.doc.links).toBeUndefined();
    store.undo();
    store.apply(removeItems('page-1', { linkIds: [store.doc.links![0].id] }));
    expect(store.doc.links).toBeUndefined();
  });

  it('ポートを減らすときの確認の対象に数える', () => {
    const { store, end, node } = setup();
    store.apply(addLink(end(0, 0), end(1, 0)));
    expect(lostEdgeIds(store.doc, 'page-2', node(1).id, [])).toEqual([store.doc.links![0].id]);
  });

  it('保存した内容は検証を通り、壊れた参照は断る。結線表は1行で、場所にページ名が入る', () => {
    const { store, end } = setup();
    store.apply(addLink(end(0, 0), end(1, 0)));
    const saved = JSON.parse(JSON.stringify(store.doc));
    expect(validateDocument(saved)).toEqual({ ok: true, errors: [] });
    saved.links[0].to.nodeId = 'nothing';
    expect(validateDocument(saved).ok).toBe(false);
    expect(diagnose(store.doc)).toEqual([]);
    const headers = { number: 'No', fromDevice: 'a', fromPlace: 'b', fromPort: 'c', toDevice: 'd', toPlace: 'e', toPort: 'f', signal: 'g', fromConnector: 'fc', toConnector: 'tc' };
    const lines = buildCableCsv(store.doc, headers, String).trim().split(/\r?\n/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('Page 2');
  });
});
