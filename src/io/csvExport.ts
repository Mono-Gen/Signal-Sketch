import { rootSignalId } from '../model/diagnostics';
import { frameOfNode } from '../model/frames';
import type { Port } from '../model/ports';
import { getNodePorts, getTemplate } from '../model/query';
import type { DiagramDocument, DiagramNode, NodeStatus, PortRef } from '../model/types';

export interface DeviceCsvHeaders {
  name: string;
  model: string;
  quantity: string;
  kind: string;
  ports: string;
  place: string;
  info: string;
  status: string;
}

/** Excelが UTF-8 と判定して文字化けしないための先頭マーク */
export const CSV_BOM = '﻿';

/**
 * CSVの1セルを書き出す。区切り・引用符・改行を含む値は引用符で囲む。
 * 表計算ソフトで開いたとき数式として実行されないよう、= + - @ やタブ・復帰で始まる値は先頭に ' を付ける
 * (CSVインジェクション対策)。
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * 図に使われている機器の一覧(名称・型番・台数・種類・ポート数・場所)をCSVにする。
 * 名称・型番・種類・場所(属する枠の名称。入れ子なら内側の枠)が同じ機器は1行にまとめ、
 * 台数を合計する(台数表記が無い機器は1台)。並びは図に最初に現れた順。ポート数は1台あたり。
 */
export function buildDeviceCsv(doc: DiagramDocument, headers: DeviceCsvHeaders, statusText: (status: 'existing' | 'new' | 'removed') => string = String): string {
  const rows = new Map<string, { name: string; model: string; kind: string; place: string; quantity: number; ports: number; info: string; status: NodeStatus | undefined }>();
  const withStatus = doc.pages.some((p) => p.nodes.some((n) => n.status));
  // 情報欄の列は、書いた機器があるときだけ出す
  const withInfo = doc.pages.some((p) => p.nodes.some((n) => n.note));
  for (const page of doc.pages) {
    for (const n of page.nodes) {
      const kind = getTemplate(doc, n.templateId)?.name ?? '';
      const place = frameOfNode(page, n)?.label ?? '';
      const key = JSON.stringify([n.label, n.model, kind, place, n.note ?? '', n.status ?? '']);
      const row = rows.get(key);
      const qty = n.count ?? 1;
      if (row) row.quantity += qty;
      else rows.set(key, { name: n.label, model: n.model, kind, place, quantity: qty, ports: getNodePorts(doc, n).filter((p) => p.unit === 1).length, info: n.note ?? '', status: n.status });
    }
  }
  const lines = [[headers.name, headers.model, headers.quantity, headers.kind, headers.ports, headers.place, ...(withInfo ? [headers.info] : []), ...(withStatus ? [headers.status] : [])]];
  for (const r of rows.values()) lines.push([r.name, r.model, String(r.quantity), r.kind, String(r.ports), r.place, ...(withInfo ? [r.info] : []), ...(withStatus ? [statusText(r.status ?? 'existing')] : [])]);
  return toCsv(lines);
}

const toCsv = (lines: string[][]) => lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';

export interface CableCsvHeaders {
  number: string;
  fromDevice: string;
  fromPlace: string;
  fromPort: string;
  toDevice: string;
  toPlace: string;
  toPort: string;
  signal: string;
  fromConnector: string;
  toConnector: string;
}

/**
 * 結線表(接続1本を1行)をCSVにする。出力側を接続元にする(入出力どうしは、線を引いた順)。
 * 並びは、接続元の機器の「上から下、左から右」、次にポートの並び順。
 * 同じ名称の機器が複数あるときは、行を区別できるように「名称 #1」のように番号を付ける。
 * unitLabel は、台数が複数の機器のポート名に「何台目か」を添える。
 */
