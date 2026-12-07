import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_BYTES, serializeDocument } from '../../src/io/fileIo';
import { MAX_LIBRARY_BYTES, parseLibrary, serializeLibrary } from '../../src/io/libraryIo';
import { createEmptyDocument } from '../../src/model/defaults';
import { importLibrary } from '../../src/model/deviceLibrary';
import type { DeviceTemplate, DiagramDocument } from '../../src/model/types';
import { TINY_PNG } from '../fixtures/tinyImage';

function sourceDoc(): DiagramDocument {
  const doc = createEmptyDocument();
  const t: DeviceTemplate = {
    id: 'custom-1',
    name: 'テスト機器',
    kind: 'dsp',
    model: 'T-1',
    shape: 'roundRect',
    imageId: 'img-a',
    size: { w: 200, h: 100 },
    portGroups: [{ id: 'lan', signalType: 'LAN', direction: 'inout', side: 'bottom', count: 2, labelPrefix: 'LAN ' }],
  };
  doc.deviceTemplates.push(t);
  doc.assets['img-a'] = TINY_PNG;
  return doc;
}

describe('serializeLibrary / parseLibrary', () => {
  it('書き出して読み込むと、機器・信号の種類・画像が同じに戻り、取り込める(往復)', () => {
    const text = serializeLibrary(sourceDoc());
    const parsed = parseLibrary(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.library.templates).toHaveLength(1);
    expect(parsed.library.assets).toEqual({ 'img-a': TINY_PNG });
    const target = createEmptyDocument();
    expect(importLibrary(parsed.library, 'keep-both')(target).ok).toBe(true);
    expect(target.deviceTemplates[0]).toMatchObject({ name: 'テスト機器', kind: 'dsp', model: 'T-1', size: { w: 200, h: 100 } });
    expect(target.assets['img-a']).toBe(TINY_PNG);
  });

  it('書き出しの文字列は、形式名と版を持つ。登録機器がなければ機器は空', () => {
    expect(JSON.parse(serializeLibrary(sourceDoc()))).toMatchObject({ format: 'device-library', version: 1 });
    expect(JSON.parse(serializeLibrary(createEmptyDocument())).templates).toEqual([]);
  });

  it('壊れたJSON・空の文字列・別の形式は、例外にせず理由を返す(図のファイルには案内する)', () => {
    for (const text of ['', '{', 'null', '[]', '"x"', '123']) {
      const r = parseLibrary(text);
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
    }
    const asDocument = parseLibrary(serializeDocument(createEmptyDocument()));
    expect(!asDocument.ok && asDocument.errors[0]).toContain('図のファイル');
  });

  it('内容が不正なら、検証の理由を返す', () => {
    const raw = JSON.parse(serializeLibrary(sourceDoc()));
    raw.templates[0].portGroups[0].signalType = 'NO-SUCH';
    const r = parseLibrary(JSON.stringify(raw));
    expect(r.ok).toBe(false);
  });

  it('読み込みの上限は、図のファイルと同じ', () => {
    expect(MAX_LIBRARY_BYTES).toBe(MAX_DOCUMENT_BYTES);
  });
});
