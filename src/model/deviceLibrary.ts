import type { Action } from './actions';
import { createEmptyDocument, DEFAULT_SIGNAL_TYPES } from './defaults';
import { uniqueId } from './ids';
import { assetsIssue } from './images';
import { lineStyleOf } from './lineStyle';
import {
  isCustomTemplateId,
  MAX_TEMPLATE_KIND_LENGTH,
  MAX_TEMPLATE_MODEL_LENGTH,
  MAX_TEMPLATE_NAME_LENGTH,
  MAX_TEMPLATES,
  templateUsage,
  uniqueRegistrationName,
} from './templateActions';
import type { DeviceTemplate, DiagramDocument, PortGroup, SignalType } from './types';
import { DOCUMENT_FORMAT } from './types';
import { validateDocument } from './validate';

// 機器ライブラリ: 登録した機器(custom-*)を、営業同士でファイル共有するための形式と、取り込みの処理。
// 責任: ライブラリの組み立て・検証・取り込みの分析と適用(どれも純粋な処理)。対象外: ファイルの読み書き(io/libraryIo)と画面。
// 取り込みでは、ライブラリ内のIDは使わない。IDは図ごとに振られた連番で、別の図の同じ番号は別の機器だから。
// 同じ機器かどうかは「登録名」で見る(登録名は図の中で重ならない)。

export const LIBRARY_FORMAT = 'device-library';
export const LIBRARY_VERSION = 1;

/** ライブラリが持てる信号の種類の数の上限(巨大なファイルで、検証や取り込みが固まらないように) */
export const MAX_LIBRARY_SIGNAL_TYPES = 100;

export interface DeviceLibrary {
  format: typeof LIBRARY_FORMAT;
  version: number;
  templates: DeviceTemplate[];
  /** templates が使っている信号の種類(親も含む) */
  signalTypes: SignalType[];
  /** templates が使っている画像だけ */
  assets: Record<string, string>;
}

// ---------------------------------------------------------------------------
// 項目の複製。書き出し・検証後の整形・取り込みで共通にし、将来の項目(価格など)は、ここ1か所に足す。

function copyGroup(g: PortGroup): PortGroup {
  return {
    id: g.id,
    signalType: g.signalType,
    direction: g.direction,
    side: g.side,
    count: g.count,
    labelPrefix: g.labelPrefix,
    ...(g.startNumber !== undefined ? { startNumber: g.startNumber } : {}),
    ...(g.multi !== undefined ? { multi: g.multi } : {}),
    ...(g.connector ? { connector: g.connector } : {}),
  };
}

/** 登録機器を、ライブラリの項目だけに絞って複製する(知らない項目は持ち込まない) */
function copyTemplate(t: DeviceTemplate): DeviceTemplate {
  const model = t.model?.trim();
  return {
    id: t.id,
    name: t.name.trim(),
    kind: t.kind.trim(),
    ...(model ? { model } : {}),
    shape: t.shape,
    ...(t.iconRef !== undefined ? { iconRef: t.iconRef } : {}),
    ...(t.imageId !== undefined ? { imageId: t.imageId } : {}),
    ...(t.size ? { size: { w: t.size.w, h: t.size.h } } : {}),
    portGroups: t.portGroups.map(copyGroup),
  };
}

function copySignal(s: SignalType): SignalType {
  return {
    id: s.id,
    label: s.label,
    color: s.color,
    ...(s.parent !== undefined ? { parent: s.parent } : {}),
    ...(s.lineStyle !== undefined ? { lineStyle: s.lineStyle } : {}),
  };
}

// ---------------------------------------------------------------------------
// 書き出し

/** 図の登録機器(custom-*)を全部、ライブラリにする。標準機器と旧来のテンプレートは含めない */
export function buildLibrary(doc: DiagramDocument): DeviceLibrary {
  const templates = doc.deviceTemplates.filter((t) => isCustomTemplateId(t.id)).map(copyTemplate);
  const usedSignals = new Set<string>();
  for (const t of templates) for (const g of t.portGroups) usedSignals.add(g.signalType);
  // 親の種類も一緒に入れる(取り込み先で、親子の関係を再現できるように)
  for (const s of doc.signalTypes) if (usedSignals.has(s.id) && s.parent !== undefined) usedSignals.add(s.parent);
  const signalTypes = doc.signalTypes.filter((s) => usedSignals.has(s.id)).map(copySignal);
  const assets: Record<string, string> = {};
  for (const t of templates) if (t.imageId !== undefined && typeof doc.assets?.[t.imageId] === 'string') assets[t.imageId] = doc.assets[t.imageId];
  return { format: LIBRARY_FORMAT, version: LIBRARY_VERSION, templates, signalTypes, assets };
}

