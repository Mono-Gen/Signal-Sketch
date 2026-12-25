import { ceilToGrid } from './grid';
import { HEADER_HEIGHT } from './portLayout';
import { BOTTOM_LABEL_ROW, SIDE_LABEL_EXTRA, TOP_LABEL_SHIFT } from './portMarker';
import { infoHeight } from './info';
import { STATUS_MARK_WIDTH } from './nodeStatus';
import { portLabel } from './ports';
import type { PortGroup, Side } from './types';

/** 文字幅の概算(全角は広め)。実測せず、レイアウトの下限を決めるためだけに使う */
export function estimateTextWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += /[　-鿿＀-￯]/.test(ch) ? 13 : 7.5;
  }
  return width;
}

/** 図の中の小さい文字(8px)の、おおよその幅 */
export const smallTextWidth = (text: string): number => estimateTextWidth(text) * 0.65;

/** 機器の下側にあける高さ(情報欄の帯と、下辺のポート・番号を避ける分)。左右のポートはこれより上に置く */
export function footerHeight(infoRows: number, hasBottomPorts: boolean, portLabels: boolean, grid: number): number {
  const bottom = hasBottomPorts ? (portLabels ? BOTTOM_LABEL_ROW : 0) : 0;
  if (infoRows === 0) return bottom > 0 ? ceilToGrid(bottom, grid) : 0;
  return ceilToGrid(infoHeight(infoRows) + infoBottomGap(hasBottomPorts, portLabels), grid);
}

/** 情報欄の帯と、機器の下端との間隔 */
export const infoBottomGap = (hasBottomPorts: boolean, portLabels: boolean): number => (!hasBottomPorts ? 3 : portLabels ? BOTTOM_LABEL_ROW : 8);

export interface SizeInput {
  /** 区分の文字(新設・撤去)を右上に出すか */
  status?: boolean;
  /** 情報欄の行 */
  info?: readonly string[];
  groups: readonly PortGroup[];
  label: string;
  model: string;
  grid: number;
  /** 名称の左に置くアイコンと余白の合計幅 */
  textInset?: number;
  /** 台数(ポートは台数ぶん並ぶ)。省略は1台 */
  units?: number;
  /** ポートの番号を図に出すか。出すなら、名前・アイコンと上下の番号が重ならない高さを下限にする */
  portLabels?: boolean;
}

const MIN_NODE_WIDTH = 120;
const MIN_NODE_HEIGHT = 50;
/**
 * 新しく置く機器の標準の高さ(最小より少し大きい)。ポート番号を出したときも、名前や上下の番号が重なりにくくする。
 * 下限(MIN_NODE_HEIGHT)は変えない: 変えると、保存済みの機器が、名前の変更などで勝手に大きくなる。
 */
export const DEFAULT_NODE_HEIGHT = 60;
const DEFAULT_TEXT_INSET = 24 + 14 + 12;
/** アイコンの高さと、その上の余白(画面・書き出しの描き方と同じ) */
const ICON_BLOCK = 8 + 24;
/** 名前(1行)の下端。上の余白6+行の高さ14 */
const TITLE_BOTTOM = 6 + 14;
/** 型番の行の高さ */
const MODEL_LINE = 14;

/** 左右のポート名の外側(マークと余白)と、左右の名前の間にあける幅 */
const PORT_LABEL_MARGIN = 12;
const PORT_LABEL_GAP = 16;

/** 1辺に出すポート名の、いちばん広い幅。名前がなければ 0 */
function widestPortLabel(groups: readonly PortGroup[], side: Side): number {
  let widest = 0;
  for (const g of groups) {
    if (g.side !== side) continue;
    for (let n = 1; n <= g.count; n++) widest = Math.max(widest, smallTextWidth(portLabel(g, n)));
  }
  return widest;
}

/** 1辺に並べるポートの枠数。グループの切れ目は1つ分あく(layoutPorts と同じ規則) */
function slotsOnSide(groups: readonly PortGroup[], side: Side, units: number): number {
  const used = groups.filter((g) => g.side === side && g.count > 0);
  if (used.length === 0) return 0;
  // 台ごとにグループが繰り返され、切れ目(台・グループの切替)ごとに1枠あく
  return units * used.reduce((sum, g) => sum + g.count, 0) + (units * used.length - 1);
}

