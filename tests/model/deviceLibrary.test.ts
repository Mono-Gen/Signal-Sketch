import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from '../../src/model/defaults';
import {
  buildLibrary,
  importLibrary,
  LIBRARY_FORMAT,
  MAX_LIBRARY_SIGNAL_TYPES,
  previewLibraryImport,
  validateLibrary,
} from '../../src/model/deviceLibrary';
import type { DeviceLibrary } from '../../src/model/deviceLibrary';
import { MAX_TEMPLATES, MAX_TEMPLATE_KIND_LENGTH, MAX_TEMPLATE_MODEL_LENGTH, MAX_TEMPLATE_NAME_LENGTH } from '../../src/model/templateActions';
import type { DeviceTemplate, DiagramDocument, PortGroup, SignalType } from '../../src/model/types';
import { validateDocument } from '../../src/model/validate';
import { DocumentStore } from '../../src/state/store';
import { TINY_PNG } from '../fixtures/tinyImage';

/** 幅だけを変えた別の PNG(ヘッダの幅だけを書き換えた極小の画像。中身が違えば別の画像として扱われる) */
function pngOfWidth(width: number): string {
  const bin = atob(TINY_PNG.slice(TINY_PNG.indexOf(',') + 1));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  bytes[19] = width; // IHDR の幅の最下位バイト
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

const lan = (id = 'lan', count = 1): PortGroup => ({ id, signalType: 'LAN', direction: 'inout', side: 'bottom', count, labelPrefix: 'LAN ' });
const audioIn = (count = 2): PortGroup => ({ id: 'in', signalType: 'AUDIO', direction: 'in', side: 'left', count, labelPrefix: 'IN ' });

function tpl(id: string, name: string, groups: PortGroup[] = [lan()], extra: Partial<DeviceTemplate> = {}): DeviceTemplate {
  return { id, name, kind: 'generic', shape: 'roundRect', portGroups: groups, ...extra };
}

function docWith(templates: DeviceTemplate[], extra: (doc: DiagramDocument) => void = () => {}): DiagramDocument {
  const doc = createEmptyDocument();
  doc.deviceTemplates = templates;
  extra(doc);
  return doc;
}

/** 図の登録機器から作った、検証済みのライブラリ */
function libraryFrom(doc: DiagramDocument): DeviceLibrary {
  const result = validateLibrary(JSON.parse(JSON.stringify(buildLibrary(doc))));
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.library;
}

/** ライブラリを、型のまま少し書き換えて検証にかける(不正なファイルの再現用) */
function validateEdited(base: DeviceLibrary, edit: (lib: Record<string, unknown>) => void): ReturnType<typeof validateLibrary> {
  const raw = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  edit(raw);
  return validateLibrary(raw);
}

const apply = (doc: DiagramDocument, lib: DeviceLibrary, mode: 'overwrite' | 'skip' | 'keep-both') => importLibrary(lib, mode)(doc);
const customs = (doc: DiagramDocument) => doc.deviceTemplates.filter((t) => t.id.startsWith('custom-'));
const byName = (doc: DiagramDocument, name: string) => doc.deviceTemplates.find((t) => t.name === name);

describe('buildLibrary(書き出し)', () => {
  it('登録機器(custom-*)だけを入れる。標準機器と旧来のテンプレートは入れない', () => {
    const doc = docWith([tpl('preset-pc', 'PC'), tpl('legacy-1', '旧来'), tpl('custom-1', 'A'), tpl('custom-2', 'B')]);
    const lib = buildLibrary(doc);
    expect(lib.format).toBe(LIBRARY_FORMAT);
    expect(lib.templates.map((t) => t.name)).toEqual(['A', 'B']);
  });

  it('使っている信号の種類(親も含む)だけを入れ、使っていない種類は入れない', () => {
    const child: SignalType = { id: 'SIG-1', label: '制御LAN', color: '#118833', parent: 'LAN' };
    const doc = docWith([tpl('custom-1', 'A', [{ ...lan(), signalType: 'SIG-1' }])], (d) => d.signalTypes.push(child, { id: 'SIG-2', label: '未使用', color: '#000000' }));
    expect(buildLibrary(doc).signalTypes.map((s) => s.id)).toEqual(['LAN', 'SIG-1']);
  });

  it('使っている画像だけを入れる。ライブラリの項目以外(知らない項目)は持ち込まない', () => {
    const doc = docWith([{ ...tpl('custom-1', 'A', [lan()], { imageId: 'img-a' }), price: 100 } as DeviceTemplate], (d) => {
      d.assets['img-a'] = TINY_PNG;
      d.assets['img-unused'] = pngOfWidth(2);
    });
    const lib = buildLibrary(doc);
    expect(Object.keys(lib.assets)).toEqual(['img-a']);
    expect(lib.templates[0]).not.toHaveProperty('price');
  });

  it('登録機器がなければ空のライブラリになる', () => {
    expect(buildLibrary(createEmptyDocument())).toMatchObject({ templates: [], signalTypes: [], assets: {} });
  });
});

describe('validateLibrary(検証)', () => {
  const doc = docWith(
    [tpl('custom-1', 'A', [lan(), audioIn()], { model: 'M-1', size: { w: 200, h: 100 }, imageId: 'img-a' }), tpl('custom-2', 'B')],
    (d) => {
      d.assets['img-a'] = TINY_PNG;
    },
  );
  const base = libraryFrom(doc);

  it('書き出したものは、そのまま検証を通り、同じ内容に戻る', () => {
    expect(base.templates).toEqual(buildLibrary(doc).templates);
    expect(base.assets).toEqual({ 'img-a': TINY_PNG });
  });

  it('形式・版・構造の誤りを理由つきで拒否する(図のファイルには専用の案内)', () => {
    expect(validateLibrary(null).ok).toBe(false);
    expect(validateLibrary([]).ok).toBe(false);
    const wrongFormat = validateEdited(base, (l) => (l.format = 'other'));
    expect(wrongFormat).toMatchObject({ ok: false });
    const asDocument = validateEdited(base, (l) => (l.format = 'system-diagram'));
    expect(!asDocument.ok && asDocument.errors[0]).toContain('図のファイル');
    expect(validateEdited(base, (l) => (l.version = 2)).ok).toBe(false);
    expect(validateEdited(base, (l) => (l.templates = {})).ok).toBe(false);
    expect(validateEdited(base, (l) => (l.signalTypes = 'x')).ok).toBe(false);
    expect(validateEdited(base, (l) => (l.assets = [])).ok).toBe(false);
  });

  it('機器の項目の誤りを拒否する(id・名前・種別・型番)', () => {
    const bad: ((l: Record<string, unknown>) => void)[] = [
      (l) => ((l.templates as DeviceTemplate[])[0].id = 'preset-pc'),
      (l) => ((l.templates as DeviceTemplate[])[0].id = 'x'),
      (l) => ((l.templates as DeviceTemplate[])[0].name = '   '),
      (l) => ((l.templates as DeviceTemplate[])[0].name = 'n'.repeat(MAX_TEMPLATE_NAME_LENGTH + 1)),
      (l) => ((l.templates as DeviceTemplate[])[1].name = 'A'),
      (l) => ((l.templates as DeviceTemplate[])[0].kind = ' '),
      (l) => ((l.templates as DeviceTemplate[])[0].kind = 'k'.repeat(MAX_TEMPLATE_KIND_LENGTH + 1)),
      (l) => ((l.templates as DeviceTemplate[])[0].model = 'm'.repeat(MAX_TEMPLATE_MODEL_LENGTH + 1)),
      (l) => ((l.templates as unknown as Record<string, unknown>[])[0].model = 5),
      (l) => ((l.templates as unknown as Record<string, unknown>[])[0].shape = 'star'),
    ];
    for (const [i, edit] of bad.entries()) expect(validateEdited(base, edit).ok, `case ${i}`).toBe(false);
  });

  it('ポート構成・信号の参照・サイズの誤りを、図の読み込みと同じ検査で拒否する', () => {
    const groups = (l: Record<string, unknown>) => (l.templates as DeviceTemplate[])[0].portGroups;
    const bad: ((l: Record<string, unknown>) => void)[] = [
      (l) => (groups(l)[0].signalType = 'NO-SUCH'),
      (l) => (groups(l)[0].count = -1),
      (l) => (groups(l)[0].count = 5001),
      (l) => (groups(l)[1].id = groups(l)[0].id),
      (l) => ((groups(l)[0] as unknown as Record<string, unknown>).side = 'middle'),
      (l) => ((l.templates as DeviceTemplate[])[0].size = { w: 0, h: 10 }),
      (l) => ((l.signalTypes as SignalType[])[0].color = 'red'),
      (l) => ((l.signalTypes as SignalType[])[0].parent = 'NO-SUCH'),
    ];
    for (const [i, edit] of bad.entries()) expect(validateEdited(base, edit).ok, `case ${i}`).toBe(false);
  });

  it('画像の誤りを拒否する(assets にない参照・画像でない文字列・枚数の超過)', () => {
    expect(validateEdited(base, (l) => ((l.templates as DeviceTemplate[])[0].imageId = 'img-none')).ok).toBe(false);
    expect(validateEdited(base, (l) => ((l.assets as Record<string, string>)['img-a'] = 'data:text/html;base64,AAAA')).ok).toBe(false);
    expect(
      validateEdited(base, (l) => {
        for (let i = 0; i < 51; i++) (l.assets as Record<string, string>)[`img-${i}`] = pngOfWidth(i + 1);
      }).ok,
    ).toBe(false);
  });

  it('件数の上限を超えるファイルを拒否する(機器・信号の種類)', () => {
    expect(
      validateEdited(base, (l) => {
        l.templates = Array.from({ length: MAX_TEMPLATES + 1 }, (_, i) => tpl(`custom-${i + 1}`, `機器${i}`));
      }).ok,
    ).toBe(false);
    expect(
      validateEdited(base, (l) => {
        l.signalTypes = Array.from({ length: MAX_LIBRARY_SIGNAL_TYPES + 1 }, (_, i) => ({ id: `S${i}`, label: `s${i}`, color: '#000000' }));
      }).ok,
    ).toBe(false);
  });

  it('使われていない画像・知らない項目・前後の空白は、整えて持ち込む', () => {
    const result = validateEdited(base, (l) => {
      (l.assets as Record<string, string>)['img-unused'] = pngOfWidth(3);
      const t = (l.templates as unknown as Record<string, unknown>[])[0];
      t.price = 100;
      t.name = '  A  ';
      t.model = '  M-1  ';
      (t.portGroups as Record<string, unknown>[])[0].extra = 1;
      JSON.parse('{"__proto__": {"polluted": true}}');
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const first = result.library.templates[0];
    expect(Object.keys(result.library.assets)).toEqual(['img-a']);
    expect(first).not.toHaveProperty('price');
    expect(first.portGroups[0]).not.toHaveProperty('extra');
    expect(first.name).toBe('A');
    expect(first.model).toBe('M-1');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('境界値(名前・型番の上限ちょうど、機器の上限ちょうど)は受け付ける', () => {
    expect(
      validateEdited(base, (l) => {
        (l.templates as DeviceTemplate[])[0].name = 'n'.repeat(MAX_TEMPLATE_NAME_LENGTH);
        (l.templates as DeviceTemplate[])[0].model = 'm'.repeat(MAX_TEMPLATE_MODEL_LENGTH);
      }).ok,
    ).toBe(true);
    expect(
      validateEdited(base, (l) => {
        l.templates = Array.from({ length: MAX_TEMPLATES }, (_, i) => tpl(`custom-${i + 1}`, `機器${i}`));
      }).ok,
    ).toBe(true);
  });
});

describe('importLibrary(取り込み): 追加・重複', () => {
  const source = docWith([tpl('custom-1', 'A', [lan(), audioIn()], { model: 'M-A' }), tpl('custom-2', 'B', [lan('x', 4)])]);
  const lib = libraryFrom(source);

  it('空の図へ取り込むと、全機器が追加される。ライブラリのIDは使わず、図で採番する', () => {
    const doc = createEmptyDocument();
    const r = apply(doc, lib, 'keep-both');
    expect(r.ok).toBe(true);
    expect(r.libraryImport).toMatchObject({ added: 2, overwritten: 0, unchanged: 0, skipped: [], skippedInUse: [], newSignalTypes: [] });
    expect(customs(doc).map((t) => [t.id, t.name, t.model])).toEqual([
      ['custom-1', 'A', 'M-A'],
      ['custom-2', 'B', undefined],
    ]);
  });

  it('別の機器が同じID(custom-1)を持っていても、名前が違えば別の機器として両方残る', () => {
    const doc = docWith([tpl('custom-1', '別の機器', [lan()])]);
    expect(apply(doc, lib, 'overwrite').ok).toBe(true);
    expect(customs(doc).map((t) => [t.id, t.name])).toEqual([
      ['custom-1', '別の機器'],
      ['custom-2', 'A'],
      ['custom-3', 'B'],
    ]);
  });

  it('同じ名前で中身が違えば重複: 上書きは中身を置き換え、図のIDと名前を保ち、古い項目は残さない', () => {
    const doc = docWith([tpl('custom-7', 'A', [lan('old', 9)], { model: '古い型番', size: { w: 300, h: 300 }, kind: 'amp' })]);
    const r = apply(doc, lib, 'overwrite');
    expect(r.libraryImport).toMatchObject({ added: 1, overwritten: 1 });
    const a = byName(doc, 'A')!;
    expect(a.id).toBe('custom-7');
    expect(a.portGroups.map((g) => g.id)).toEqual(['lan', 'in']);
    expect(a.model).toBe('M-A');
    expect(a.kind).toBe('generic');
    expect(a).not.toHaveProperty('size');
  });

  it('上書きで、ライブラリにない型番・大きさ・画像は消える', () => {
    const doc = docWith([tpl('custom-7', 'B', [lan('old')], { model: '古い', size: { w: 10, h: 10 }, imageId: 'img-old' })], (d) => (d.assets['img-old'] = TINY_PNG));
    apply(doc, lib, 'overwrite');
    const b = byName(doc, 'B')!;
    expect(b).not.toHaveProperty('model');
    expect(b).not.toHaveProperty('size');
    expect(b).not.toHaveProperty('imageId');
  });

  it('スキップは、重複する機器を取り込まず(名前を報告)、他は取り込む', () => {
    const doc = docWith([tpl('custom-1', 'A', [lan('old', 9)])]);
    const before = structuredClone(byName(doc, 'A'));
    const r = apply(doc, lib, 'skip');
    expect(r.libraryImport).toMatchObject({ added: 1, skipped: ['A'] });
    expect(byName(doc, 'A')).toEqual(before);
    expect(byName(doc, 'B')).toBeDefined();
  });

  it('両方残すは、別名(名前 (2))で追加する', () => {
    const doc = docWith([tpl('custom-1', 'A', [lan('old', 9)])]);
    const r = apply(doc, lib, 'keep-both');
    expect(r.libraryImport).toMatchObject({ added: 2 });
    expect(customs(doc).map((t) => t.name)).toEqual(['A', 'A (2)', 'B']);
  });

  it('使用中の機器は、上書きの指定でも上書きしない(取り込めなかった名前を報告)', () => {
    const doc = docWith([tpl('custom-1', 'A', [lan('old', 9)])]);
    doc.pages[0].nodes.push({ id: 'n-1', templateId: 'custom-1', label: 'x', model: '', x: 0, y: 0, w: 100, h: 60 });
    const r = apply(doc, lib, 'overwrite');
    expect(r.libraryImport).toMatchObject({ added: 1, overwritten: 0, skippedInUse: ['A'] });
    expect(byName(doc, 'A')!.portGroups[0].id).toBe('old');
  });

  it('図にある機器と中身が同じなら、何もしない(図は一切変わらない)', () => {
    const doc = createEmptyDocument();
    apply(doc, lib, 'keep-both');
    const before = structuredClone(doc);
    const r = apply(doc, lib, 'keep-both');
    expect(r.libraryImport).toMatchObject({ added: 0, overwritten: 0, unchanged: 2 });
    expect(doc).toEqual(before);
  });

  it('標準機器や旧来のテンプレートと同じ名前でも、重複とは見ない', () => {
    const doc = docWith([tpl('preset-pc', 'A'), tpl('legacy-1', 'B')]);
    const r = apply(doc, lib, 'overwrite');
    expect(r.libraryImport).toMatchObject({ added: 2, overwritten: 0 });
    expect(doc.deviceTemplates.map((t) => t.id)).toEqual(['preset-pc', 'legacy-1', 'custom-1', 'custom-2']);
  });
});

describe('importLibrary(取り込み): 信号の種類', () => {
  const sourceDoc = (signals: SignalType[], groups: PortGroup[]) => docWith([tpl('custom-1', 'A', groups)], (d) => d.signalTypes.push(...signals));
  const custom: SignalType = { id: 'SIG-1', label: 'Dante', color: '#123456', lineStyle: 'dotted' };

  it('図にない種類は追加する(IDは図で採番し、ポート構成の参照も付け替える)。色と線の種類は元のまま', () => {
    const lib = libraryFrom(sourceDoc([custom], [{ ...lan(), signalType: 'SIG-1' }]));
    const doc = docWith([], (d) => d.signalTypes.push({ id: 'SIG-1', label: '別の種類', color: '#ffffff' }));
    const r = apply(doc, lib, 'keep-both');
    expect(r.libraryImport!.newSignalTypes).toEqual(['Dante']);
    const added = doc.signalTypes.find((s) => s.label === 'Dante')!;
    expect(added).toEqual({ id: 'SIG-2', label: 'Dante', color: '#123456', lineStyle: 'dotted' });
    expect(byName(doc, 'A')!.portGroups[0].signalType).toBe('SIG-2');
  });

  it('同じ名前の種類が図にあれば、それを使う(色・線の種類が違うなら報告し、図の色を変えない)', () => {
    const lib = libraryFrom(sourceDoc([custom], [{ ...lan(), signalType: 'SIG-1' }]));
    const doc = docWith([], (d) => d.signalTypes.push({ id: 'SIG-9', label: 'Dante', color: '#abcdef' }));
    const r = apply(doc, lib, 'keep-both');
    expect(r.libraryImport).toMatchObject({ newSignalTypes: [], differingSignalTypes: ['Dante'] });
    expect(doc.signalTypes.filter((s) => s.label === 'Dante')).toEqual([{ id: 'SIG-9', label: 'Dante', color: '#abcdef' }]);
    expect(byName(doc, 'A')!.portGroups[0].signalType).toBe('SIG-9');
  });

  it('色の大文字・小文字の違いだけなら、違いとは見ない', () => {
    const lib = libraryFrom(sourceDoc([{ ...custom, color: '#ABCDEF', lineStyle: undefined }], [{ ...lan(), signalType: 'SIG-1' }]));
    const doc = docWith([], (d) => d.signalTypes.push({ id: 'SIG-9', label: 'Dante', color: '#abcdef' }));
    expect(apply(doc, lib, 'keep-both').libraryImport!.differingSignalTypes).toEqual([]);
  });

  it('親子の種類は、親を先に対応づけ、子の親も付け替える。親が違えば同じ名前でも別の種類', () => {
    const child: SignalType = { id: 'SIG-1', label: '制御', color: '#33aa33', parent: 'LAN' };
    const lib = libraryFrom(sourceDoc([child], [{ ...lan(), signalType: 'SIG-1' }]));
    // 図には、AUDIO の子の「制御」があるだけ → LAN の子の「制御」は新しく追加される
    const doc = docWith([], (d) => d.signalTypes.push({ id: 'SIG-1', label: '制御', color: '#33aa33', parent: 'AUDIO' }));
    const r = apply(doc, lib, 'keep-both');
    expect(r.libraryImport!.newSignalTypes).toEqual(['制御']);
    const added = doc.signalTypes.find((s) => s.id === 'SIG-2')!;
    expect(added).toMatchObject({ label: '制御', parent: 'LAN' });
    expect(byName(doc, 'A')!.portGroups[0].signalType).toBe('SIG-2');
  });

  it('新しい親と子を一緒に追加するとき、子の親は新しい親のIDになる', () => {
    const parent: SignalType = { id: 'SIG-1', label: '映像', color: '#aa0000' };
    const child: SignalType = { id: 'SIG-2', label: '映像制御', color: '#aa3333', parent: 'SIG-1' };
    const lib = libraryFrom(sourceDoc([parent, child], [{ ...lan(), signalType: 'SIG-2' }]));
    const doc = createEmptyDocument();
    apply(doc, lib, 'keep-both');
    const p = doc.signalTypes.find((s) => s.label === '映像')!;
    const c = doc.signalTypes.find((s) => s.label === '映像制御')!;
    expect(c.parent).toBe(p.id);
    expect(byName(doc, 'A')!.portGroups[0].signalType).toBe(c.id);
  });

  it('標準の種類を図で消していたら、元の標準のIDで追加し直す', () => {
    const lib = libraryFrom(sourceDoc([], [lan()]));
    const doc = createEmptyDocument();
    doc.signalTypes = doc.signalTypes.filter((s) => s.id !== 'LAN');
    apply(doc, lib, 'keep-both');
    expect(doc.signalTypes.find((s) => s.label === 'LAN')!.id).toBe('LAN');
  });

  it('取り込まない(スキップ・使用中)機器だけが使う種類は、追加しない', () => {
    const lib = libraryFrom(sourceDoc([custom], [{ ...lan(), signalType: 'SIG-1' }]));
    const doc = docWith([tpl('custom-1', 'A', [lan()])]);
    const r = apply(doc, lib, 'skip');
    expect(r.libraryImport!.newSignalTypes).toEqual([]);
    expect(doc.signalTypes.some((s) => s.label === 'Dante')).toBe(false);
  });
});

describe('importLibrary(取り込み): 画像と上限', () => {
  const withImage = (name: string, id: string, uri: string) => docWith([tpl('custom-1', name, [lan()], { imageId: id })], (d) => (d.assets[id] = uri));

  it('画像を図へ追加し、機器の参照を合わせる。同じ中身の画像が図にあれば、それを使う(増やさない)', () => {
    const lib = libraryFrom(withImage('A', 'img-x', TINY_PNG));
    const doc = createEmptyDocument();
    doc.assets['img-existing'] = TINY_PNG;
    apply(doc, lib, 'keep-both');
    expect(Object.keys(doc.assets)).toEqual(['img-existing']);
    expect(byName(doc, 'A')!.imageId).toBe('img-existing');

    const doc2 = createEmptyDocument();
    apply(doc2, lib, 'keep-both');
    expect(doc2.assets).toEqual({ 'img-x': TINY_PNG });
    expect(byName(doc2, 'A')!.imageId).toBe('img-x');
  });

  it('同じIDで中身の違う画像が図にあれば、ID を振り直して両方残す', () => {
    const lib = libraryFrom(withImage('A', 'img-x', TINY_PNG));
    const doc = createEmptyDocument();
    doc.assets['img-x'] = pngOfWidth(5);
    apply(doc, lib, 'keep-both');
    expect(doc.assets['img-x']).toBe(pngOfWidth(5));
    const id = byName(doc, 'A')!.imageId!;
    expect(id).not.toBe('img-x');
    expect(doc.assets[id]).toBe(TINY_PNG);
  });

  it('画像の枚数の上限を超えるときは、何も変えずに拒否する', () => {
    const lib = libraryFrom(withImage('A', 'img-x', TINY_PNG));
    const doc = createEmptyDocument();
    for (let i = 1; i <= 50; i++) doc.assets[`img-${i}`] = pngOfWidth(i + 1);
    const before = structuredClone(doc);
    expect(apply(doc, lib, 'keep-both')).toEqual({ ok: false, error: 'document-too-large' });
    expect(doc).toEqual(before);
  });

  it('機器の数の上限を超えるときは、何も変えずに拒否する。上限ちょうどなら受け付ける', () => {
    const lib = libraryFrom(docWith([tpl('custom-1', 'A'), tpl('custom-2', 'B')]));
    const full = (n: number) => docWith(Array.from({ length: n }, (_, i) => tpl(`legacy-${i}`, `既存${i}`)));
    const over = full(MAX_TEMPLATES - 1);
    const before = structuredClone(over);
    expect(apply(over, lib, 'keep-both')).toEqual({ ok: false, error: 'too-many-templates' });
    expect(over).toEqual(before);
    const exact = full(MAX_TEMPLATES - 2);
    expect(apply(exact, lib, 'keep-both').ok).toBe(true);
    expect(exact.deviceTemplates).toHaveLength(MAX_TEMPLATES);
  });

  it('失敗したときは、追加するはずだった信号の種類も図に入らない', () => {
    const custom: SignalType = { id: 'SIG-1', label: 'Dante', color: '#123456' };
    const lib = libraryFrom(docWith([tpl('custom-1', 'A', [{ ...lan(), signalType: 'SIG-1' }])], (d) => d.signalTypes.push(custom)));
    const doc = docWith(Array.from({ length: MAX_TEMPLATES }, (_, i) => tpl(`legacy-${i}`, `既存${i}`)));
    const before = structuredClone(doc);
    expect(apply(doc, lib, 'keep-both').ok).toBe(false);
    expect(doc).toEqual(before);
  });

  it('空のライブラリは、何も変えずに成功する', () => {
    const doc = createEmptyDocument();
    const before = structuredClone(doc);
    const r = apply(doc, libraryFrom(createEmptyDocument()), 'keep-both');
    expect(r.libraryImport).toMatchObject({ added: 0, overwritten: 0, unchanged: 0 });
    expect(doc).toEqual(before);
  });
});

describe('previewLibraryImport(取り込み前の確認)', () => {
  it('新しい機器・同じ機器・重複(使用中かどうか)・追加される信号の種類を数える。図は変えない', () => {
    const custom: SignalType = { id: 'SIG-1', label: 'Dante', color: '#123456' };
    const source = docWith(
      [tpl('custom-1', 'same'), tpl('custom-2', 'diff', [lan('a')]), tpl('custom-3', 'busy', [lan('a')]), tpl('custom-4', 'fresh', [{ ...lan(), signalType: 'SIG-1' }])],
      (d) => d.signalTypes.push(custom),
    );
    const lib = libraryFrom(source);
    const doc = docWith([tpl('custom-1', 'same'), tpl('custom-2', 'diff', [lan('b')]), tpl('custom-3', 'busy', [lan('b')])]);
    doc.pages[0].nodes.push({ id: 'n-1', templateId: 'custom-3', label: 'x', model: '', x: 0, y: 0, w: 100, h: 60 });
    const before = structuredClone(doc);
    expect(previewLibraryImport(doc, lib)).toEqual({
      total: 4,
      newCount: 1,
      unchanged: 1,
      conflicts: [
        { name: 'diff', inUse: false },
        { name: 'busy', inUse: true },
      ],
      newSignalTypes: ['Dante'],
      differingSignalTypes: [],
    });
    expect(doc).toEqual(before);
  });
});

describe('元に戻す1回で戻る(ストア経由)', () => {
  it('取り込み(機器・信号の種類・画像の追加)を、1回の元に戻すで全部戻せる', () => {
    const custom: SignalType = { id: 'SIG-1', label: 'Dante', color: '#123456' };
    const lib = libraryFrom(docWith([tpl('custom-1', 'A', [{ ...lan(), signalType: 'SIG-1' }], { imageId: 'img-a' })], (d) => {
      d.signalTypes.push(custom);
      d.assets['img-a'] = TINY_PNG;
    }));
    const store = new DocumentStore(createEmptyDocument());
    const before = structuredClone(store.doc);
    const r = store.apply(importLibrary(lib, 'keep-both'));
    expect(r.ok).toBe(true);
    expect(r.libraryImport!.added).toBe(1);
    expect(store.doc.signalTypes.some((s) => s.label === 'Dante')).toBe(true);
    expect(store.doc.assets['img-a']).toBe(TINY_PNG);
    store.undo();
    expect(store.doc).toEqual(before);
  });
});

describe('監査で見つかった問題の回帰テスト', () => {
  const tplText = (imageId: string) =>
    `{"format":"device-library","version":1,"signalTypes":[{"id":"LAN","label":"LAN","color":"#1a9850"}],"assets":{"${imageId}":"${TINY_PNG}"},"templates":[{"id":"custom-1","name":"A","kind":"generic","shape":"roundRect","imageId":"${imageId}","portGroups":[{"id":"lan","signalType":"LAN","direction":"inout","side":"bottom","count":1,"labelPrefix":"LAN "}]}]}`;

  it('画像のIDに __proto__ を使うファイルは拒否する(取り込むと画像が失われ、保存した図が開けなくなるため)', () => {
    expect(validateLibrary(JSON.parse(tplText('__proto__'))).ok).toBe(false);
    expect(validateLibrary(JSON.parse(tplText('img-ok'))).ok).toBe(true);
  });

  it('図のファイルでも、画像のIDに __proto__ は使えない', () => {
    const doc = createEmptyDocument();
    const raw = JSON.parse(JSON.stringify(doc));
    raw.assets = JSON.parse(`{"__proto__":"${TINY_PNG}"}`);
    expect(validateDocument(raw).ok).toBe(false);
  });

  it('同じ名前・同じ親の信号の種類が複数あるファイルは拒否する。親が違えば同じ名前でも受け付ける', () => {
    const lib = libraryFrom(docWith([tpl('custom-1', 'A')]));
    const dup = validateEdited(lib, (l) => (l.signalTypes as SignalType[]).push({ id: 'SIG-9', label: 'LAN', color: '#000000' }));
    expect(dup.ok).toBe(false);
    const ok = validateEdited(lib, (l) =>
      (l.signalTypes as SignalType[]).push({ id: 'SIG-9', label: 'LAN', color: '#000000', parent: 'LAN' }),
    );
    expect(ok.ok).toBe(true);
  });

  it('両方残すで、ライブラリに「名前 (2)」の機器もあるとき、名前が重ならない', () => {
    const lib = libraryFrom(docWith([tpl('custom-1', 'A', [lan('x', 2)]), tpl('custom-2', 'A (2)', [lan('y', 3)])]));
    const doc = docWith([tpl('custom-1', 'A', [lan('old', 9)])]);
    expect(apply(doc, lib, 'keep-both').ok).toBe(true);
    const names = customs(doc).map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(3);
  });
});