// ---------------------------------------------------------------------------
// 検証

export type LibraryParseResult = { ok: true; library: DeviceLibrary } | { ok: false; errors: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 読み込んだデータがライブラリとして正しいかを調べ、正しければ整形した複製を返す。他人のファイルなので、
 * 図の読み込み(validateDocument)と同じ検査を通す: ライブラリを図の形に包んで、その検査にかける。
 */
export function validateLibrary(data: unknown): LibraryParseResult {
  if (!isRecord(data)) return { ok: false, errors: ['機器ライブラリのファイルではありません'] };
  const errors: string[] = [];
  if (data.format !== LIBRARY_FORMAT) {
    errors.push(
      data.format === DOCUMENT_FORMAT
        ? 'これは図のファイルです。機器ライブラリのファイルを選んでください'
        : `機器ライブラリのファイルではありません: format = ${String(data.format)}(期待: ${LIBRARY_FORMAT})`,
    );
  }
  if (data.version !== LIBRARY_VERSION) errors.push(`未対応のバージョンです: ${String(data.version)}(対応: ${LIBRARY_VERSION})`);
  if (!Array.isArray(data.templates)) errors.push('templates は配列である必要があります');
  if (!Array.isArray(data.signalTypes)) errors.push('signalTypes は配列である必要があります');
  if (data.assets !== undefined && !isRecord(data.assets)) errors.push('assets はオブジェクトである必要があります');
  if (errors.length > 0) return { ok: false, errors };

  const rawTemplates = data.templates as unknown[];
  const rawSignals = data.signalTypes as unknown[];
  // 件数の上限は、中身を走査する検査より先に見る(巨大な配列で、検証自体が固まらないように)
  if (rawTemplates.length > MAX_TEMPLATES) return { ok: false, errors: [`機器は${MAX_TEMPLATES}件までです`] };
  if (rawSignals.length > MAX_LIBRARY_SIGNAL_TYPES) return { ok: false, errors: [`信号の種類は${MAX_LIBRARY_SIGNAL_TYPES}件までです`] };

  // 図の読み込みと同じ検査(ポート構成・信号種別の参照・画像の形式と枚数と大きさ・サイズの範囲)を通す
  const wrapper = createEmptyDocument();
  wrapper.signalTypes = rawSignals as SignalType[];
  wrapper.deviceTemplates = rawTemplates as DeviceTemplate[];
  wrapper.assets = (data.assets ?? {}) as Record<string, string>;
  const checked = validateDocument(JSON.parse(JSON.stringify(wrapper)));
  if (!checked.ok) return { ok: false, errors: checked.errors };

  const templates = rawTemplates as DeviceTemplate[];
  const names = new Set<string>();
  for (const [i, t] of templates.entries()) {
    const w = `templates[${i}]`;
    if (!isCustomTemplateId(t.id)) errors.push(`${w}: id は custom- で始まる必要があります: ${t.id}`);
    const name = t.name.trim();
    if (name.length === 0 || name.length > MAX_TEMPLATE_NAME_LENGTH) errors.push(`${w}: 名前は1〜${MAX_TEMPLATE_NAME_LENGTH}文字である必要があります`);
    if (names.has(name)) errors.push(`${w}: 同じ名前の機器が複数あります: ${name}`);
    names.add(name);
    const kind = t.kind.trim();
    if (kind.length === 0 || kind.length > MAX_TEMPLATE_KIND_LENGTH) errors.push(`${w}: kind は1〜${MAX_TEMPLATE_KIND_LENGTH}文字である必要があります`);
    if (t.model !== undefined && (typeof t.model !== 'string' || t.model.trim().length > MAX_TEMPLATE_MODEL_LENGTH)) {
      errors.push(`${w}: model は${MAX_TEMPLATE_MODEL_LENGTH}文字までの文字列である必要があります`);
    }
  }
  const signalKeys = new Set<string>();
  for (const [i, s] of (rawSignals as SignalType[]).entries()) {
    if (s.label.trim().length === 0 || s.label.length > MAX_TEMPLATE_NAME_LENGTH) errors.push(`signalTypes[${i}]: 名前は1〜${MAX_TEMPLATE_NAME_LENGTH}文字である必要があります`);
    // 取り込みは名前(と親の名前)で照合するので、同じ名前・同じ親の種類が複数あると、どれに対応づけるか決まらない
    const parentLabel = s.parent !== undefined ? ((rawSignals as SignalType[]).find((p) => p.id === s.parent)?.label ?? '') : '';
    const key = signalKey(s.label, parentLabel);
    if (signalKeys.has(key)) errors.push(`signalTypes[${i}]: 同じ名前・同じ親の信号の種類が複数あります: ${s.label}`);
    signalKeys.add(key);
  }
  if (errors.length > 0) return { ok: false, errors };

  // 使われていない画像は持ち込まない
  const used = new Set(templates.map((t) => t.imageId).filter((id): id is string => id !== undefined));
  const assets: Record<string, string> = {};
  for (const [id, uri] of Object.entries(wrapper.assets)) if (used.has(id)) assets[id] = uri;
  return {
    ok: true,
    library: {
      format: LIBRARY_FORMAT,
      version: LIBRARY_VERSION,
      templates: templates.map(copyTemplate),
      signalTypes: (rawSignals as SignalType[]).map(copySignal),
      assets,
    },
  };
}

// ---------------------------------------------------------------------------
// 取り込みの分析

/** 重複(同じ登録名の機器が図にある)のときの扱い */
export type ConflictMode = 'overwrite' | 'skip' | 'keep-both';

export interface LibraryImportSummary {
  /** 新しく追加した機器の数(「両方残す」で別名にしたものを含む) */
  added: number;
  /** 上書きした機器の数 */
  overwritten: number;
  /** 図にある機器と中身が同じで、何もしなかった数 */
  unchanged: number;
  /** 選択により取り込まなかった機器(スキップ) */
  skipped: string[];
  /** 上書きしたかったが、図に置いてあるため取り込まなかった機器 */
  skippedInUse: string[];
  /** 新しく追加した信号の種類の名前 */
  newSignalTypes: string[];
  /** 図にある同名の種類に寄せたが、色や線の種類がライブラリと違う種類の名前 */
  differingSignalTypes: string[];
}

export interface LibraryConflict {
  name: string;
  /** 図に置いてあり、上書きできない */
  inUse: boolean;
}

export interface LibraryImportPreview {
  total: number;
  /** 図にない新しい機器の数 */
  newCount: number;
  /** 図にある機器と中身が同じ数 */
  unchanged: number;
  conflicts: LibraryConflict[];
  newSignalTypes: string[];
  differingSignalTypes: string[];
}

interface SignalPlan {
  /** ライブラリの信号ID → 図での信号ID */
  map: Map<string, string>;
  added: SignalType[];
  differing: string[];
}

const signalKey = (label: string, parentLabel: string): string => `${label}\u0000${parentLabel}`;

/**
 * ライブラリの信号の種類を、図の種類に対応づける。名前(と親の名前)が同じものは図のものを使い、なければ新しく追加する。
 * 新しいIDは、標準の種類なら元のID、それ以外は自動採番する。親は子より先に対応づける。
 */
function planSignals(doc: DiagramDocument, library: DeviceLibrary, needed: Iterable<string>): SignalPlan {
  const byId = new Map(library.signalTypes.map((s) => [s.id, s]));
  const byKey = new Map<string, SignalType>();
  for (const s of doc.signalTypes) {
    const parentLabel = s.parent !== undefined ? (doc.signalTypes.find((p) => p.id === s.parent)?.label ?? '') : '';
    byKey.set(signalKey(s.label, parentLabel), s);
  }
  const usedIds = new Set(doc.signalTypes.map((s) => s.id));
  const map = new Map<string, string>();
  const added: SignalType[] = [];
  const differing = new Set<string>();

  const resolve = (id: string): string => {
    const cached = map.get(id);
    if (cached !== undefined) return cached;
    const s = byId.get(id)!;
    const parent = s.parent !== undefined ? byId.get(s.parent) : undefined;
    const parentId = parent ? resolve(parent.id) : undefined;
    const key = signalKey(s.label, parent?.label ?? '');
    const found = byKey.get(key);
    if (found) {
      if (found.color.toLowerCase() !== s.color.toLowerCase() || lineStyleOf(found) !== lineStyleOf(s)) differing.add(s.label);
      map.set(id, found.id);
      return found.id;
    }
    const keepId = DEFAULT_SIGNAL_TYPES.some((d) => d.id === s.id) && !usedIds.has(s.id);
    const newId = keepId ? s.id : uniqueId('SIG', usedIds);
    usedIds.add(newId);
    const spec: SignalType = { id: newId, label: s.label, color: s.color, ...(s.lineStyle !== undefined ? { lineStyle: s.lineStyle } : {}), ...(parentId !== undefined ? { parent: parentId } : {}) };
    added.push(spec);
    byKey.set(key, spec);
    map.set(id, newId);
    return newId;
  };
  for (const id of needed) resolve(id);
  return { map, added, differing: [...differing] };
}

type ItemStatus = 'new' | 'identical' | 'conflict';

interface Item {
  template: DeviceTemplate;
  status: ItemStatus;
  /** 同じ登録名で、図にある機器(identical / conflict のとき) */
  existing?: DeviceTemplate;
  inUse: boolean;
}

const signalsOf = (templates: readonly DeviceTemplate[]): Set<string> => {
  const ids = new Set<string>();
  for (const t of templates) for (const g of t.portGroups) ids.add(g.signalType);
  return ids;
};

/** 機器の中身(名前とIDを除く)の比較用の文字列。信号の種類は図でのIDに直して比べる */
function signature(t: DeviceTemplate, mapSignal: (id: string) => string, imageData: string | undefined): string {
  const c = copyTemplate(t);
  return JSON.stringify({
    kind: c.kind,
    model: c.model ?? '',
    shape: c.shape,
    iconRef: c.iconRef ?? null,
    size: c.size ?? null,
    groups: c.portGroups.map((g) => copyGroup({ ...g, signalType: mapSignal(g.signalType) })),
    image: imageData ?? null,
  });
}

function classify(doc: DiagramDocument, library: DeviceLibrary): Item[] {
  const all = planSignals(doc, library, signalsOf(library.templates));
  const customs = doc.deviceTemplates.filter((t) => isCustomTemplateId(t.id));
  return library.templates.map((template) => {
    const existing = customs.find((t) => t.name === template.name.trim());
    if (!existing) return { template, status: 'new' as const, inUse: false };
    const inUse = templateUsage(doc, existing.id).nodes > 0;
    // 新しく追加される種類を使う機器は、図の機器と同じにはなり得ない(区別できる別の印を付けて比べる)
    const mapSignal = (id: string) => (all.added.some((a) => a.id === all.map.get(id)) ? `new:${id}` : (all.map.get(id) ?? id));
    const libImage = template.imageId !== undefined ? library.assets[template.imageId] : undefined;
    const docImage = existing.imageId !== undefined ? doc.assets?.[existing.imageId] : undefined;
    const same = signature(template, mapSignal, libImage) === signature(existing, (id) => id, docImage);
    return { template, status: same ? ('identical' as const) : ('conflict' as const), existing, inUse };
  });
}

/** 取り込む前の確認用: 何が新しく、何が重複し、どの信号の種類が追加されるか。図は変えない */
export function previewLibraryImport(doc: DiagramDocument, library: DeviceLibrary): LibraryImportPreview {
  const items = classify(doc, library);
  const pending = items.filter((i) => i.status !== 'identical').map((i) => i.template);
  const plan = planSignals(doc, library, signalsOf(pending));
  return {
    total: items.length,
    newCount: items.filter((i) => i.status === 'new').length,
    unchanged: items.filter((i) => i.status === 'identical').length,
    conflicts: items.filter((i) => i.status === 'conflict').map((i) => ({ name: i.template.name.trim(), inUse: i.inUse })),
    newSignalTypes: plan.added.map((s) => s.label),
    differingSignalTypes: plan.differing,
  };
}

// ---------------------------------------------------------------------------
// 取り込みの適用

/**
 * ライブラリの機器を図の登録機器に追加する。信号の種類・画像も、必要なものだけ図に足す。
 * 上限(機器の数・画像の枚数と大きさ)を確認してから書き込むので、失敗したときは図は何も変わらない。
 * 重複(同じ登録名)は mode に従う。上書きは、図に置いてある機器には行わない(置いた機器のポートが変わるため)。
 */
export function importLibrary(library: DeviceLibrary, mode: ConflictMode): Action {
  return (doc) => {
    const items = classify(doc, library);
    const summary: LibraryImportSummary = { added: 0, overwritten: 0, unchanged: 0, skipped: [], skippedInUse: [], newSignalTypes: [], differingSignalTypes: [] };
    const additions: DeviceTemplate[] = [];
    const overwrites: { index: number; template: DeviceTemplate }[] = [];

    for (const item of items) {
      const name = item.template.name.trim();
      if (item.status === 'identical') summary.unchanged++;
      else if (item.status === 'new') additions.push(item.template);
      else if (mode === 'skip') summary.skipped.push(name);
      else if (mode === 'keep-both') additions.push(item.template);
      else if (item.inUse) summary.skippedInUse.push(name);
      else overwrites.push({ index: doc.deviceTemplates.indexOf(item.existing!), template: item.template });
    }

    if (doc.deviceTemplates.length + additions.length > MAX_TEMPLATES) return { ok: false, error: 'too-many-templates' };

    const applied = [...additions, ...overwrites.map((o) => o.template)];
    const plan = planSignals(doc, library, signalsOf(applied));

    // 画像: 同じ中身が図にあればそれを使い、なければ追加する(IDが別の画像と重なるときは振り直す)
    const addedAssets: Record<string, string> = {};
    const assetMap = new Map<string, string>();
    const takenAssetIds = new Set(Object.keys(doc.assets ?? {}));
    for (const t of applied) {
      if (t.imageId === undefined || assetMap.has(t.imageId)) continue;
      const data = library.assets[t.imageId];
      const sameData = [...Object.entries(doc.assets ?? {}), ...Object.entries(addedAssets)].find(([, v]) => v === data);
      if (sameData) {
        assetMap.set(t.imageId, sameData[0]);
        continue;
      }
      const id = takenAssetIds.has(t.imageId) ? uniqueId('img', takenAssetIds) : t.imageId;
      takenAssetIds.add(id);
      addedAssets[id] = data;
      assetMap.set(t.imageId, id);
    }
    if (Object.keys(addedAssets).length > 0 && assetsIssue({ ...(doc.assets ?? {}), ...addedAssets })) return { ok: false, error: 'document-too-large' };

    // ここから書き込む(検証は済んでいる)
    const remap = (t: DeviceTemplate): DeviceTemplate => {
      const c = copyTemplate(t);
      c.portGroups = c.portGroups.map((g) => ({ ...g, signalType: plan.map.get(g.signalType)! }));
      if (c.imageId !== undefined) c.imageId = assetMap.get(c.imageId)!;
      return c;
    };
    doc.signalTypes.push(...plan.added);
    if (Object.keys(addedAssets).length > 0) doc.assets = { ...(doc.assets ?? {}), ...addedAssets };
    for (const o of overwrites) {
      const old = doc.deviceTemplates[o.index];
      doc.deviceTemplates[o.index] = { ...remap(o.template), id: old.id, name: old.name };
      summary.overwritten++;
    }
    for (const t of additions) {
      const customNames = doc.deviceTemplates.filter((x) => isCustomTemplateId(x.id)).map((x) => x.name);
      const id = uniqueId('custom', doc.deviceTemplates.map((x) => x.id));
      doc.deviceTemplates.push({ ...remap(t), id, name: uniqueRegistrationName(t.name.trim(), customNames) });
      summary.added++;
    }
    summary.newSignalTypes = plan.added.map((s) => s.label);
    summary.differingSignalTypes = plan.differing;
    return { ok: true, libraryImport: summary };
  };
}
