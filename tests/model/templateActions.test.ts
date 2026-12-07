import { describe, expect, it } from 'vitest';
import { addNodeFromTemplate, addNodesInRow, removeItems, setPortGroups } from '../../src/model/actions';
import { createEmptyDocument } from '../../src/model/defaults';
import { usedAssets } from '../../src/model/imageActions';
import { autoNodeSize } from '../../src/model/nodeSize';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import {
  duplicateTemplate,
  MAX_TEMPLATES,
  MAX_TEMPLATE_KIND_LENGTH,
  MAX_TEMPLATE_MODEL_LENGTH,
  MAX_TEMPLATE_NAME_LENGTH,
  registerTemplate,
  removeTemplate,
  templateUsage,
  updateTemplate,
  updateTemplatePorts,
} from '../../src/model/templateActions';
import type { DeviceTemplate, DiagramDocument, PortGroup } from '../../src/model/types';
import { validateDocument } from '../../src/model/validate';
import { parseDocument, serializeDocument } from '../../src/io/fileIo';
import { DocumentStore } from '../../src/state/store';
import { TINY_PNG } from '../fixtures/tinyImage';

const PAGE_ID = 'page-1';

function speakerTemplate(): DeviceTemplate {
  return presetToTemplate(PRESETS.find((preset) => preset.id === 'speaker')!, 'スピーカー');
}

function documentWithNode(): { doc: DiagramDocument; nodeId: string } {
  const doc = createEmptyDocument();
  const result = addNodeFromTemplate(PAGE_ID, speakerTemplate(), '天井スピーカー', { x: 40, y: 60 })(doc);
  return { doc, nodeId: result.created! };
}

function customTemplate(doc: DiagramDocument): DeviceTemplate {
  return doc.deviceTemplates.find((template) => template.id.startsWith('custom-'))!;
}

