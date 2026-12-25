import { describe, expect, it } from 'vitest';
import { addEdge, addNodeFromTemplate, setPortGroups, updateNode } from '../../src/model/actions';
import { createEmptyDocument } from '../../src/model/defaults';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import { getNodePorts, infoBand, layoutNodePorts } from '../../src/model/query';
import { validateDocument } from '../../src/model/validate';
import { DocumentStore } from '../../src/state/store';
import { buildCableCsv, buildDeviceCsv } from '../../src/io/csvExport';
import { parseDeviceCsv } from '../../src/io/csvImport';
import { buildSvg } from '../../src/io/svgExport';
import type { PortGroup } from '../../src/model/types';

const template = presetToTemplate(PRESETS.find((p) => p.id === 'switch')!, 'switch');
const group = (side: PortGroup['side'], connector?: string): PortGroup => ({ id: 'a', signalType: 'LAN', direction: 'inout', side, count: 2, labelPrefix: 'P', ...(connector ? { connector } : {}) });
const svgOf = (store: DocumentStore) => buildSvg(store.doc, 'page-1', { edgePoints: new Map(), countText: String, legendTitle: 'L' });

function setup() {
  const store = new DocumentStore(createEmptyDocument());
  store.apply(addNodeFromTemplate('page-1', template, 'A'));
  store.apply(addNodeFromTemplate('page-1', template, 'B'));
  const [a, b] = store.doc.pages[0].nodes.map((n) => n.id);
  return { store, a, b, node: () => store.doc.pages[0].nodes[0] };
}

describe('コネクタ表記', () => {
  it('線があるポートだけ図に出し、結線表には両端の列が増える。無ければ列は増えない', () => {
    const { store, a, b } = setup();
    const headers = { number: 'No', fromDevice: 'a', fromPlace: 'b', fromPort: 'c', toDevice: 'd', toPlace: 'e', toPort: 'f', signal: 'g', fromConnector: 'FC', toConnector: 'TC' };
    store.apply(setPortGroups('page-1', a, [group('right', 'RJ45(STP)')]));
    expect(svgOf(store)).not.toContain('RJ45(STP)');
    store.apply(addEdge('page-1', { nodeId: a, portId: 'a-1' }, { nodeId: b, portId: getNodePorts(store.doc, store.doc.pages[0].nodes[1])[0].id }));
    expect(svgOf(store).match(/>RJ45\(STP\)</g)).toHaveLength(1);
    const lines = buildCableCsv(store.doc, headers, String).split('\r\n');
    expect(lines[0].endsWith(',FC,TC')).toBe(true);
    expect(lines[1]).toContain('RJ45(STP)');
    store.apply(setPortGroups('page-1', a, [group('right')], { removeOrphanEdges: true }));
    expect(buildCableCsv(store.doc, headers, String)).not.toContain('FC');
  });
});

describe('情報欄', () => {
  it('書くと機器が広がり、帯は左右のポートより下に収まる。消すと項目ごと無くなる', () => {
    const { store, a, node } = setup();
    store.apply(setPortGroups('page-1', a, [group('left')]));
    const before = node().h;
    store.apply(updateNode('page-1', a, { note: 'IP: 192.168.1.10\nDante IP: 192.168.1.12' }));
    expect(node().h).toBeGreaterThan(before);
    const band = infoBand(store.doc, node())!;
    expect(band.y + band.h).toBeLessThanOrEqual(node().h);
    for (const p of layoutNodePorts(store.doc, node())) expect(p.y).toBeLessThan(band.y);
    expect(svgOf(store)).toContain('>Dante IP: 192.168.1.12<');
    expect(validateDocument(JSON.parse(JSON.stringify(store.doc))).ok).toBe(true);
    store.apply(updateNode('page-1', a, { note: '  ' }));
    expect(node().note).toBeUndefined();
  });

  it('機器一覧に列が出て、そのまま読み込める', () => {
    const { store, a } = setup();
    store.apply(updateNode('page-1', a, { note: 'IP: 10.0.0.1' }));
    const csv = buildDeviceCsv(store.doc, { name: '名称', model: '型番', quantity: '台数', kind: '種類', ports: 'ポート数', place: '場所', info: '情報', status: '区分' });
    const parsed = parseDeviceCsv(csv);
    expect(parsed.ok && parsed.rows.map((r) => r.info)).toEqual(['IP: 10.0.0.1', undefined]);
  });
});