export function buildCableCsv(doc: DiagramDocument, headers: CableCsvHeaders, unitLabel: (unit: number) => string): string {
  const rows: { order: number[]; cells: string[]; connectors: string[] }[] = [];
  // ページごとの機器の並びと、表に出す名前
  const pages = doc.pages.map((page) => {
    const nodes = [...page.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
    const total = new Map<string, number>();
    for (const n of nodes) total.set(n.label, (total.get(n.label) ?? 0) + 1);
    const seen = new Map<string, number>();
    const names = new Map<string, string>();
    for (const n of nodes) {
      const index = (seen.get(n.label) ?? 0) + 1;
      seen.set(n.label, index);
      names.set(n.id, total.get(n.label)! > 1 ? `${n.label} #${index}` : n.label);
    }
    return { page, nodes, names };
  });
  type PageRows = (typeof pages)[number];

  const end = (at: PageRows, ref: PortRef) => {
    const node = at.nodes.find((n) => n.id === ref.nodeId);
    const ports = node ? getNodePorts(doc, node) : [];
    const index = ports.findIndex((p) => p.id === ref.portId);
    return node && index >= 0 ? { at, node, port: ports[index], index } : undefined;
  };
  const portName = (node: DiagramNode, port: Port) => ((node.count ?? 1) > 1 ? `${port.label}(${unitLabel(port.unit)})` : port.label);
  const signalName = (id: string) => doc.signalTypes.find((s) => s.id === id)?.label ?? id;
  /** 同じ系統ならサブ信号の名前(線の色と同じ扱い)、系統が違えば両方を書く */
  const lineSignal = (a: Port, b: Port) => {
    const root = rootSignalId(doc.signalTypes, a.signalType);
    if (root !== rootSignalId(doc.signalTypes, b.signalType)) return `${signalName(a.signalType)} / ${signalName(b.signalType)}`;
    return signalName(a.signalType !== root ? a.signalType : b.signalType);
  };
  /** 場所。ページが複数ある図では、ページ名を先に書く */
  const place = (at: PageRows, node: DiagramNode) => [pages.length > 1 ? at.page.name : '', frameOfNode(at.page, node)?.label ?? ''].filter(Boolean).join(' / ');

  const addRow = (a: ReturnType<typeof end>, b: ReturnType<typeof end>) => {
    let from = a;
    let to = b;
    if (!from || !to) return; // 端が無い線は、確認事項で知らせる対象。表には出さない
    if (from.port.direction === 'in' || (to.port.direction === 'out' && from.port.direction !== 'out')) [from, to] = [to, from];
    rows.push({
      order: [pages.indexOf(from.at), from.at.nodes.indexOf(from.node), from.index, pages.indexOf(to.at), to.at.nodes.indexOf(to.node), to.index],
      connectors: [from.port.connector ?? '', to.port.connector ?? ''],
      cells: [
        from.at.names.get(from.node.id)!,
        place(from.at, from.node),
        portName(from.node, from.port),
        to.at.names.get(to.node.id)!,
        place(to.at, to.node),
        portName(to.node, to.port),
        lineSignal(from.port, to.port),
      ],
    });
  };

  for (const at of pages) for (const e of at.page.edges) addRow(end(at, e.from), end(at, e.to));
  for (const link of doc.links ?? []) {
    const a = pages.find((p) => p.page.id === link.from.pageId);
    const b = pages.find((p) => p.page.id === link.to.pageId);
    if (a && b) addRow(end(a, link.from), end(b, link.to));
  }
  rows.sort((a, b) => a.order.reduce((r, v, i) => r || v - b.order[i], 0));
  const head = [headers.number, headers.fromDevice, headers.fromPlace, headers.fromPort, headers.toDevice, headers.toPlace, headers.toPort, headers.signal];
  // コネクタの列は、書いた接続があるときだけ末尾に足す
  if (rows.some((r) => r.connectors.some(Boolean))) {
    head.push(headers.fromConnector, headers.toConnector);
    for (const r of rows) r.cells.push(...r.connectors);
  }
  return toCsv([head, ...rows.map((r, i) => [String(i + 1), ...r.cells])]);
}
