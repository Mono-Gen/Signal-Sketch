import { t } from '../i18n';
import { addEdge } from '../model/actions';
import type { Action, ActionResult } from '../model/actions';
import { addLink } from '../model/links';
import { bulkOptions, planBulkConnectMenu, planConnectMenu } from '../model/connectMenu';
import type { BulkConnectGroup, BulkOption, ConnectGroup } from '../model/connectMenu';
import type { Port } from '../model/ports';
import { findPortByRef, getPage } from '../model/query';
import type { PortRef } from '../model/types';
import type { DocumentStore } from '../state/store';
import type { DiagramView } from '../view/diagramView';
import { el } from './dom';
import type { SetStatus } from './statusBar';
import { applyBulkPlan } from './viewCallbacks';

/**
 * ポートを右クリックしたときの、接続先のポップアップ。
 * 責任: 一覧の表示・キーボード操作・閉じ方と、選んだ相手との接続。対象外: 候補の決め方(model/connectMenu)。
 */

export interface ConnectMenuDeps {
  view: DiagramView;
  store: DocumentStore;
  pageId: string;
  apply(action: Action): ActionResult;
  setStatus: SetStatus;
}

const EDGE_MARGIN = 4;
let closeOpen: (() => void) | null = null;

export function closeConnectMenu(): void {
  closeOpen?.();
}