describe('registerTemplate', () => {
  it('名称・元テンプレートの種類/形・有効なポート構成・画像・大きさだけを登録し、元の機器は変えない', () => {
    const { doc, nodeId } = documentWithNode();
    const node = doc.pages[0].nodes.find((candidate) => candidate.id === nodeId)!;
    const override: PortGroup[] = [
      { id: 'audio-custom', signalType: 'AUDIO', direction: 'in', side: 'top', count: 3, labelPrefix: 'IN ' },
    ];
    expect(setPortGroups(PAGE_ID, nodeId, override)(doc).ok).toBe(true);
    doc.assets['img-a'] = TINY_PNG;
    node.imageId = 'img-a';
    node.w = 230;
    node.h = 170;
    node.model = '  SP-100  ';
    node.note = '登録しないメモ';
    node.count = 7;
    const before = structuredClone(node);

    expect(registerTemplate(PAGE_ID, nodeId, '  天井スピーカー登録  ')(doc).ok).toBe(true);

    // 型番は前後の空白を除いて既定値として登録する。台数・メモは機器ごとの値なので登録しない
    expect(customTemplate(doc)).toEqual({
      id: 'custom-1',
      name: '天井スピーカー登録',
      kind: 'speaker',
      model: 'SP-100',
      shape: 'roundRect',
      portGroups: override,
      imageId: 'img-a',
      size: { w: 230, h: 170 },
    });
    expect(node).toEqual(before);
    expect(customTemplate(doc).portGroups).not.toBe(node.portGroupsOverride);
  });

  it('重複名には (2) から最初に空いている番号を付ける', () => {
    const { doc, nodeId } = documentWithNode();
    registerTemplate(PAGE_ID, nodeId, '機器')(doc);
    registerTemplate(PAGE_ID, nodeId, '機器')(doc);
    doc.deviceTemplates.push({ ...structuredClone(customTemplate(doc)), id: 'custom-99', name: '機器 (4)' });
    registerTemplate(PAGE_ID, nodeId, '機器')(doc);
    registerTemplate(PAGE_ID, nodeId, '機器')(doc);
    expect(doc.deviceTemplates.filter((template) => template.id.startsWith('custom-')).map((template) => template.name)).toEqual([
      '機器',
      '機器 (2)',
      '機器 (4)',
      '機器 (3)',
      '機器 (5)',
    ]);
  });

  it('空・100文字超の名前を拒否し、100文字は受け付ける', () => {
    const { doc, nodeId } = documentWithNode();
    const before = structuredClone(doc);
    expect(registerTemplate(PAGE_ID, nodeId, '   ')(doc)).toEqual({ ok: false, error: 'invalid-value' });
    expect(registerTemplate(PAGE_ID, nodeId, 'x'.repeat(MAX_TEMPLATE_NAME_LENGTH + 1))(doc)).toEqual({ ok: false, error: 'invalid-value' });
    expect(doc).toEqual(before);
    expect(registerTemplate(PAGE_ID, nodeId, 'x'.repeat(MAX_TEMPLATE_NAME_LENGTH))(doc).ok).toBe(true);
  });

  it('100文字の名前が重複しても、自動の番号を含めて100文字以内に収める', () => {
    const { doc, nodeId } = documentWithNode();
    const name = 'x'.repeat(MAX_TEMPLATE_NAME_LENGTH);
    registerTemplate(PAGE_ID, nodeId, name)(doc);
    registerTemplate(PAGE_ID, nodeId, name)(doc);
    const names = doc.deviceTemplates.filter((template) => template.id.startsWith('custom-')).map((template) => template.name);
    expect(names[1]).toBe(`${'x'.repeat(MAX_TEMPLATE_NAME_LENGTH - 4)} (2)`);
    expect(names[1]).toHaveLength(MAX_TEMPLATE_NAME_LENGTH);
  });

  it('全テンプレート数が上限なら拒否する', () => {
    const { doc, nodeId } = documentWithNode();
    while (doc.deviceTemplates.length < MAX_TEMPLATES) {
      const n = doc.deviceTemplates.length;
      doc.deviceTemplates.push({ id: `custom-fill-${n}`, name: `F${n}`, kind: 'generic', shape: 'rect', portGroups: [] });
    }
    expect(registerTemplate(PAGE_ID, nodeId, '上限超過')(doc)).toEqual({ ok: false, error: 'too-many-templates' });
    expect(doc.deviceTemplates).toHaveLength(MAX_TEMPLATES);
  });

  it('ページ・機器・元テンプレート・画像参照が不正なら拒否する', () => {
    const { doc, nodeId } = documentWithNode();
    expect(registerTemplate('missing', nodeId, 'X')(doc).error).toBe('unknown-page');
    expect(registerTemplate(PAGE_ID, 'missing', 'X')(doc).error).toBe('unknown-node');
    doc.pages[0].nodes[0].templateId = 'missing';
    expect(registerTemplate(PAGE_ID, nodeId, 'X')(doc).error).toBe('unknown-template');
    doc.pages[0].nodes[0].templateId = speakerTemplate().id;
    doc.pages[0].nodes[0].imageId = 'missing';
    expect(registerTemplate(PAGE_ID, nodeId, 'X')(doc).error).toBe('invalid-value');
  });

  it('ストアでは登録が1回の履歴になり、Undo 1回で戻る', () => {
    const { doc, nodeId } = documentWithNode();
    const store = new DocumentStore(doc);
    expect(store.apply(registerTemplate(PAGE_ID, nodeId, '登録')).ok).toBe(true);
    expect(store.doc.deviceTemplates.some((template) => template.id.startsWith('custom-'))).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.doc.deviceTemplates.some((template) => template.id.startsWith('custom-'))).toBe(false);
  });
});

