import { validGroups } from './actions';
import type { Action } from './actions';
import { uniqueId } from './ids';
import { MAX_PAGE } from './pageSize';
import { exceedsPortLimit, resolvePortGroups } from './ports';
import { getPage, getTemplate } from './query';
import type { DeviceTemplate, DiagramDocument, PortGroup } from './types';

/** 図全体で保持できるテンプレート数。標準機器を図へ取り込んだ分も含む */
export const MAX_TEMPLATES = 200;

/** 「この図の機器」へ登録できる名称の最大文字数 */
export const MAX_TEMPLATE_NAME_LENGTH = 100;

/** 登録機器の型番・種別の最大文字数 */
export const MAX_TEMPLATE_MODEL_LENGTH = 100;
export const MAX_TEMPLATE_KIND_LENGTH = 100;

/** 新しい登録だけに使うID接頭辞。読み込んだ旧来テンプレートや標準機器は管理対象にしない */
export function isCustomTemplateId(id: string): boolean {
  return id.startsWith('custom-');
}

/** 同名の登録がある場合に、`名称 (2)` から順に最初の空きを選ぶ */
export function uniqueRegistrationName(name: string, existing: readonly string[]): string {
  const names = new Set(existing);
  if (!names.has(name)) return name;
  let suffix = 2;
  while (true) {
    const tail = ` (${suffix})`;
    // 自動で付ける番号も含めて上限内に保つ。入力名そのものは、番号が不要なら切り詰めない
    const candidate = `${name.slice(0, MAX_TEMPLATE_NAME_LENGTH - tail.length)}${tail}`;
    if (!names.has(candidate)) return candidate;
    suffix++;
  }
}

/**
 * 置かれている機器の見た目と有効なポート構成を、図内で再利用するテンプレートとして登録する。
 * 責任: テンプレートの作成。対象外: 入力ダイアログとパレット表示。
 */
export function registerTemplate(pageId: string, nodeId: string, requestedName: string): Action {
  return (doc) => {
    const page = getPage(doc, pageId);
    if (!page) return { ok: false, error: 'unknown-page' };
    const node = page.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) return { ok: false, error: 'unknown-node' };
    const source = getTemplate(doc, node.templateId);
    if (!source) return { ok: false, error: 'unknown-template' };

    const baseName = requestedName.trim();
    if (baseName.length === 0 || baseName.length > MAX_TEMPLATE_NAME_LENGTH) return { ok: false, error: 'invalid-value' };
    if (doc.deviceTemplates.length >= MAX_TEMPLATES) return { ok: false, error: 'too-many-templates' };
    if (node.imageId && typeof doc.assets?.[node.imageId] !== 'string') return { ok: false, error: 'invalid-value' };

    const customNames = doc.deviceTemplates.filter((template) => isCustomTemplateId(template.id)).map((template) => template.name);
    const id = uniqueId('custom', doc.deviceTemplates.map((template) => template.id));
    // 型番は、空でなければ既定値として登録する(上限を超える分は切り詰める)
    const model = node.model.trim().slice(0, MAX_TEMPLATE_MODEL_LENGTH);
    doc.deviceTemplates.push({
      id,
      name: uniqueRegistrationName(baseName, customNames),
      kind: source.kind,
      ...(model ? { model } : {}),
      shape: source.shape,
      portGroups: structuredClone(resolvePortGroups(source, node)),
      ...(node.imageId ? { imageId: node.imageId } : {}),
      size: { w: node.w, h: node.h },
    });
    return { ok: true };
  };
}

/** 使用中ではない「この図の機器」だけを削除する。標準機器と不明なIDは削除しない */
export function removeTemplate(templateId: string): Action {
  return (doc) => {
    const index = doc.deviceTemplates.findIndex((template) => template.id === templateId);
    if (index < 0 || !isCustomTemplateId(templateId)) return { ok: false, error: 'unknown-template' };
    if (doc.pages.some((page) => page.nodes.some((node) => node.templateId === templateId))) {
      return { ok: false, error: 'template-in-use' };
    }
    doc.deviceTemplates.splice(index, 1);
    return { ok: true };
  };
}

/** 登録機器を置いている機器の数と、台数ぶんを含めた合計(全ページ) */
export function templateUsage(doc: DiagramDocument, templateId: string): { nodes: number; units: number } {
  let nodes = 0;
  let units = 0;
  for (const page of doc.pages) {
    for (const node of page.nodes) {
      if (node.templateId !== templateId) continue;
      nodes++;
      units += node.count ?? 1;
    }
  }
  return { nodes, units };
}