export function openConnectMenu(deps: ConnectMenuDeps, from: PortRef, x: number, y: number): void {
  closeConnectMenu();
  const { view, store, pageId } = deps;
  const port = findPortByRef(store.doc, pageId, from);
  const node = getPage(store.doc, pageId)?.nodes.find((n) => n.id === from.nodeId);
  if (!port || !node) return;

  const portName = (nodeId: string, p: Port, onPage: string = pageId): string => {
    const count = getPage(store.doc, onPage)?.nodes.find((n) => n.id === nodeId)?.count ?? 1;
    return count > 1 ? `${p.label}(${t('tooltip.unit', { unit: p.unit })})` : p.label;
  };
  // 選んだ(2つ以上の)ポートの1つを右クリックしたときは、まとめて接続の一覧にする
  const selected = [...view.getPortSelection()];
  const bulk = selected.length >= 2 && selected.some((r) => r.nodeId === from.nodeId && r.portId === from.portId);
  const title = bulk ? t('connectMenu.bulkTitle', { count: selected.length }) : t('connectMenu.title', { device: node.label, port: portName(node.id, port) });
  const root = el('div', { className: 'context-menu connect-menu', attrs: { role: 'menu', 'aria-label': title, tabindex: '-1' } });
  root.append(el('div', { className: 'connect-menu-title', text: title }));

  const place = () => {
    const rect = root.getBoundingClientRect();
    root.style.left = `${Math.max(EDGE_MARGIN, Math.min(x, window.innerWidth - rect.width - EDGE_MARGIN))}px`;
    root.style.top = `${Math.max(EDGE_MARGIN, Math.min(y, window.innerHeight - rect.height - EDGE_MARGIN))}px`;
  };

  const connect = (to: PortRef, toPageId: string) => {
    closeConnectMenu();
    const action = toPageId === pageId ? addEdge(pageId, from, to) : addLink({ pageId, ...from }, { pageId: toPageId, ...to });
    if (deps.apply(action).ok) deps.setStatus('ok', t('status.connected'));
  };

  /** 接続先の項目。合わせている間は、図の上の相手ポートを強調する */
  const item = (targets: readonly PortRef[], run: () => void, label: string, detail: string) =>
    el(
      'button',
      {
        className: 'context-menu-item',
        attrs: { type: 'button', role: 'menuitem', tabindex: '-1' },
        on: {
          click: run,
          pointerenter: () => view.spotlightPorts(targets),
          pointerleave: () => view.spotlightPorts([]),
          focus: () => view.spotlightPorts(targets),
          blur: () => view.spotlightPorts([]),
        },
      },
      [el('span', { text: label }), el('span', { className: 'context-menu-shortcut', text: detail })],
    );

  /** 機器の行と、▸で開くポートの一覧。一覧は、初めて開いたときに作る */
  const expandableRow = (main: HTMLElement, deviceLabel: string, items: () => HTMLElement[]): HTMLElement[] => {
    const list = el('div', { className: 'connect-menu-ports' });
    list.hidden = true;
    const toggle = el('button', {
      className: 'context-menu-item connect-menu-toggle',
      text: '▸',
      attrs: { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-expanded': 'false', 'aria-label': t('connectMenu.choosePort', { device: deviceLabel }) },
      on: {
        click: () => {
          if (list.childElementCount === 0) list.append(...items());
          list.hidden = !list.hidden;
          toggle.textContent = list.hidden ? '▸' : '▾';
          toggle.setAttribute('aria-expanded', String(!list.hidden));
          place(); // 開いて縦に伸びても、画面からはみ出さないようにする
        },
      },
    });
    return [el('div', { className: 'connect-menu-row' }, [main, toggle]), list];
  };

  const groupRow = (group: ConnectGroup): HTMLElement[] => {
    const first = group.targets[0];
    const name = portName(group.nodeId, first.port, group.pageId);
    // 別のページのポートは図に出ていないので、強調しない
    const choose = (ref: PortRef, label: string, detail: string) => item(group.pageId === pageId ? [ref] : [], () => connect(ref, group.pageId), label, detail);
    if (group.targets.length === 1) return [choose(first.ref, group.nodeLabel, name)];
    const main = choose(first.ref, group.nodeLabel, t('connectMenu.free', { port: name, count: group.targets.length }));
    return expandableRow(main, group.nodeLabel, () => group.targets.map((x) => choose(x.ref, portName(group.nodeId, x.port, group.pageId), '')));
  };

  const bulkRow = (group: BulkConnectGroup): HTMLElement[] => {
    const detail = (o: BulkOption): string => {
      const params = { port: portName(group.nodeId, o.port, group.pageId), count: o.plan.pairs.length, skipped: o.plan.skipped.length };
      return t(o.plan.skipped.length > 0 ? 'connectMenu.bulkFromSkipped' : 'connectMenu.bulkFrom', params);
    };
    const choose = (o: BulkOption, label: string, text: string) =>
      item(
        group.pageId === pageId ? o.plan.pairs.map((p) => p.to) : [],
        () => {
          closeConnectMenu();
          applyBulkPlan(o.plan, deps);
        },
        label,
        text,
      );
    const main = choose(group.best, group.nodeLabel, detail(group.best));
    if (group.drops.length === 1) return [main];
    return expandableRow(main, group.nodeLabel, () => bulkOptions(store.doc, pageId, selected, group.drops, group.pageId).map((o) => choose(o, detail(o), '')));
  };

  /** ほかのページの機器の前に、ページ名の見出しを入れる */
  const appendGroups = <G extends { pageId: string }>(groups: readonly G[], row: (group: G) => HTMLElement[]) => {
    let current = pageId;
    for (const group of groups) {
      if (group.pageId !== current) {
        current = group.pageId;
        root.append(el('div', { className: 'connect-menu-page', text: getPage(store.doc, current)?.name ?? '' }));
      }
      root.append(...row(group));
    }
  };

  const message = (key: 'connectMenu.occupied' | 'connectMenu.none' | 'connectMenu.bulkNone' | 'error.bulkMixedDirection') => root.append(el('div', { className: 'connect-menu-message', text: t(key) }));
  if (bulk) {
    const plan = planBulkConnectMenu(store.doc, pageId, selected);
    if (plan.reason) message(plan.reason === 'mixed-direction' ? 'error.bulkMixedDirection' : 'connectMenu.bulkNone');
    else appendGroups(plan.groups, bulkRow);
  } else {
    const plan = planConnectMenu(store.doc, pageId, from);
    if (plan.reason) message(plan.reason === 'occupied' ? 'connectMenu.occupied' : 'connectMenu.none');
    else appendGroups(plan.groups, groupRow);
  }

  const buttons = () => [...root.querySelectorAll('button')].filter((b) => !b.closest('[hidden]'));
  const focusAt = (index: number) => {
    const all = buttons();
    if (all.length > 0) all[(index + all.length) % all.length].focus();
  };
  root.addEventListener('keydown', (ev) => {
    const current = buttons().indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown') focusAt(current + 1);
    else if (ev.key === 'ArrowUp') focusAt(current < 0 ? -1 : current - 1);
    else if (ev.key === 'Home') focusAt(0);
    else if (ev.key === 'End') focusAt(-1);
    else if (ev.key === 'Escape') closeConnectMenu();
    else if ((ev.key === 'Enter' || ev.key === ' ') && current >= 0) buttons()[current].click();
    else if (ev.key === 'Tab') {
      closeConnectMenu();
      return;
    } else {
      closeConnectMenu(); // ほかのキー(ショートカットなど)は、閉じたうえで、そのまま通す
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
  });

  // 外側の操作・スクロールで閉じる。一覧が長いときの、一覧の中のスクロールでは閉じない
  const onOutside = (ev: Event) => {
    if (!(ev.target instanceof Node) || !root.contains(ev.target)) closeConnectMenu();
  };
  const onDismiss = () => closeConnectMenu();
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('scroll', onOutside, true);
  window.addEventListener('wheel', onOutside, { passive: true });
  window.addEventListener('resize', onDismiss);
  window.addEventListener('blur', onDismiss);

  const previousFocus = document.activeElement;
  closeOpen = () => {
    closeOpen = null;
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('scroll', onOutside, true);
    window.removeEventListener('wheel', onOutside);
    window.removeEventListener('resize', onDismiss);
    window.removeEventListener('blur', onDismiss);
    view.spotlightPorts([]);
    root.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  };

  document.body.append(root);
  place();
  // 最初の項目にはフォーカスを置くだけにする(矢印キーで選べるように)
  if (buttons().length > 0) focusAt(0);
  else root.focus({ preventScroll: true });
}
