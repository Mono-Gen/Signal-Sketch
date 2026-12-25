import { describe, expect, it } from 'vitest';
import { addNodeFromTemplate } from '../../src/model/actions';
import { createEmptyDocument } from '../../src/model/defaults';
import { layoutLinkTags, moveLinkTags, resetLinkTags } from '../../src/model/linkTags';
import { addLink } from '../../src/model/links';
import { setNodesStatus } from '../../src/model/nodeStatus';
import { addPage } from '../../src/model/pageActions';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import { getNodePorts } from '../../src/model/query';
import { validateDocument } from '../../src/model/validate';
import { buildDeviceCsv } from '../../src/io/csvExport';
import { buildSvg } from '../../src/io/svgExport';
import { DocumentStore } from '../../src/state/store';

const template = presetToTemplate(PRESETS.find((p) => p.id === 'switch')!, 'switch');

function setup() {
  const store = new DocumentStore(createEmptyDocument());
  store.apply(addPage('page-1', 'Page 2'));
  store.apply(addNodeFromTemplate('page-1', template, 'SW-A'));
  store.apply(addNodeFromTemplate('page-2', template, 'SW-B'));
  const end = (page: number) => {
    const node = store.doc.pages[page].nodes[0];
    return { pageId: `page-${page + 1}`, nodeId: node.id, portId: getNodePorts(store.doc, node)[0].id };
  };
  store.apply(addLink(end(0), end(1)));
  const tag = (page: string) => layoutLinkTags(store.doc, page)[0];
  return { store, tag };
}

describe('ページ跨ぎの札の移動', () => {
  it('動かした位置を覚え、機器についてくる。相手ページは変わらない。元に戻せる', () => {
    const { store, tag } = setup();
    const auto = tag('page-1').box;
    const other = tag('page-2').box;
    const id = tag('page-1').linkId;
    expect(store.apply(moveLinkTags('page-1', [{ id, x: auto.x + 40, y: auto.y + 30 }])).ok).toBe(true);
    expect(tag('page-1').box).toMatchObject({ x: auto.x + 40, y: auto.y + 30 });
    expect(tag('page-2').box).toEqual(other);
    expect(validateDocument(store.doc).ok).toBe(true);
    store.apply((doc) => ((doc.pages[0].nodes[0].x += 20), { ok: true }));
    expect(tag('page-1').box.x).toBe(auto.x + 60);
    store.apply(resetLinkTags('page-1', [id]));
    expect(tag('page-1').moved).toBe(false);
  });
});

describe('区分(既設・新設・撤去)', () => {
  it('設定と解除ができ、図とCSVに文字で出る', () => {
    const { store } = setup();
    const nodeId = store.doc.pages[0].nodes[0].id;
    store.apply(setNodesStatus('page-1', [nodeId], 'removed'));
    expect(validateDocument(store.doc).ok).toBe(true);
    const svg = buildSvg(store.doc, 'page-1', { edgePoints: new Map(), countText: String, legendTitle: 'L', statusText: () => '撤去' });
    expect(svg).toContain('撤去');
    expect(svg).toContain('stroke-dasharray="6 4"');
    const headers = { name: 'n', label: 'a', model: 'b', size: 'c', kind: 'd', quantity: 'e', ports: 'f', place: 'g', info: 'h', status: '区分' };
    expect(buildDeviceCsv(store.doc, headers, (s) => s)).toContain('removed');
    store.apply(setNodesStatus('page-1', [nodeId], undefined));
    expect(store.doc.pages[0].nodes[0].status).toBeUndefined();
  });
});