describe('登録テンプレートから置く', () => {
  function registered(): { doc: DiagramDocument; template: DeviceTemplate } {
    const { doc, nodeId } = documentWithNode();
    const node = doc.pages[0].nodes[0];
    doc.assets['img-a'] = TINY_PNG;
    node.imageId = 'img-a';
    node.w = 240;
    node.h = 160;
    node.portGroupsOverride = [{ id: 'custom-port', signalType: 'AUDIO', direction: 'out', side: 'right', count: 2, labelPrefix: 'OUT ' }];
    registerTemplate(PAGE_ID, nodeId, '登録スピーカー')(doc);
    return { doc, template: customTemplate(doc) };
  }

  it('クリック/ドラッグ相当の1台追加で、登録名・画像・大きさ・ポート構成を使う', () => {
    const { doc, template } = registered();
    const result = addNodeFromTemplate(PAGE_ID, template, template.name, { x: 400, y: 300 })(doc);
    const placed = doc.pages[0].nodes.find((node) => node.id === result.created)!;
    expect(placed).toMatchObject({ label: '登録スピーカー', model: '', w: 240, h: 160, imageId: 'img-a' });
    expect(doc.deviceTemplates.find((candidate) => candidate.id === placed.templateId)!.portGroups).toEqual(template.portGroups);
  });

  it('Shift+ドロップ相当の一列配置でも、全台が登録画像と大きさを使う', () => {
    const { doc, template } = registered();
    const before = new Set(doc.pages[0].nodes.map((node) => node.id));
    const result = addNodesInRow(PAGE_ID, template, template.name, { count: 3, direction: 'horizontal', gap: 10 }, { x: 300, y: 200 })(doc);
    expect(result.ok).toBe(true);
    const placed = doc.pages[0].nodes.filter((node) => !before.has(node.id));
    expect(placed).toHaveLength(3);
    expect(placed.every((node) => node.w === 240 && node.h === 160 && node.imageId === 'img-a')).toBe(true);
  });

  it('size/imageId のない標準テンプレートは、自動サイズ(高さは標準の60以上)で画像なし', () => {
    const doc = createEmptyDocument();
    const template = speakerTemplate();
    const auto = autoNodeSize({ groups: template.portGroups, label: template.name, model: '', grid: doc.grid.size });
    const result = addNodeFromTemplate(PAGE_ID, template, template.name)(doc);
    const placed = doc.pages[0].nodes.find((node) => node.id === result.created)!;
    // 新しく置く機器の高さは、最小(50)より少し大きい標準の60(ポートが多くて最小がそれ以上なら、その高さ)
    expect({ w: placed.w, h: placed.h }).toEqual({ w: auto.w, h: Math.max(auto.h, 60) });
    expect(placed.h).toBeGreaterThanOrEqual(60);
    expect(placed.imageId).toBeUndefined();
  });
});

describe('removeTemplate', () => {
  it('使用中は拒否し、機器を削除した後は削除できる。Undo で登録が戻る', () => {
    const { doc, nodeId } = documentWithNode();
    registerTemplate(PAGE_ID, nodeId, '登録')(doc);
    const template = customTemplate(doc);
    const placed = addNodeFromTemplate(PAGE_ID, template, template.name)(doc).created!;
    const store = new DocumentStore(doc);

    expect(store.apply(removeTemplate(template.id))).toEqual({ ok: false, error: 'template-in-use' });
    expect(store.doc.deviceTemplates.some((candidate) => candidate.id === template.id)).toBe(true);
    expect(store.apply(removeItems(PAGE_ID, { nodeIds: [placed] })).ok).toBe(true);
    expect(store.apply(removeTemplate(template.id)).ok).toBe(true);
    expect(store.doc.deviceTemplates.some((candidate) => candidate.id === template.id)).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.doc.deviceTemplates.some((candidate) => candidate.id === template.id)).toBe(true);
  });

  it('使用中の参照は全ページを調べる', () => {
    const { doc, nodeId } = documentWithNode();
    registerTemplate(PAGE_ID, nodeId, '登録')(doc);
    const template = customTemplate(doc);
    doc.pages.push({ id: 'page-2', name: 'Page 2', size: { w: 1280, h: 720 }, nodes: [], edges: [], groups: [] });
    addNodeFromTemplate('page-2', template, template.name)(doc);
    expect(removeTemplate(template.id)(doc)).toEqual({ ok: false, error: 'template-in-use' });
  });

  it('標準テンプレートと存在しないIDは削除しない', () => {
    const { doc } = documentWithNode();
    const before = structuredClone(doc.deviceTemplates);
    expect(removeTemplate(speakerTemplate().id)(doc)).toEqual({ ok: false, error: 'unknown-template' });
    expect(removeTemplate('custom-missing')(doc)).toEqual({ ok: false, error: 'unknown-template' });
    expect(doc.deviceTemplates).toEqual(before);
  });

  it('未使用登録を削除して保存した図は、再読込時の検証に通る', () => {
    const { doc, nodeId } = documentWithNode();
    registerTemplate(PAGE_ID, nodeId, '登録')(doc);
    expect(removeTemplate(customTemplate(doc).id)(doc).ok).toBe(true);
    expect(validateDocument(doc).ok).toBe(true);
    expect(parseDocument(serializeDocument(doc)).ok).toBe(true);
  });
});

