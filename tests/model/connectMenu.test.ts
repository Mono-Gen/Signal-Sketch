import { describe, expect, it } from 'vitest';
import { addEdge, addNodeFromTemplate } from '../../src/model/actions';
import { planConnectMenu } from '../../src/model/connectMenu';
import { createEmptyDocument } from '../../src/model/defaults';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import { createSampleDocument } from '../fixtures/sampleDocument';

const P = 'page-1';
const preset = (id: string) => presetToTemplate(PRESETS.find((p) => p.id === id)!, id);
const ref = (nodeId: string, portId: string) => ({ nodeId, portId });
const place = (doc: ReturnType<typeof createEmptyDocument>, id: string, label: string, x: number, y: number) =>
  addNodeFromTemplate(P, preset(id), label, { x, y })(doc).created!;

describe('planConnectMenu: ポート右クリックの接続先', () => {
  it('機器ごとにまとめ、上から下の順に並べる。同じ機器は含めない', () => {
    const doc = createEmptyDocument();
    const low = place(doc, 'switch', 'Low', 400, 400);
    const high = place(doc, 'switch', 'High', 400, 100);
    const plan = planConnectMenu(doc, P, ref(low, 'lan-1'));
    expect(plan.reason).toBeNull();
    expect(plan.groups.map((g) => g.nodeId)).toEqual([high]);
    expect(plan.groups[0].targets).toHaveLength(8);
  });

  it('接続済みのポートから開くと、理由は occupied', () => {
    const doc = createEmptyDocument();
    const a = place(doc, 'switch', 'A', 40, 100);
    const b = place(doc, 'switch', 'B', 400, 100);
    addEdge(P, ref(a, 'lan-1'), ref(b, 'lan-1'))(doc);
    expect(planConnectMenu(doc, P, ref(a, 'lan-1'))).toEqual({ reason: 'occupied', groups: [] });
    expect(planConnectMenu(doc, P, ref(a, 'lan-2')).groups[0].targets.map((t) => t.ref.portId)).not.toContain('lan-1');
  });

  it('相手がいなければ no-candidate', () => {
    const doc = createEmptyDocument();
    const a = place(doc, 'switch', 'A', 40, 100);
    expect(planConnectMenu(doc, P, ref(a, 'lan-1'))).toEqual({ reason: 'no-candidate', groups: [] });
  });

  it('向きが合わない相手(出力同士・入力同士)は出さない', () => {
    const doc = createSampleDocument();
    doc.pages[0].edges = [];
    for (const node of doc.pages[0].nodes) {
      const tpl = doc.deviceTemplates.find((t) => t.id === node.templateId)!;
      for (const g of tpl.portGroups.filter((x) => x.direction !== 'inout')) {
        const plan = planConnectMenu(doc, P, ref(node.id, `${g.id}-1`));
        for (const t of plan.groups.flatMap((x) => x.targets)) expect(t.port.direction).not.toBe(g.direction);
      }
    }
  });
});