/**
 * 機器の標準サイズ。ポートが1段に収まり、名称・型番が枠からはみ出さない大きさを、
 * グリッドの倍数で返す(設計書 5.1 の課題①)。layoutPorts の余白規則と対応している。
 */
export function autoNodeSize(input: SizeInput): { w: number; h: number } {
  const { groups, label, model, grid } = input;
  const inset = input.textInset ?? DEFAULT_TEXT_INSET;
  const units = input.units && input.units > 1 ? input.units : 1;

  const vertical = Math.max(slotsOnSide(groups, 'left', units), slotsOnSide(groups, 'right', units));
  const horizontal = Math.max(slotsOnSide(groups, 'top', units), slotsOnSide(groups, 'bottom', units));

  // 左右の辺: 開始位置(ヘッダ分。番号を出すときは、さらに下げる) + 間隔 x (枠数-1) + 終端の余白(1グリッド)
  const hasTopPorts = groups.some((g) => g.side === 'top' && g.count > 0);
  const headerExtra = input.portLabels ? SIDE_LABEL_EXTRA + (hasTopPorts ? TOP_LABEL_SHIFT : 0) : 0;
  const hasBottomPorts = groups.some((g) => g.side === 'bottom' && g.count > 0);
  const info = input.info ?? [];
  const footerExtra = footerHeight(info.length, hasBottomPorts, input.portLabels === true, grid);
  const neededH = vertical > 0 ? ceilToGrid(ceilToGrid(HEADER_HEIGHT + headerExtra, grid) + (vertical - 1) * grid + grid + footerExtra, grid) : 0;
  // 上下の辺: 両端1グリッドずつの余白 + 間隔 x (枠数-1)
  const neededPortW = horizontal > 0 ? (horizontal + 1) * grid : 0;
  const neededTextW = ceilToGrid(inset + Math.max(estimateTextWidth(label) + (input.status ? STATUS_MARK_WIDTH : 0), estimateTextWidth(model)), grid);

  // 番号を図に出すとき: 名前(と型番)・アイコンの下端が、下辺の番号の行に重ならない高さ。上辺に番号があれば、名前は下へずれる
  let neededLabelsH = 0;
  if (input.portLabels) {
    const hasTop = groups.some((g) => g.side === 'top' && g.count > 0);
    const hasBottom = groups.some((g) => g.side === 'bottom' && g.count > 0);
    if (hasBottom) neededLabelsH = ceilToGrid((hasTop ? TOP_LABEL_SHIFT : 0) + Math.max(ICON_BLOCK, TITLE_BOTTOM + (model.trim() !== '' ? MODEL_LINE : 0)) + BOTTOM_LABEL_ROW, grid);
  }

  // 左右のポート名が、機器の中で重ならない幅
  let neededSideLabelsW = 0;
  if (input.portLabels) {
    const names = widestPortLabel(groups, 'left') + widestPortLabel(groups, 'right');
    if (names > 0) neededSideLabelsW = ceilToGrid(names + 2 * PORT_LABEL_MARGIN + PORT_LABEL_GAP, grid);
  }

  // 情報欄: 名前・アイコンの下に帯が入る高さと、いちばん長い行が入る幅
  const neededInfoH = info.length > 0 ? ceilToGrid((hasTopPorts && input.portLabels ? TOP_LABEL_SHIFT : 0) + Math.max(ICON_BLOCK, TITLE_BOTTOM + (model.trim() !== '' ? MODEL_LINE : 0)) + footerExtra, grid) : 0;
  const neededInfoW = info.length > 0 ? ceilToGrid(Math.max(...info.map(smallTextWidth)) + 16, grid) : 0;

  return {
    w: Math.max(ceilToGrid(MIN_NODE_WIDTH, grid), neededTextW, neededPortW, neededSideLabelsW, neededInfoW),
    h: Math.max(ceilToGrid(MIN_NODE_HEIGHT, grid), neededH, neededLabelsH, neededInfoH),
  };
}