describe('登録画像の保持', () => {
  it('機器が参照していなくても、登録テンプレートの画像は使用中として保存する', () => {
    const doc = createEmptyDocument();
    doc.assets['img-a'] = TINY_PNG;
    doc.deviceTemplates.push({ id: 'custom-1', name: '画像登録', kind: 'generic', shape: 'rect', portGroups: [], imageId: 'img-a', size: { w: 120, h: 80 } });
    expect(usedAssets(doc)).toEqual({ 'img-a': TINY_PNG });
    expect(JSON.parse(serializeDocument(doc)).assets).toEqual({ 'img-a': TINY_PNG });
  });

  it('ストアの操作時整理でも、登録テンプレートだけが参照する画像を消さない', () => {
    const doc = createEmptyDocument();
    doc.assets['img-a'] = TINY_PNG;
    doc.deviceTemplates.push({ id: 'custom-1', name: '画像登録', kind: 'generic', shape: 'rect', portGroups: [], imageId: 'img-a', size: { w: 120, h: 80 } });
    const store = new DocumentStore(doc);
    expect(store.apply((draft) => {
      draft.language = 'en';
      return { ok: true };
    }).ok).toBe(true);
    expect(store.doc.assets).toEqual({ 'img-a': TINY_PNG });
  });
});

/** 登録機器を1つ作り(未使用の状態)、その図とIDを返す */
function documentWithRegistered(): { doc: DiagramDocument; id: string } {
  const { doc, nodeId } = documentWithNode();
  registerTemplate(PAGE_ID, nodeId, '登録A')(doc);
  // 置いた機器を消して、登録機器を未使用にする
  expect(removeItems(PAGE_ID, { nodeIds: [nodeId] })(doc).ok).toBe(true);
  return { doc, id: customTemplate(doc).id };
}

const groupsB = (): PortGroup[] => [
  { id: 'lan', signalType: 'LAN', direction: 'inout', side: 'bottom', count: 2, labelPrefix: 'LAN ' },
  { id: 'in', signalType: 'AUDIO', direction: 'in', side: 'left', count: 4, labelPrefix: 'IN ' },
];