/** 編集の対象にできる登録機器を返す。標準機器・旧来のテンプレート・不明なIDは対象外 */
function editableTemplate(doc: DiagramDocument, templateId: string): DeviceTemplate | undefined {
  return isCustomTemplateId(templateId) ? doc.deviceTemplates.find((template) => template.id === templateId) : undefined;
}

export interface TemplatePatch {
  name?: string;
  kind?: string;
  /** 空文字で型番を消す */
  model?: string;
  /** null で画像を外す。指定する ID は図の assets にあること */
  imageId?: string | null;
  /** null で大きさの指定を外す(置くときに自動サイズ) */
  size?: { w: number; h: number } | null;
}

const validDimension = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_PAGE;

/**
 * 登録機器の名前・種別・型番・画像・大きさを変える。ポート構成は updateTemplatePorts。
 * すでに置いた機器は、自分の画像・大きさ・型番を持つので変わらない(種別はアイコンに使うため、置いた機器にも反映される)。
 * 検証をすべて終えてから書き込むので、失敗したときは何も変わらない。
 */
export function updateTemplate(templateId: string, patch: TemplatePatch): Action {
  return (doc) => {
    const template = editableTemplate(doc, templateId);
    if (!template) return { ok: false, error: 'unknown-template' };

    let name: string | undefined;
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_TEMPLATE_NAME_LENGTH) return { ok: false, error: 'invalid-value' };
      // 自分自身を除いた登録名と重ならないようにする(同じ名前のままなら採番しない)
      const others = doc.deviceTemplates.filter((x) => isCustomTemplateId(x.id) && x.id !== templateId).map((x) => x.name);
      name = uniqueRegistrationName(trimmed, others);
    }
    let kind: string | undefined;
    if (patch.kind !== undefined) {
      kind = patch.kind.trim();
      if (kind.length === 0 || kind.length > MAX_TEMPLATE_KIND_LENGTH) return { ok: false, error: 'invalid-value' };
    }
    let model: string | undefined;
    if (patch.model !== undefined) {
      model = patch.model.trim();
      if (model.length > MAX_TEMPLATE_MODEL_LENGTH) return { ok: false, error: 'invalid-value' };
    }
    if (typeof patch.imageId === 'string' && typeof doc.assets?.[patch.imageId] !== 'string') return { ok: false, error: 'invalid-value' };
    if (patch.size && !(validDimension(patch.size.w) && validDimension(patch.size.h))) return { ok: false, error: 'invalid-value' };

    if (name !== undefined) template.name = name;
    if (kind !== undefined) template.kind = kind;
    if (model !== undefined) {
      if (model) template.model = model;
      else delete template.model;
    }
    if (patch.imageId === null) delete template.imageId;
    else if (patch.imageId !== undefined) template.imageId = patch.imageId;
    if (patch.size === null) delete template.size;
    else if (patch.size) template.size = { w: patch.size.w, h: patch.size.h };
    return { ok: true };
  };
}

/**
 * 登録機器のポート構成を置き換える。置いた機器は、機器ごとの上書きがなければこの構成を参照するため、
 * 1台でも置いてあれば失敗させる(ポートが変わって、つないだ線が宙に浮くのを防ぐ)。変えたいときは複製して編集する。
 */
export function updateTemplatePorts(templateId: string, groups: readonly PortGroup[]): Action {
  return (doc) => {
    const template = editableTemplate(doc, templateId);
    if (!template) return { ok: false, error: 'unknown-template' };
    if (templateUsage(doc, templateId).nodes > 0) return { ok: false, error: 'template-in-use' };
    if (exceedsPortLimit(groups, 1) || !validGroups(doc, groups)) return { ok: false, error: 'invalid-port-groups' };
    template.portGroups = structuredClone([...groups]);
    return { ok: true };
  };
}

/**
 * 登録機器を複製して、新しい登録機器(custom-*)を作る。名前は `名前 (2)` の規則で採番する。
 * 画像は同じ画像を共有する(assets は増えない)。作ったIDは created で返す。
 */
export function duplicateTemplate(templateId: string): Action {
  return (doc) => {
    const source = editableTemplate(doc, templateId);
    if (!source) return { ok: false, error: 'unknown-template' };
    if (doc.deviceTemplates.length >= MAX_TEMPLATES) return { ok: false, error: 'too-many-templates' };
    const customNames = doc.deviceTemplates.filter((x) => isCustomTemplateId(x.id)).map((x) => x.name);
    const id = uniqueId('custom', doc.deviceTemplates.map((x) => x.id));
    doc.deviceTemplates.push({ ...structuredClone(source), id, name: uniqueRegistrationName(source.name, customNames) });
    return { ok: true, created: id };
  };
}
