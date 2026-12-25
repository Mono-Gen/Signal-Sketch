import { t } from '../i18n';
import { addEdge } from '../model/actions';
import type { Action, ActionResult } from '../model/actions';
import { planConnectMenu } from '../model/connectMenu';
import type { ConnectGroup } from '../model/connectMenu';
import type { Port } from '../model/ports';
import { findPortByRef, getPage } from '../model/query';
import type { PortRef } from '../model/types';
import type { DocumentStore } from '../state/store';
import type { DiagramView } from '../view/diagramView';
import { el } from './dom';
import type { SetStatus } from './statusBar';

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
  const port = findPortByRef(store.doc, from);
  const node = getPage(store.doc, pageId)?.nodes.find((n) => n.id === from.nodeId);
  if (!port || !node) return;

  const portName = (nodeId: string, p: Port): string => {
    const count = getPage(store.doc, pageId)?.nodes.find((n) => n.id === nodeId)?.count ?? 1;
    return count > 1 ? `${p.label}(${t('tooltip.unit', { unit: p.unit })})` : p.label;
  };
  const title = t('connectMenu.title', { device: node.label, port: portName(node.id, port) });
  const root = el('div', { className: 'context-menu connect-menu', attrs: { role: 'menu', 'aria-label': title, tabindex: '-1' } });
  root.append(el('div', { className: 'connect-menu-title', text: title }));

  const place = () => {
    const rect = root.getBoundingClientRect();
    root.style.left = `${Math.max(EDGE_MARGIN, Math.min(x, window.innerWidth - rect.width - EDGE_MARGIN))}px`;
    root.style.top = `${Math.max(EDGE_MARGIN, Math.min(y, window.innerHeight - rect.height - EDGE_MARGIN))}px`;
  };

  const connect = (to: PortRef) => {
    closeConnectMenu();
    if (deps.apply(addEdge(pageId, from, to)).ok) deps.setStatus('ok', t('status.connected'));
  };

  /** 接続先を1つ選ぶ項目。合わせている間は、図の上の相手ポートを強調する */
  const item = (to: PortRef, label: string, detail: string, className = 'context-menu-item') =>
    el(
      'button',
      {
        className,
        attrs: { type: 'button', role: 'menuitem', tabindex: '-1' },
        on: {
          click: () => connect(to),
          pointerenter: () => view.spotlightPort(to),
          pointerleave: () => view.spotlightPort(null),
          focus: () => view.spotlightPort(to),
          blur: () => view.spotlightPort(null),
        },
      },
      [el('span', { text: label }), el('span', { className: 'context-menu-shortcut', text: detail })],
    );

  const groupRow = (group: ConnectGroup): HTMLElement[] => {
    const first = group.targets[0];
    const name = portName(group.nodeId, first.port);
    if (group.targets.length === 1) return [item(first.ref, group.nodeLabel, name)];

    const list = el('div', { className: 'connect-menu-ports' });
    for (const target of group.targets) list.append(item(target.ref, portName(group.nodeId, target.port), ''));
    list.hidden = true;
    const toggle = el('button', {
      className: 'context-menu-item connect-menu-toggle',
      text: '▸',
      attrs: { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-expanded': 'false', 'aria-label': t('connectMenu.choosePort', { device: group.nodeLabel }) },
      on: {
        click: () => {
          list.hidden = !list.hidden;
          toggle.textContent = list.hidden ? '▸' : '▾';
          toggle.setAttribute('aria-expanded', String(!list.hidden));
          place(); // 開いて縦に伸びても、画面からはみ出さないようにする
        },
      },
    });
    const main = item(first.ref, group.nodeLabel, t('connectMenu.free', { port: name, count: group.targets.length }));
    return [el('div', { className: 'connect-menu-row' }, [main, toggle]), list];
  };

  const plan = planConnectMenu(store.doc, pageId, from);
  if (plan.reason) {
    root.append(el('div', { className: 'connect-menu-message', text: t(plan.reason === 'occupied' ? 'connectMenu.occupied' : 'connectMenu.none') }));
  } else {
    for (const group of plan.groups) root.append(...groupRow(group));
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
    view.spotlightPort(null);
    root.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  };

  document.body.append(root);
  place();
  // 最初の項目にはフォーカスを置くだけにする(矢印キーで選べるように)
  if (buttons().length > 0) focusAt(0);
  else root.focus({ preventScroll: true });
}