describe('型番を持つ登録機器を置く', () => {
  it('置いた機器の型番に、登録機器の型番が入る。型番がなければ空', () => {
    const { doc, nodeId } = documentWithNode();
    doc.pages[0].nodes.find((n) => n.id === nodeId)!.model = 'M-1';
    registerTemplate(PAGE_ID, nodeId, '登録')(doc);
    const placed = addNodeFromTemplate(PAGE_ID, customTemplate(doc), '新しい機器')(doc).created!;
    expect(doc.pages[0].nodes.find((n) => n.id === placed)!.model).toBe('M-1');

    const plain = documentWithNode();
    registerTemplate(PAGE_ID, plain.nodeId, '型番なし')(plain.doc);
    expect(customTemplate(plain.doc)).not.toHaveProperty('model');
    const placed2 = addNodeFromTemplate(PAGE_ID, customTemplate(plain.doc), 'x')(plain.doc).created!;
    expect(plain.doc.pages[0].nodes.find((n) => n.id === placed2)!.model).toBe('');
  });

  it('型番つきの登録機器を保存して読み込んでも型番が残り、型番が文字列でないファイルは拒否する', () => {
    const { doc, nodeId } = documentWithNode();
    doc.pages[0].nodes[0].model = 'M-2';
    registerTemplate(PAGE_ID, nodeId, '登録')(doc);
    const parsed = parseDocument(serializeDocument(doc));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.deviceTemplates.find((x) => x.id === 'custom-1')!.model).toBe('M-2');

    const bad = JSON.parse(serializeDocument(doc));
    bad.deviceTemplates.find((x: DeviceTemplate) => x.id === 'custom-1').model = 5;
    expect(validateDocument(bad).ok).toBe(false);
  });
});

describe('templateUsage', () => {
  it('置いた機器の数と、台数ぶんを含めた合計を数える', () => {
    const { doc, id } = documentWithRegistered();
    expect(templateUsage(doc, id)).toEqual({ nodes: 0, units: 0 });
    const a = addNodeFromTemplate(PAGE_ID, customTemplate(doc), 'a')(doc).created!;
    addNodeFromTemplate(PAGE_ID, customTemplate(doc), 'b')(doc);
    doc.pages[0].nodes.find((n) => n.id === a)!.count = 3;
    expect(templateUsage(doc, id)).toEqual({ nodes: 2, units: 4 });
  });
});

