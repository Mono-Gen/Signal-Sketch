import { rootSignalId } from '../model/diagnostics';
import { frameOfNode } from '../model/frames';
import type { Port } from '../model/ports';
import { getNodePorts, getTemplate } from '../model/query';
import type { DiagramDocument, DiagramNode, PortRef } from '../model/types';

export interface DeviceCsvHeaders {
  name: string;
  model: string;
  quantity: string;
  kind: string;
  ports: string;
  place: string;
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
export function buildDeviceCsv(doc: DiagramDocument, headers: DeviceCsvHeaders): string {
  const rows = new Map<string, { name: string; model: string; kind: string; place: string; quantity: number; ports: number }>();
  for (const page of doc.pages) {
    for (const n of page.nodes) {
      const kind = getTemplate(doc, n.templateId)?.name ?? '';
      const place = frameOfNode(page, n)?.label ?? '';
      const key = JSON.stringify([n.label, n.model, kind, place]);
      const row = rows.get(key);
      const qty = n.count ?? 1;
      if (row) row.quantity += qty;
      else rows.set(key, { name: n.label, model: n.model, kind, place, quantity: qty, ports: getNodePorts(doc, n).filter((p) => p.unit === 1).length });
    }
  }
  const lines = [[headers.name, headers.model, headers.quantity, headers.kind, headers.ports, headers.place]];
  for (const r of rows.values()) lines.push([r.name, r.model, String(r.quantity), r.kind, String(r.ports), r.place]);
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
}

/**
 * 結線表(接続1本を1行)をCSVにする。出力側を接続元にする(入出力どうしは、線を引いた順)。
 * 並びは、接続元の機器の「上から下、左から右」、次にポートの並び順。
 * 同じ名称の機器が複数あるときは、行を区別できるように「名称 #1」のように番号を付ける。
 * unitLabel は、台数が複数の機器のポート名に「何台目か」を添える。
 */
export function buildCableCsv(doc: DiagramDocument, headers: CableCsvHeaders, unitLabel: (unit: number) => string): string {
  const rows: { order: number[]; cells: string[] }[] = [];
  for (const page of doc.pages) {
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

    const end = (ref: PortRef) => {
      const node = nodes.find((n) => n.id === ref.nodeId);
      const ports = node ? getNodePorts(doc, node) : [];
      const index = ports.findIndex((p) => p.id === ref.portId);
      return node && index >= 0 ? { node, port: ports[index], index } : undefined;
    };
    const portName = (node: DiagramNode, port: Port) => ((node.count ?? 1) > 1 ? `${port.label}(${unitLabel(port.unit)})` : port.label);
    const signalName = (id: string) => doc.signalTypes.find((s) => s.id === id)?.label ?? id;
    /** 同じ系統ならサブ信号の名前(線の色と同じ扱い)、系統が違えば両方を書く */
    const lineSignal = (a: Port, b: Port) => {
      const root = rootSignalId(doc.signalTypes, a.signalType);
      if (root !== rootSignalId(doc.signalTypes, b.signalType)) return `${signalName(a.signalType)} / ${signalName(b.signalType)}`;
      return signalName(a.signalType !== root ? a.signalType : b.signalType);
    };

    for (const e of page.edges) {
      let from = end(e.from);
      let to = end(e.to);
      if (!from || !to) continue; // 端が無い線は、確認事項で知らせる対象。表には出さない
      if (from.port.direction === 'in' || (to.port.direction === 'out' && from.port.direction !== 'out')) [from, to] = [to, from];
      rows.push({
        order: [nodes.indexOf(from.node), from.index, nodes.indexOf(to.node), to.index],
        cells: [
          names.get(from.node.id)!,
          frameOfNode(page, from.node)?.label ?? '',
          portName(from.node, from.port),
          names.get(to.node.id)!,
          frameOfNode(page, to.node)?.label ?? '',
          portName(to.node, to.port),
          lineSignal(from.port, to.port),
        ],
      });
    }
  }
  rows.sort((a, b) => a.order.reduce((r, v, i) => r || v - b.order[i], 0));
  const head = [headers.number, headers.fromDevice, headers.fromPlace, headers.fromPort, headers.toDevice, headers.toPlace, headers.toPort, headers.signal];
  return toCsv([head, ...rows.map((r, i) => [String(i + 1), ...r.cells])]);
}
