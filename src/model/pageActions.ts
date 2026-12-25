import type { Action } from './actions';
import { uniqueId } from './ids';

// ページの追加・名前の変更・削除・並べ替え。

/** 1つの図に持てるページの数 */
export const MAX_PAGES = 50;
/** ページ名の長さの上限 */
export const MAX_PAGE_NAME = 100;

/** ページを末尾に追加する。大きさは、指定したページと同じにする */
export function addPage(afterSizeOf: string, name: string): Action {
  return (doc) => {
    const base = doc.pages.find((p) => p.id === afterSizeOf);
    if (!base) return { ok: false, error: 'unknown-page' };
    if (doc.pages.length >= MAX_PAGES || name.trim() === '') return { ok: false, error: 'invalid-value' };
    const id = uniqueId('page', doc.pages.map((p) => p.id));
    doc.pages.push({ id, name: name.trim().slice(0, MAX_PAGE_NAME), size: { ...base.size }, nodes: [], edges: [], groups: [] });
    return { ok: true, created: id };
  };
}

export function renamePage(pageId: string, name: string): Action {
  return (doc) => {
    const page = doc.pages.find((p) => p.id === pageId);
    if (!page) return { ok: false, error: 'unknown-page' };
    if (name.trim() === '') return { ok: false, error: 'invalid-value' };
    page.name = name.trim().slice(0, MAX_PAGE_NAME);
    return { ok: true };
  };
}

/** ページを中身ごと削除する。最後の1ページは削除できない */
export function removePage(pageId: string): Action {
  return (doc) => {
    const index = doc.pages.findIndex((p) => p.id === pageId);
    if (index < 0) return { ok: false, error: 'unknown-page' };
    if (doc.pages.length <= 1) return { ok: false, error: 'invalid-value' };
    doc.pages.splice(index, 1);
    return { ok: true };
  };
}

/** ページを前(-1)か後ろ(+1)へ1つ動かす */
export function movePage(pageId: string, step: -1 | 1): Action {
  return (doc) => {
    const index = doc.pages.findIndex((p) => p.id === pageId);
    if (index < 0) return { ok: false, error: 'unknown-page' };
    const to = index + step;
    if (to < 0 || to >= doc.pages.length) return { ok: false, error: 'invalid-value' };
    const [page] = doc.pages.splice(index, 1);
    doc.pages.splice(to, 0, page);
    return { ok: true };
  };
}