describe('updateTemplate', () => {
  it('名前・種別・型番・画像・大きさを変えられ、空の型番・null の画像・大きさは項目ごと外す。使用中でも変えられる', () => {
    const { doc, id } = documentWithRegistered();
    addNodeFromTemplate(PAGE_ID, customTemplate(doc), '使用中')(doc);
    doc.assets['img-a'] = TINY_PNG;

    const result = updateTemplate(id, { name: ' 新しい名前 ', kind: 'amp', model: 'X-1', imageId: 'img-a', size: { w: 200, h: 100 } })(doc);
    expect(result.ok).toBe(true);
    expect(customTemplate(doc)).toMatchObject({ name: '新しい名前', kind: 'amp', model: 'X-1', imageId: 'img-a', size: { w: 200, h: 100 } });

    expect(updateTemplate(id, { model: '', imageId: null, size: null })(doc).ok).toBe(true);
    const after = customTemplate(doc);
    expect(after).not.toHaveProperty('model');
    expect(after).not.toHaveProperty('imageId');
    expect(after).not.toHaveProperty('size');
  });

  it('すでに置いた機器の画像・大きさ・型番・名前は変わらない', () => {
    const { doc, id } = documentWithRegistered();
    const placed = addNodeFromTemplate(PAGE_ID, customTemplate(doc), '置いた機器')(doc).created!;
    const before = structuredClone(doc.pages[0].nodes.find((n) => n.id === placed)!);
    doc.assets['img-a'] = TINY_PNG;
    updateTemplate(id, { name: '別名', model: 'Z', imageId: 'img-a', size: { w: 999, h: 999 } })(doc);
    expect(doc.pages[0].nodes.find((n) => n.id === placed)).toEqual(before);
  });

  it('他の登録名と重なる名前には番号を付け、自分の名前のままなら番号を付けない', () => {
    const { doc, nodeId } = documentWithNode();
    registerTemplate(PAGE_ID, nodeId, '登録A')(doc);
    registerTemplate(PAGE_ID, nodeId, '登録B')(doc);
    const [a, b] = doc.deviceTemplates.filter((x) => x.id.startsWith('custom-'));
    expect(updateTemplate(b.id, { name: '登録A' })(doc).ok).toBe(true);
    expect(doc.deviceTemplates.find((x) => x.id === b.id)!.name).toBe('登録A (2)');
    expect(updateTemplate(a.id, { name: '登録A' })(doc).ok).toBe(true);
    expect(doc.deviceTemplates.find((x) => x.id === a.id)!.name).toBe('登録A');
  });

  it('不正な値は拒否し、何も変えない(名前・種別・型番の長さ、存在しない画像、大きさの範囲)', () => {
    const { doc, id } = documentWithRegistered();
    const before = structuredClone(doc);
    const bads = [
      { name: '   ' },
      { name: 'x'.repeat(MAX_TEMPLATE_NAME_LENGTH + 1) },
      { kind: '  ' },
      { kind: 'k'.repeat(MAX_TEMPLATE_KIND_LENGTH + 1) },
      { model: 'm'.repeat(MAX_TEMPLATE_MODEL_LENGTH + 1) },
      { imageId: 'no-such-image' },
      { size: { w: 0, h: 10 } },
      { size: { w: 10, h: 4001 } },
      { size: { w: 1.5, h: 10 } },
    ];
    for (const patch of bads) expect(updateTemplate(id, patch)(doc), JSON.stringify(patch)).toEqual({ ok: false, error: 'invalid-value' });
    // 1項目が不正なら、同時に指定した正しい項目も反映しない
    expect(updateTemplate(id, { name: '反映されない', kind: '  ' })(doc).ok).toBe(false);
    expect(doc).toEqual(before);
  });

  it('境界値(名前・型番の上限ちょうど、大きさ1と4000)は受け付ける', () => {
    const { doc, id } = documentWithRegistered();
    const r = updateTemplate(id, { name: 'n'.repeat(MAX_TEMPLATE_NAME_LENGTH), model: 'm'.repeat(MAX_TEMPLATE_MODEL_LENGTH), size: { w: 1, h: 4000 } })(doc);
    expect(r.ok).toBe(true);
  });

  it('標準機器・旧来のテンプレート・不明なIDは対象外', () => {
    const { doc } = documentWithNode(); // 標準機器 preset-speaker が図に入っている
    doc.deviceTemplates.push({ id: 'legacy', name: '旧来', kind: 'generic', shape: 'roundRect', portGroups: [] });
    for (const id of ['preset-speaker', 'legacy', 'nothing']) {
      expect(updateTemplate(id, { name: 'x' })(doc)).toEqual({ ok: false, error: 'unknown-template' });
      expect(updateTemplatePorts(id, [])(doc)).toEqual({ ok: false, error: 'unknown-template' });
      expect(duplicateTemplate(id)(doc)).toEqual({ ok: false, error: 'unknown-template' });
    }
  });
});

describe('updateTemplatePorts', () => {
  it('未使用の登録機器のポート構成を置き換え、渡した配列とは別の複製を持つ', () => {
    const { doc, id } = documentWithRegistered();
    const groups = groupsB();
    expect(updateTemplatePorts(id, groups)(doc).ok).toBe(true);
    expect(customTemplate(doc).portGroups).toEqual(groupsB());
    groups[0].count = 99;
    expect(customTemplate(doc).portGroups[0].count).toBe(2);
  });

  it('1台でも置いてあれば拒否する。複製すれば編集できる', () => {
    const { doc, id } = documentWithRegistered();
    addNodeFromTemplate(PAGE_ID, customTemplate(doc), '使用中')(doc);
    const before = structuredClone(doc);
    expect(updateTemplatePorts(id, groupsB())(doc)).toEqual({ ok: false, error: 'template-in-use' });
    expect(doc).toEqual(before);

    const copy = duplicateTemplate(id)(doc).created!;
    expect(updateTemplatePorts(copy, groupsB())(doc).ok).toBe(true);
  });

  it('不正なポート構成は拒否し、何も変えない(未定義の信号・ID重複・負の数・小数・上限超え・不正な辺)', () => {
    const { doc, id } = documentWithRegistered();
    const before = structuredClone(doc);
    const base = groupsB()[0];
    const bads: PortGroup[][] = [
      [{ ...base, signalType: 'NO-SUCH' }],
      [base, { ...base }],
      [{ ...base, count: -1 }],
      [{ ...base, count: 1.5 }],
      [{ ...base, count: 5001 }],
      [{ ...base, side: 'middle' as never }],
    ];
    for (const groups of bads) expect(updateTemplatePorts(id, groups)(doc), JSON.stringify(groups)).toEqual({ ok: false, error: 'invalid-port-groups' });
    expect(doc).toEqual(before);
  });

  it('ポートなし(空の配列)は受け付ける', () => {
    const { doc, id } = documentWithRegistered();
    expect(updateTemplatePorts(id, [])(doc).ok).toBe(true);
    expect(customTemplate(doc).portGroups).toEqual([]);
  });
});

