import { t } from '../i18n';
import type { Action, ActionResult } from '../model/actions';
import { addPage, MAX_PAGE_NAME, movePage, removePage, renamePage } from '../model/pageActions';
import type { DocumentStore } from '../state/store';
import { el } from './dom';
import type { SetStatus } from './statusBar';

/**
 * 図の下のページのタブ。
 * 責任: ページの一覧の表示と、切り替え・追加・名前の変更・削除・並べ替えの操作。対象外: ページの内容の描画。
 */
export function createPageTabs(root: HTMLElement, deps: { store: DocumentStore; apply(action: Action): ActionResult; setStatus: SetStatus }): { render(): void } {
  const { store, apply, setStatus } = deps;

  const button = (label: string, title: string, onClick: () => void, disabled = false) => {
    const b = el('button', { text: label, attrs: { type: 'button', title, 'aria-label': title }, on: { click: onClick } });
    b.disabled = disabled;
    return b;
  };

  const add = () => {
    const names = new Set(store.doc.pages.map((p) => p.name));
    let n = store.doc.pages.length + 1;
    while (names.has(`Page ${n}`)) n++;
    const r = apply(addPage(store.pageId, `Page ${n}`));
    if (r.ok && r.created) store.setPage(r.created);
  };

  const rename = () => {
    const page = store.page;
    const name = window.prompt(t('page.renamePrompt'), page.name);
    if (name === null || name.trim() === '' || name.trim() === page.name) return;
    apply(renamePage(page.id, name.slice(0, MAX_PAGE_NAME)));
  };

  const remove = () => {
    const page = store.page;
    const count = page.nodes.length + page.groups.length + (page.notes?.length ?? 0);
    if (count > 0 && !window.confirm(t('page.confirmDelete', { name: page.name, count }))) return;
    if (apply(removePage(page.id)).ok) setStatus('ok', t('status.pageDeleted'));
  };

  function render(): void {
    const pages = store.doc.pages;
    const index = pages.findIndex((p) => p.id === store.pageId);
    const tabs = pages.map((page) => {
      const current = page.id === store.pageId;
      return el('button', {
        className: 'page-tab',
        text: page.name,
        attrs: { type: 'button', role: 'tab', 'aria-selected': String(current), 'data-page': page.id },
        on: { click: () => store.setPage(page.id), dblclick: rename },
      });
    });
    root.replaceChildren(
      el('div', { className: 'page-tab-list', attrs: { role: 'tablist', 'aria-label': t('page.tabs') } }, tabs),
      button('+', t('page.add'), add),
      el('span', { className: 'page-tools' }, [
        button(t('page.rename'), t('page.rename'), rename),
        button('←', t('page.moveLeft'), () => apply(movePage(store.pageId, -1)), index <= 0),
        button('→', t('page.moveRight'), () => apply(movePage(store.pageId, 1)), index >= pages.length - 1),
        button(t('page.delete'), t('page.delete'), remove, pages.length <= 1),
      ]),
    );
  }

  return { render };
}
