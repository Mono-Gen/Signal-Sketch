import { describe, expect, it } from 'vitest';
import { buildCableCsv } from '../../src/io/csvExport';
import { addEdge, addNodeFromTemplate } from '../../src/model/actions';
import { createEmptyDocument } from '../../src/model/defaults';
import { PRESETS, presetToTemplate } from '../../src/model/presets';

const P = 'page-1';
const preset = (id: string) => presetToTemplate(PRESETS.find((p) => p.id === id)!, id);
const ref = (nodeId: string, portId: string) => ({ nodeId, portId });
const headers = { number: 'No', fromDevice: 'FD', fromPlace: 'FL', fromPort: 'FP', toDevice: 'TD', toPlace: 'TL', toPort: 'TP', signal: 'S', fromConnector: 'FC', toConnector: 'TC' };
const build = (doc: ReturnType<typeof createEmptyDocument>) => buildCableCsv(doc, headers, (u) => `#${u}`).trimEnd().split('\r\n');
const place = (doc: ReturnType<typeof createEmptyDocument>, id: string, label: string, x: number, y: number) =>
  addNodeFromTemplate(P, preset(id), label, { x, y })(doc).created!;

describe('buildCableCsv: 結線表', () => {
  it('接続が無ければ見出しだけ', () => {
    expect(build(createEmptyDocument())).toEqual(['No,FD,FL,FP,TD,TL,TP,S']);
  });

  it('接続元の機器の位置とポート順に並べ、同じ名称の機器は番号で区別する', () => {
    const doc = createEmptyDocument();
    const upper = place(doc, 'switch', 'SW', 40, 100);
    const lower = place(doc, 'switch', 'SW', 40, 400);
    addEdge(P, ref(upper, 'lan-2'), ref(lower, 'lan-2'))(doc);
    addEdge(P, ref(upper, 'lan-1'), ref(lower, 'lan-3'))(doc);
    expect(build(doc).slice(1)).toEqual(['1,SW #1,,LAN 1,SW #2,,LAN 3,LAN', '2,SW #1,,LAN 2,SW #2,,LAN 2,LAN']);
  });

  it('入力側から引いた線も、出力側を接続元にする', () => {
    const doc = createEmptyDocument();
    const amp = place(doc, 'amp', 'Amp', 400, 100);
    const spk = place(doc, 'speaker', 'SP', 40, 100);
    const out = presetToTemplate(PRESETS.find((p) => p.id === 'amp')!, 'amp').portGroups.find((g) => g.direction === 'out')!;
    const inp = presetToTemplate(PRESETS.find((p) => p.id === 'speaker')!, 'speaker').portGroups.find((g) => g.direction === 'in')!;
    expect(addEdge(P, ref(spk, `${inp.id}-1`), ref(amp, `${out.id}-1`))(doc).ok).toBe(true);
    const cells = build(doc)[1].split(',');
    expect([cells[1], cells[4]]).toEqual(['Amp', 'SP']);
  });
});