describe('duplicateTemplate', () => {
  it('新しい custom-* を作り、全項目を複製する。画像は共有して assets は増えず、元は変わらない', () => {
    const { doc, nodeId } = documentWithNode();
    doc.assets['img-a'] = TINY_PNG;
    const node = doc.pages[0].nodes.find((n) => n.id === nodeId)!;
    node.imageId = 'img-a';
    node.model = 'M-9';
    registerTemplate(PAGE_ID, nodeId, '登録A')(doc);
    const src = structuredClone(customTemplate(doc));
    const assetsBefore = Object.keys(doc.assets);

    const r = duplicateTemplate(src.id)(doc);
    expect(r.ok).toBe(true);
    const copy = doc.deviceTemplates.find((x) => x.id === r.created)!;
    expect(copy.id).toBe('custom-2');
    expect(copy).toEqual({ ...src, id: 'custom-2', name: '登録A (2)' });
    expect(Object.keys(doc.assets)).toEqual(assetsBefore);
    expect(doc.deviceTemplates.find((x) => x.id === src.id)).toEqual(src);
  });

  it('複製の複製は番号が進み、複製を編集しても元に影響しない', () => {
    const { doc, id } = documentWithRegistered();
    const c1 = duplicateTemplate(id)(doc).created!;
    duplicateTemplate(id)(doc);
    const names = doc.deviceTemplates.filter((x) => x.id.startsWith('custom-')).map((x) => x.name);
    expect(names).toEqual(['登録A', '登録A (2)', '登録A (3)']);
    updateTemplatePorts(c1, groupsB())(doc);
    expect(doc.deviceTemplates.find((x) => x.id === id)!.portGroups).not.toEqual(groupsB());
  });

  it('上限に達していれば、何も追加せずに拒否する', () => {
    const { doc, id } = documentWithRegistered();
    while (doc.deviceTemplates.length < MAX_TEMPLATES) {
      doc.deviceTemplates.push({ id: `legacy-${doc.deviceTemplates.length}`, name: 'x', kind: 'generic', shape: 'roundRect', portGroups: [] });
    }
    expect(duplicateTemplate(id)(doc)).toEqual({ ok: false, error: 'too-many-templates' });
    expect(doc.deviceTemplates).toHaveLength(MAX_TEMPLATES);
  });
});

describe('元に戻す1回で戻る(ストア経由)', () => {
  it('編集・ポート変更・複製を、それぞれ1回の元に戻すで戻せる', () => {
    const { doc, id } = documentWithRegistered();
    const store = new DocumentStore(doc);
    const find = () => store.doc.deviceTemplates.find((x) => x.id === id)!;
    expect(store.apply(updateTemplate(id, { name: '変更後' })).ok).toBe(true);
    expect(find().name).toBe('変更後');
    store.undo();
    expect(find().name).toBe('登録A');

    expect(store.apply(updateTemplatePorts(id, groupsB())).ok).toBe(true);
    store.undo();
    expect(find().portGroups).not.toEqual(groupsB());

    const count = store.doc.deviceTemplates.length;
    expect(store.apply(duplicateTemplate(id)).ok).toBe(true);
    store.undo();
    expect(store.doc.deviceTemplates).toHaveLength(count);
  });
});
