import { frameTouchesRect, isCrossingDrag, polylineTouchesRect, rectsTouch, type Rect } from './crossingSelect';
import { Cell, CellState, ConnectionHandler, EventObject, GeometryChange, Graph, InternalEvent, Point, PopupMenuHandler, RubberBandHandler, SelectionCellsHandler, TooltipHandler, VertexHandler, getDefaultPlugins } from '@maxgraph/core';
import { t } from '../i18n';
import { smallTextWidth } from '../model/nodeSize';
import { STATUS_COLOR, STATUS_MARK_WIDTH } from '../model/nodeStatus';
import { findPortByRef, getNodePorts, headerShift, infoBand, layoutNodePorts } from '../model/query';
import { PORT_LABEL_SIZE } from '../model/portMarker';
import { connectionIssues } from '../model/diagnostics';
import type { BulkPlan } from '../model/bulkConnect';
import type { Port } from '../model/ports';
import type { DiagramDocument, Page } from '../model/types';
import type { PortRef, Side } from '../model/types';
import type { DocumentStore } from '../state/store';
import { DASH_PATTERN, lineStyleOf } from '../model/lineStyle';
import type { SignalType } from '../model/types';
import { DEFAULT_NOTE_FONT } from '../model/notes';
import { escapeHtml } from '../util/escapeHtml';
import { imageBox, isImageDataUri } from '../model/images';
import { iconDataUri } from './icons';
import { PortInteractions } from './portInteractions';
import { portTooltipHtml } from './portTooltip';
import { layoutLinkTags } from '../model/linkTags';
import { buildLookContext, edgeLook, portKey, portLook } from './portLook';
import type { LookContext } from './portLook';
import { FLAT_THEME, signalColor } from './theme';
import type { Theme } from './theme';
import { anchorScrollDelta, clampZoom } from './zoom';

/** 信号の線の種類を、maxGraph のスタイルへ変える(実線は何も足さない) */
function dashStyle(s: SignalType | undefined): { dashed?: boolean; dashPattern?: string } {
  const pattern = DASH_PATTERN[lineStyleOf(s)];
  return pattern ? { dashed: true, dashPattern: pattern } : {};
}

/** 画面からモデルへの要求。画面は状態を持たず、操作はすべてここ経由でモデルへ戻す */
export interface ViewCallbacks {
  /** 機器と枠の移動(枠を動かすと、中の機器も連れて動く。反映はモデル側) */
  onMove(moves: { id: string; x: number; y: number }[], frameMoves: { id: string; x: number; y: number }[], noteMoves: { id: string; x: number; y: number }[], tagMoves: { id: string; x: number; y: number }[]): void;
  /** 枠の変形(ハンドル操作)。位置とサイズ */
  onFrameResize(frameId: string, rect: { x: number; y: number; w: number; h: number }): void;
  /** メモの変形(ハンドル操作)。位置とサイズ */
  onNoteResize(noteId: string, rect: { x: number; y: number; w: number; h: number }): void;
  /** 線の経路を手で引き直した(ハンドル操作)。図の座標の点列。空なら、手動の経路を消した(自動配線へ戻る) */
  onEdgeRoute(edgeId: string, points: { x: number; y: number }[]): void;
  /** 機器の変形(ハンドル操作)。位置とサイズ。fitImage は Shift を押していたか(画像の縦横比に合わせる) */
  onNodeResize(nodeId: string, rect: { x: number; y: number; w: number; h: number }, fitImage: boolean): void;
  onConnect(from: PortRef, to: PortRef): void;
  /** ポートを別の辺・位置へ動かす要求(位置は辺に沿った座標。丸めと吸着はモデル側) */
  onPortMove(nodeId: string, portId: string, side: Side, pos: number): boolean;
  /** 選んだ複数のポート(同じ機器・同じ辺)を、掴んだポートに合わせてまとめて動かす要求。動かせたら true */
  onPortsMove(nodeId: string, portIds: string[], grabbedId: string, side: Side, pos: number): boolean;
  /** 利用者が選択を変えたとき(描き直しに伴う一時的な解除では呼ばない) */
  onSelectionChange(): void;
  /** ページ跨ぎの札をダブルクリックした(相手のページへ移る) */
  onOpenLink(linkId: string): void;
  /** 枠でポートを選んだとき(選んだ数。0 は解除) */
  onPortsSelected(count: number): void;
  /** 選んだポートを、別のポートへまとめてつなぐ操作(割り当ては計画済み。反映はモデル側) */
  onBulkConnect(plan: BulkPlan): void;
}

let nodeConstrainPatched = false;

/**
 * 機器(セルID が n: で始まる)の変形だけ、maxGraph 標準の「Shift で縦横比を固定する」を無効にする。
 * VertexHandler は枠などと共通なので、プロトタイプ全体を書き換えずに、機器のときだけ false を返す関数へ差し替える(一度だけ)。
 */
function patchNodeConstrainedEvent(): void {
  if (nodeConstrainPatched) return;
  nodeConstrainPatched = true;
  const original = VertexHandler.prototype.isConstrainedEvent;
  VertexHandler.prototype.isConstrainedEvent = function (this: VertexHandler, me) {
    const id = this.state.cell?.getId();
    return typeof id === 'string' && id.startsWith('n:') ? false : original.call(this, me);
  };
}

/** 撤去の×印(機器の大きさの画像) */
const crossDataUri = (w: number, h: number): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="M0 0L${w} ${h}M${w} 0L0 ${h}" stroke="${STATUS_COLOR}" stroke-width="1.5" fill="none"/></svg>`)}`;

const SIDE_TO_CONSTRAINT = { left: 'west', right: 'east', top: 'north', bottom: 'south' } as const;

/**
 * モデル(DocumentStore)を maxGraph で描く。モデルが正本で、画面の変更はモデルへ反映してから描き直す。
 * セルIDは種類ごとの接頭辞を付け、機器ID・ポートIDと衝突しないようにする。
 */
export class DiagramView {
  private readonly graph: Graph;
  private readonly portDecorations = new WeakSet<Cell>();
  private readonly portInfo = new Map<string, PortRef>();
  private readonly nodeByCell = new Map<string, string>();
  /** 直前のポインタ操作を離したとき、Shift が押されていたか(機器の変形で、画像の縦横比に合わせるかの判定) */
  private shiftAtRelease = false;
  private readonly edgeByCell = new Map<string, string>();
  /** ページ跨ぎの札(セルID x:接続ID)と、接続ID */
  private readonly linkByCell = new Map<string, string>();
  private readonly frameByCell = new Map<string, string>();
  private readonly noteByCell = new Map<string, string>();
  private readonly portLabels = new Map<string, string>();
  private rendering = false;
  private zoom = 1;
  /** ポートへの操作(移動・枠選択・一括接続・候補の強調・ホバー)と、その重ね描き */
  private readonly ports: PortInteractions;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: DocumentStore,
    private readonly callbacks: ViewCallbacks,
    private theme: Theme = FLAT_THEME,
  ) {
    // 範囲選択(何もない場所のドラッグで、完全に囲んだ機器・枠・線を選ぶ)は標準では無効なので、プラグインとして足す
    this.graph = new Graph(container, undefined, [...getDefaultPlugins(), RubberBandHandler]);
    this.configure();
    this.restrictRubberBandToPrimaryButton();
    this.installCrossingSelection();
    this.ports = new PortInteractions(
      {
        container,
        store,
        getTheme: () => this.theme,
        getZoom: () => this.zoom,
        clientToGraph: (x, y) => this.clientToGraph(x, y),
        graphToScreen: (p) => this.graphToScreen(p),
        cellIdAt: (ev) => this.cellIdAt(ev),
        portRefOfCell: (id) => this.portInfo.get(id),
        isFrameCell: (id) => this.frameByCell.has(id),
        clearGraphSelection: () => this.graph.clearSelection(),
        cancelConnection: () => (this.graph.getPlugin('ConnectionHandler') as ConnectionHandler).reset(),
      },
      callbacks,
    );
  }

  /** 選択中の機器・接続のID(モデル側のID) */
  getSelection(): { nodeIds: string[]; edgeIds: string[]; linkIds: string[]; frameIds: string[]; noteIds: string[] } {
    const linkIds: string[] = [];
    const nodeIds: string[] = [];
    const edgeIds: string[] = [];
    const frameIds: string[] = [];
    const noteIds: string[] = [];
    for (const c of this.graph.getSelectionCells()) {
      const id = c.getId() as string;
      const n = this.nodeByCell.get(id);
      const e = this.edgeByCell.get(id);
      const f = this.frameByCell.get(id);
      if (n) nodeIds.push(n);
      if (e) edgeIds.push(e);
      const x = this.linkByCell.get(id);
      if (x) linkIds.push(x);
      if (f) frameIds.push(f);
      const m = this.noteByCell.get(id);
      if (m) noteIds.push(m);
    }
    return { nodeIds, edgeIds, linkIds, frameIds, noteIds };
  }

  /** 画面の自動配線が決めた各接続の経路(端点を含む。SVG出力で使う)。接続ID → 点列 */
  getEdgePoints(): Map<string, { x: number; y: number }[]> {
    const result = new Map<string, { x: number; y: number }[]>();
    const view = this.graph.getView();
    const scale = view.getScale();
    const tr = view.getTranslate();
    // 状態の座標は「(図の座標+平行移動)×拡大率」。拡大していても図の座標へ戻す(小数の誤差は丸める)
    const back = (v: number, t: number) => Math.round((v / scale - t) * 1000) / 1000;
    for (const [cellId, edgeId] of this.edgeByCell) {
      const cell = this.graph.getDataModel().getCell(cellId);
      const state = cell ? view.getState(cell) : null;
      const pts = state?.absolutePoints.filter((p): p is NonNullable<typeof p> => p != null);
      if (pts && pts.length >= 2) result.set(edgeId, pts.map((p) => ({ x: back(p.x, tr.x), y: back(p.y, tr.y) })));
    }
    return result;
  }

  /** 現在の拡大率(1 = 100%) */
  getZoom(): number {
    return this.zoom;
  }

  /**
   * 拡大率を変える。画面(コンテナ)の大きさも拡大率に合わせるので、はみ出した分は外側のスクロールで見る。
   * 図のデータ(座標)は変えない。anchor(画面上の位置)を与えると、その下の図の点を動かさない。
   */
  setZoom(zoom: number, anchor?: { clientX: number; clientY: number }, scroller?: HTMLElement): void {
    const next = clampZoom(zoom);
    if (next === this.zoom) return;
    const old = this.zoom;
    const at = anchor ? this.clientToGraph(anchor.clientX, anchor.clientY) : null;
    this.zoom = next;
    this.applySize();
    this.graph.getView().setScale(next);
    if (at && scroller) {
      const d = anchorScrollDelta(at, old, next);
      scroller.scrollLeft += d.dx;
      scroller.scrollTop += d.dy;
    }
    this.ports.onZoomChanged();
    this.onZoomChange?.(next);
  }

  /** コンテナの大きさを「ページの大きさ × 拡大率」に合わせる(ページの大きさはモデルが正本) */
  private applySize(): void {
    const size = this.store.page.size;
    this.container.style.width = `${size.w * this.zoom}px`;
    this.container.style.height = `${size.h * this.zoom}px`;
  }

  /** 拡大率が変わったときの通知(ツールバーの表示更新など) */
  onZoomChange?: (zoom: number) => void;

  /** 選択をすべて外す(パネルを、確認事項と凡例の表示に戻す) */
  clearSelection(): void {
    this.graph.clearSelection();
  }

  /** 機器・枠・接続の選択を、まとめて置き換える(右クリックの前の選択を戻すのに使う。存在しないIDは無視する) */
  setSelection(sel: { nodeIds: readonly string[]; edgeIds: readonly string[]; linkIds?: readonly string[]; frameIds: readonly string[]; noteIds?: readonly string[] }): void {
    const model = this.graph.getDataModel();
    const ids = [...sel.nodeIds.map((id) => `n:${id}`), ...sel.frameIds.map((id) => `g:${id}`), ...(sel.noteIds ?? []).map((id) => `t:${id}`), ...sel.edgeIds.map((id) => `e:${id}`), ...(sel.linkIds ?? []).map((id) => `x:${id}`)];
    this.graph.setSelectionCells(ids.map((id) => model.getCell(id)).filter((c): c is Cell => c != null));
  }

  /** 指定した機器・枠をまとめて選択する(貼り付けた直後の選択に使う) */
  selectItems(nodeIds: readonly string[], frameIds: readonly string[], noteIds: readonly string[] = []): void {
    const model = this.graph.getDataModel();
    const cells = [...nodeIds.map((id) => model.getCell(`n:${id}`)), ...frameIds.map((id) => model.getCell(`g:${id}`)), ...noteIds.map((id) => model.getCell(`t:${id}`))].filter((c): c is Cell => Boolean(c));
    this.graph.setSelectionCells(cells);
  }

  /** 指定した接続を選択する(モデル側のID。ページ跨ぎの接続は札)。確認事項の一覧から該当の線へ移るために使う */
  selectEdge(edgeId: string): void {
    const model = this.graph.getDataModel();
    const cell = model.getCell(`e:${edgeId}`) ?? model.getCell(`x:${edgeId}`);
    if (cell) this.graph.setSelectionCell(cell);
  }

  /** 指定した枠を選択する(モデル側のID) */
  selectFrame(frameId: string): void {
    const cell = this.graph.getDataModel().getCell(`g:${frameId}`);
    if (cell) this.graph.setSelectionCell(cell);
  }

  /** 指定したメモを選択する(モデル側のID) */
  selectNote(noteId: string): void {
    const cell = this.graph.getDataModel().getCell(`t:${noteId}`);
    if (cell) this.graph.setSelectionCell(cell);
  }

  /** 指定した機器を選択する(モデル側のID) */
  selectNode(nodeId: string): void {
    const cell = this.graph.getDataModel().getCell(`n:${nodeId}`);
    if (cell) this.graph.setSelectionCell(cell);
  }

  /** 指定した機器を、まとめて選択する(モデル側のID) */
  selectNodes(nodeIds: readonly string[]): void {
    const model = this.graph.getDataModel();
    const cells = nodeIds.map((id) => model.getCell(`n:${id}`)).filter((c): c is Cell => c != null);
    this.graph.setSelectionCells(cells);
  }

  /** 機器・枠・線をすべて選択する */
  selectAll(): void {
    const model = this.graph.getDataModel();
    const ids = [...this.nodeByCell.keys(), ...this.frameByCell.keys(), ...this.noteByCell.keys(), ...this.edgeByCell.keys(), ...this.linkByCell.keys()];
    this.graph.setSelectionCells(ids.map((id) => model.getCell(id)).filter((c): c is Cell => c != null));
  }

  /** 画面上の座標(clientX/Y)を、図の座標へ変換する */
  clientToGraph(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.container.getBoundingClientRect();
    const tr = this.graph.getView().getTranslate();
    return {
      x: (clientX - r.left - this.container.clientLeft + this.container.scrollLeft) / this.zoom - tr.x,
      y: (clientY - r.top - this.container.clientTop + this.container.scrollTop) / this.zoom - tr.y,
    };
  }

  /**
   * 範囲選択は、主ボタン(左)のドラッグだけで始める。maxGraph の既定はボタンを問わないので、
   * 中ボタンの画面移動(zoomControls)や右ボタンまで範囲選択を始めてしまい、離した位置で選択が置き換わる。
   */
  private restrictRubberBandToPrimaryButton(): void {
    const rb = this.graph.getPlugin('RubberBandHandler') as RubberBandHandler;
    const original = rb.mouseDown.bind(rb);
    rb.mouseDown = (sender, me) => {
      if (me.getEvent().button !== 0) return;
      original(sender, me);
    };
  }

  /**
   * 範囲選択を CAD と同じにする。左から右へのドラッグは、完全に囲んだものだけを選ぶ(従来どおり)。
   * 右から左へのドラッグは、範囲に触れたものを選ぶ(交差選択)。配線だけをまとめて選ぶとき、
   * 線を横切るように右から左へ引けば、両端の機器は選ばれない。枠は輪郭に触れたときだけ選ぶ。
   * 枠の見た目も、交差選択は破線・緑(index.html の .mxRubberband.crossing)にして区別する。
   */
  private installCrossingSelection(): void {
    const rb = this.graph.getPlugin('RubberBandHandler') as RubberBandHandler;
    let crossing = false;
    const update = rb.update.bind(rb);
    rb.update = (x, y) => {
      crossing = rb.first ? isCrossingDrag(rb.first.x, x) : false;
      update(x, y);
      rb.div?.classList.toggle('crossing', crossing);
    };
    const execute = rb.execute.bind(rb);
    rb.execute = (evt) => {
      if (!crossing) {
        execute(evt);
        return;
      }
      crossing = false;
      const cells = this.cellsTouching({ x: rb.x, y: rb.y, w: rb.width, h: rb.height });
      this.graph.selectCellsForEvent(cells, evt);
    };
  }

  /** 範囲に触れている、選べるセル(機器・メモは範囲、枠は輪郭、線は経路で判定する) */
  private cellsTouching(r: Rect): Cell[] {
    const result: Cell[] = [];
    const parent = this.graph.getDefaultParent();
    for (const cell of parent.getChildren()) {
      const state = this.graph.getView().getState(cell);
      if (!state || !cell.isVisible() || !this.graph.isCellSelectable(cell)) continue;
      const id = cell.getId() as string;
      const box = { x: state.x, y: state.y, w: state.width, h: state.height };
      let hit = false;
      if (this.edgeByCell.has(id)) {
        const pts = state.absolutePoints.filter((p): p is Point => p !== null);
        hit = polylineTouchesRect(pts, r);
      } else if (this.frameByCell.has(id)) {
        hit = frameTouchesRect(box, r);
      } else {
        hit = rectsTouch(box, r);
      }
      if (hit) result.push(cell);
    }
    return result;
  }

  private configure(): void {
    const g = this.graph;
    const getCellAt = g.getCellAt.bind(g);
    g.getCellAt = (x, y, parent, vertices, edges, ignore) => getCellAt(x, y, parent, vertices, edges,
      (state: CellState, px: number, py: number) => this.portDecorations.has(state.cell) || Boolean(ignore?.(state, px, py)));
    g.setConnectable(true);
    // maxGraph のパン(右ドラッグ等)は表示の平行移動を変え、座標変換を狂わせるので使わない。
    // 移動は外側のスクロール(スクロールバー・ホイール・中ボタンドラッグ)で行う。
    g.setPanning(false);
    g.setCellsResizable(true); // 変形できるのは枠だけ(下の isCellResizable)
    // 標準の Ctrl+ドラッグ複製は、アプリのデータに入らず、選択も削除もできない幽霊を作る。使わない
    // (複製は Ctrl+C / Ctrl+V / Ctrl+D で、データとして行う)。
    g.setCellsCloneable(false);
    g.isCloneEvent = () => false;
    // クリックで選択に足す/外す操作は、Ctrl(Mac は Cmd)に加えて Shift でも行えるようにする
    g.isToggleEvent = (evt: MouseEvent) => evt.ctrlKey || evt.metaKey || evt.shiftKey;
    g.setHtmlLabels(true);
    g.setTooltips(true);
    // ポートは機器の辺の上に中心を置く(半分は機器の外へはみ出す)ため、
    // 子セルを親の枠内へ押し込む補正を切る。入れたままだと左辺・上辺のポートだけが
    // 4px内側へずれ、辺の中央にあるはずの頂点が当たり判定から外れる(実ブラウザの検証で判明)。
    g.setConstrainChildren(false);
    // 同じ理由で、子セルを入れた親を、子に合わせて広げる補正も切る。入れたままだと、右辺・下辺のポートが
    // 機器の枠を幅・高さとも4px広げ、右辺・下辺のポートだけが枠の内側へ4px寄って見える(左辺・上辺は辺の上)。
    // 画像の書き出しは、広げない大きさで描くため、画面と書き出しも食い違っていた(実ブラウザの検証で判明)。
    g.setExtendParents(false);
    g.setExtendParentsOnAdd(false);
    g.setAllowDanglingEdges(false); // 何もない所へ離した線を残さない
    g.setCellsDisconnectable(false); // 線の端を勝手に外せないようにする
    // 折りたたみは使わない(isCellFoldable)。有効のままだと、子(ポート・アイコン)を持つ機器ごとに、折りたたみの印の画像
    // (./expanded.gif)を読みに行く。画像ファイルは同梱していないため、存在しないファイルへの読み込みが機器の数だけ起きる。
    g.isCellFoldable = () => false;

    const edgeStyle = g.getStylesheet().getDefaultEdgeStyle();
    edgeStyle.edgeStyle = 'orthogonalEdgeStyle';
    edgeStyle.endArrow = 'none';
    edgeStyle.rounded = true;

    // 動かせる・選べるのは機器と枠。ポート・アイコンは機器と一緒に扱う。変形できるのは枠だけ
    g.isCellMovable = (cell: Cell) => {
      const id = cell.getId() as string;
      return this.nodeByCell.has(id) || this.frameByCell.has(id) || this.noteByCell.has(id) || this.linkByCell.has(id);
    };
    // 枠は常に変形できる。機器は、1つだけ選んでいるときに変形できる(複数選択では、動かすだけ)。ポートやアイコンは変形しない
    g.isCellResizable = (cell: Cell) => {
      const id = cell.getId() as string;
      return this.frameByCell.has(id) || ((this.nodeByCell.has(id) || this.noteByCell.has(id)) && g.getSelectionCount() <= 1);
    };
    // maxGraph 標準は、Shift を押した変形で、最初の縦横比を固定する。機器では「画像の縦横比に合わせる」(名前の行と余白が固定なので、
    // 一定の比率にはならない)をモデルが決めるので、機器だけは標準の固定を使わない(Shift でも、ドラッグした大きさをそのまま渡す)。
    // 枠は従来どおり(Shift で縦横比を固定)
    patchNodeConstrainedEvent();
    this.applyDragPreviewColor();
    // 複数選択のときは、変形のハンドルを出さない(標準の設定: 選択が maxCells 個未満のときだけハンドルを作る)。
    // ハンドルは、選択が変わっても、すでに選ばれていたセルのものが使い回されるので、1つだけの選択から複数選択に変わったときは作り直す
    const handlers = g.getPlugin('SelectionCellsHandler') as SelectionCellsHandler | undefined;
    if (handlers) {
      (handlers as unknown as { maxCells: number }).maxCells = 2;
      handlers.maxHandlers = 2;
    }
    let wasSingle = true;
    g.getSelectionModel().addListener(InternalEvent.CHANGE, () => {
      const single = g.getSelectionCount() <= 1;
      if (single === wasSingle) return;
      wasSingle = single;
      handlers?.reset();
      handlers?.refresh();
    });
    // 変形のドラッグを離したとき、Shift を押していたか(ハンドルのドラッグ中は押し続けているので、離す時点の状態で足りる)
    this.container.addEventListener('pointerup', (ev) => (this.shiftAtRelease = ev.shiftKey), true);
    g.isCellSelectable = (cell: Cell) => {
      const id = cell.getId() as string;
      return this.nodeByCell.has(id) || this.edgeByCell.has(id) || this.linkByCell.has(id) || this.frameByCell.has(id) || this.noteByCell.has(id);
    };
    // 札の文字は接続先から作るので、その場で書き換えさせない
    const isCellEditable = g.isCellEditable.bind(g);
    g.isCellEditable = (cell: Cell) => !this.linkByCell.has(cell.getId() as string) && isCellEditable(cell);
    g.addListener(InternalEvent.DOUBLE_CLICK, (_sender: unknown, evt: EventObject) => {
      const cell = evt.getProperty('cell') as Cell | null;
      const linkId = cell ? this.linkByCell.get(cell.getId() as string) : undefined;
      if (linkId) setTimeout(() => this.callbacks.onOpenLink(linkId), 0);
    });
    // maxGraph 標準のポップアップメニュー処理は、右ボタンを離したときに選択を変えてしまう(複数選択が子セル1つになる)。
    // 右クリックのメニューはアプリ側(ui/contextMenu)が出すので、標準の処理は止める
    (g.getPlugin('PopupMenuHandler') as PopupMenuHandler | undefined)?.setEnabled(false);
    const tooltip = g.getPlugin('TooltipHandler') as TooltipHandler;
    tooltip.getTooltipForCell = (cell: Cell) => this.portLabels.get(cell.getId() as string) ?? '';

    // 線のハンドルで経路を引き直すと、線のセルの形状(中継点)が変わる。それをモデルへ書き戻す(描き直しや保存で消えないように)。
    // 描き直しの最中の変更(こちらがモデルから中継点を設定したとき)は、利用者の操作ではないので無視する
    g.getDataModel().addListener(InternalEvent.CHANGE, (_sender: unknown, evt: EventObject) => {
      if (this.rendering) return;
      const changes = ((evt.getProperty('edit') as { changes?: unknown[] } | undefined)?.changes ?? []) as unknown[];
      for (const change of changes) {
        if (!(change instanceof GeometryChange)) continue;
        const cell = change.cell as Cell | null;
        const edgeId = cell ? this.edgeByCell.get(cell.getId() as string) : undefined;
        if (!edgeId || !cell) continue;
        const points = (cell.getGeometry()?.points ?? []).map((p) => ({ x: p.x, y: p.y }));
        const saved = this.store.page.edges.find((e) => e.id === edgeId)?.waypoints ?? [];
        const unchanged = saved.length === points.length && saved.every((p, i) => Math.abs(p.x - points[i].x) < 1e-6 && Math.abs(p.y - points[i].y) < 1e-6);
        if (!unchanged) setTimeout(() => this.callbacks.onEdgeRoute(edgeId, points), 0);
      }
    });

    g.addListener(InternalEvent.CELLS_MOVED, (_sender: unknown, evt: EventObject) => {
      const cells = (evt.getProperty('cells') ?? []) as Cell[];
      const moves: { id: string; x: number; y: number }[] = [];
      const frameMoves: { id: string; x: number; y: number }[] = [];
      const noteMoves: { id: string; x: number; y: number }[] = [];
      const tagMoves: { id: string; x: number; y: number }[] = [];
      for (const c of cells) {
        const cellId = c.getId() as string;
        const geo = c.getGeometry();
        if (!geo) continue;
        const nodeId = this.nodeByCell.get(cellId);
        const frameId = this.frameByCell.get(cellId);
        if (nodeId) moves.push({ id: nodeId, x: geo.x, y: geo.y });
        if (frameId) frameMoves.push({ id: frameId, x: geo.x, y: geo.y });
        const noteId = this.noteByCell.get(cellId);
        if (noteId) noteMoves.push({ id: noteId, x: geo.x, y: geo.y });
        const linkId = this.linkByCell.get(cellId);
        if (linkId) tagMoves.push({ id: linkId, x: geo.x, y: geo.y });
      }
      // イベント処理中に描き直さないよう、次のタスクでモデルへ反映する
      if (moves.length > 0 || frameMoves.length > 0 || noteMoves.length > 0 || tagMoves.length > 0) setTimeout(() => this.callbacks.onMove(moves, frameMoves, noteMoves, tagMoves), 0);
    });

    g.addListener(InternalEvent.CELLS_RESIZED, (_sender: unknown, evt: EventObject) => {
      // 描き直しの最中の通知(子のセルを足したときの、親の大きさの補正など)は、利用者の変形ではない。
      // 反映すると、モデルの更新 → 描き直し → 通知 … と繰り返して止まらなくなる
      if (this.rendering) return;
      const cells = (evt.getProperty('cells') ?? []) as Cell[];
      for (const c of cells) {
        const id = c.getId() as string;
        const frameId = this.frameByCell.get(id);
        const nodeId = this.nodeByCell.get(id);
        const geo = c.getGeometry();
        const noteId = this.noteByCell.get(id);
        if (noteId && geo) setTimeout(() => this.callbacks.onNoteResize(noteId, { x: geo.x, y: geo.y, w: geo.width, h: geo.height }), 0);
        if (frameId && geo) setTimeout(() => this.callbacks.onFrameResize(frameId, { x: geo.x, y: geo.y, w: geo.width, h: geo.height }), 0);
        const model = nodeId ? this.store.page.nodes.find((n) => n.id === nodeId) : undefined;
        const unchanged = model && geo && model.x === geo.x && model.y === geo.y && model.w === geo.width && model.h === geo.height;
        if (unchanged) {
          // ハンドルを押しただけで動かさなかった。何も変えない(元に戻すの履歴に、変化のない操作を積まない)
        } else if (nodeId && geo && g.getSelectionCount() > 1) {
          setTimeout(() => this.render(), 0); // 複数選択の変形は受け付けない(ハンドルは出ないが、念のため。画面を元の大きさに戻す)
        } else if (nodeId && geo) {
          const fit = this.shiftAtRelease;
          setTimeout(() => this.callbacks.onNodeResize(nodeId, { x: geo.x, y: geo.y, w: geo.width, h: geo.height }, fit), 0);
        }
      }
    });

    g.getSelectionModel().addListener(InternalEvent.CHANGE, () => {
      if (!this.rendering) this.callbacks.onSelectionChange();
    });

    const ch = g.getPlugin('ConnectionHandler') as ConnectionHandler;
    // 接続のドラッグが始まったら、つなぎ先の候補を強調し、終わったら消す(ポートのセルのスタイルは変えない)
    ch.addListener(InternalEvent.START, (_sender: unknown, evt: EventObject) => {
      const state = evt.getProperty('state') as CellState | undefined;
      this.ports.beginCandidates(state?.cell ? this.portInfo.get(state.cell.getId() as string) : undefined);
    });
    ch.addListener(InternalEvent.RESET, () => this.ports.endCandidates());
    ch.addListener(InternalEvent.CONNECT, (_sender: unknown, evt: EventObject) => {
      const edge = evt.getProperty('cell') as Cell;
      const from = edge.source ? this.portInfo.get(edge.source.getId() as string) : undefined;
      const to = edge.target ? this.portInfo.get(edge.target.getId() as string) : undefined;
      if (from && to) setTimeout(() => this.callbacks.onConnect(from, to), 0);
    });
  }

  /** 表示のテーマ(ライト/ダーク)を切り替えて描き直す。図のデータは変わらない */
  setTheme(theme: Theme): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.applyDragPreviewColor();
    this.render();
  }

  /** ドラッグ中の移動先の枠線(maxGraph 標準は黒)を、テーマに合わせる。ダークでは黒が背景に埋もれるため */
  private applyDragPreviewColor(): void {
    const handler = this.graph.getPlugin('SelectionHandler') as unknown as { previewColor: string } | undefined;
    if (handler) handler.previewColor = this.theme.dragPreview;
  }

  /**
   * モデルの現在の状態で描き直す。描き直しで選択が一度外れても、利用者の選択は保つ
   * (プロパティパネルが消えないように)。途中で失敗しても、選択イベントの抑止は必ず解く。
   */
  /** 前回描いたページ */
  private renderedPage: string | null = null;

  render(): void {
    this.ports.onRender(); // 描き直しで位置や接続が変わるため、ポートの選択とホバーは持ち越さない
    // ページを切り替えたときは、選択を持ち越さない(IDはページごとに重なりうる)
    const previous = this.renderedPage === this.store.pageId ? this.getSelection() : { nodeIds: [], edgeIds: [], linkIds: [], frameIds: [], noteIds: [] };
    if (this.renderedPage !== this.store.pageId) this.graph.clearSelection();
    this.renderedPage = this.store.pageId;
    this.rendering = true;
    try {
      this.draw();
      const model = this.graph.getDataModel();
      const restore = [
        ...previous.nodeIds.map((id) => model.getCell(`n:${id}`)),
        ...previous.edgeIds.map((id) => model.getCell(`e:${id}`)),
        ...previous.linkIds.map((id) => model.getCell(`x:${id}`)),
        ...previous.frameIds.map((id) => model.getCell(`g:${id}`)),
        ...previous.noteIds.map((id) => model.getCell(`t:${id}`)),
      ].filter((c): c is Cell => Boolean(c));
      this.graph.setSelectionCells(restore);
    } finally {
      this.rendering = false;
    }
    this.callbacks.onSelectionChange();
  }

  /** モデルの現在の状態で、maxGraph のセルを作り直す。重なり順と、ポートの接続先の受け渡しが順序に依存するため、呼ぶ順を変えない */
  private draw(): void {
    const doc = this.store.doc;
    const page = this.store.page;
    const g = this.graph;
    const look = buildLookContext(doc, page, this.theme); // 線と接続済みポートの色の決定。画像の書き出しと共有する

    this.applySize(); // ページの大きさが変わった場合に追随する
    g.setGridEnabled(doc.grid.enabled);
    g.setGridSize(doc.grid.size);

    const decorations: Cell[] = [];
    g.batchUpdate(() => {
      g.removeCells(g.getChildCells(g.getDefaultParent(), true, true), true);
      this.portInfo.clear();
      this.nodeByCell.clear();
      this.edgeByCell.clear();
      this.linkByCell.clear();
      this.frameByCell.clear();
      this.noteByCell.clear();
      this.portLabels.clear();

      const groupCells = this.drawFrames(page);
      this.drawNotes(page);
      const portCells = this.drawNodes(doc, page, look, decorations);
      const edgeCells = this.drawEdges(doc, page, look, portCells);
      this.applyZOrder(edgeCells, groupCells);
      this.drawLinkTags(doc, page, look);
    });
    // 描画状態を取れるのは、更新を終えたあと
    this.markDecorations(decorations);
  }

  /** グループの枠(点線の枠と名前)。作ったセルを返す */
  private drawFrames(page: Page): Cell[] {
    const g = this.graph;
    const parent = g.getDefaultParent();
    const th = this.theme;
    const groupCells: Cell[] = [];
    for (const grp of page.groups) {
      const cell = g.insertVertex({
        parent,
        id: `g:${grp.id}`,
        value: escapeHtml(grp.label),
        position: [grp.x, grp.y],
        size: [grp.w, grp.h],
        style: {
          shape: 'rectangle',
          rounded: true,
          absoluteArcSize: true,
          arcSize: 14,
          dashed: true,
          fillColor: 'none',
          strokeColor: th.groupStroke,
          fontColor: th.groupStroke,
          fontStyle: 1,
          verticalAlign: 'top',
          align: 'left',
          spacingLeft: 14,
          spacingTop: 4,
        },
      });
      cell.setConnectable(false);
      this.frameByCell.set(`g:${grp.id}`, grp.id);
      groupCells.push(cell);
    }
    return groupCells;
  }

  /** メモ(文字だけ) */
  private drawNotes(page: Page): void {
    const g = this.graph;
    const parent = g.getDefaultParent();
    const th = this.theme;
    // メモ: 文字だけ(枠も背景もない)。つかめる範囲は、透明な塗りで確保する(塗りが無いと、文字のない所を押しても選べない)
    for (const note of page.notes ?? []) {
      const cell = g.insertVertex({
        parent,
        id: `t:${note.id}`,
        value: escapeHtml(note.text).replace(/\n/g, '<br>'),
        position: [note.x, note.y],
        size: [note.w, note.h],
        style: {
          shape: 'rectangle',
          fillColor: '#ffffff',
          fillOpacity: 0,
          strokeColor: 'none',
          fontColor: note.color ?? th.nodeText,
          fontSize: note.fontSize ?? DEFAULT_NOTE_FONT,
          whiteSpace: 'wrap',
          overflow: 'hidden',
          align: 'left',
          verticalAlign: 'top',
          spacingLeft: 2,
          spacingTop: 2,
        },
      });
      cell.setConnectable(false);
      this.noteByCell.set(`t:${note.id}`, note.id);
    }
  }

  /** 機器・アイコン(画像)・ポート・外枠・番号。ポートのセルを `nodeId/portId` で返す(線の接続先に使う) */
  private drawNodes(doc: DiagramDocument, page: Page, look: LookContext, decorations: Cell[]): Map<string, Cell> {
    const g = this.graph;
    const parent = g.getDefaultParent();
    const th = this.theme;
    const portCells = new Map<string, Cell>();
    for (const n of page.nodes) {
      const tpl = doc.deviceTemplates.find((x) => x.id === n.templateId);
      const kind = tpl?.kind ?? 'generic';
      const shape = tpl?.shape ?? 'roundRect';
      // 画像のある機器は、小さなアイコンの代わりに画像を出す(画像が壊れている・無いときは、アイコンのまま)
      const imageUri = n.imageId ? doc.assets?.[n.imageId] : undefined;
      const image = isImageDataUri(imageUri) ? imageUri : undefined;
      const shift = headerShift(doc, n); // 上辺の番号を出すときは、名前とアイコンを下へずらす
      const countText = n.count ? ` ${t('node.count', { count: n.count })}` : '';
      const modelLine = n.model || countText ? `<br><span style="font-size:11px;font-weight:normal;color:${th.modelText}">${escapeHtml(n.model)}${escapeHtml(countText)}</span>` : '';
      const nodeCell = g.insertVertex({
        parent,
        id: `n:${n.id}`,
        value: `<b${n.status ? ` style="color:${STATUS_COLOR}"` : ''}>${escapeHtml(n.label)}</b>${modelLine}`,
        position: [n.x, n.y],
        size: [n.w, n.h],
        style: {
          shape: shape === 'ellipse' ? 'ellipse' : 'rectangle',
          rounded: shape === 'roundRect',
          absoluteArcSize: true,
          arcSize: 6,
          fillColor: th.nodeFill,
          strokeColor: n.status ? STATUS_COLOR : th.nodeStroke,
          strokeWidth: n.status ? th.nodeStrokeWidth + 0.6 : th.nodeStrokeWidth,
          dashed: n.status === 'removed',
          fontColor: th.nodeText,
          fontSize: 12,
          whiteSpace: 'wrap',
          overflow: 'hidden',
          verticalAlign: 'top',
          align: 'left',
          spacingLeft: image ? 14 : th.iconSize + 14,
          spacingTop: 6 + shift,
        },
      });
      nodeCell.setConnectable(false);
      this.nodeByCell.set(`n:${n.id}`, n.id);

      if (image) {
        const box = imageBox(n);
        const pic = g.insertVertex({
          parent: nodeCell,
          id: `i:${n.id}`,
          position: [box.x, box.y],
          size: [box.w, box.h],
          style: { shape: 'image', image, imageAspect: true },
        });
        pic.setConnectable(false);
      } else {
        const icon = g.insertVertex({
          parent: nodeCell,
          id: `i:${n.id}`,
          position: [8, 8 + shift],
          size: [th.iconSize, th.iconSize],
          style: { shape: 'image', image: iconDataUri(kind, th.nodeStroke) },
        });
        icon.setConnectable(false);
      }

      if (n.status) {
        const mark = g.insertVertex({
          parent: nodeCell, value: escapeHtml(t(`status.node.${n.status}`)), position: [n.w - STATUS_MARK_WIDTH - 2, 2], size: [STATUS_MARK_WIDTH, 12],
          style: { fillColor: 'none', strokeColor: 'none', fontColor: STATUS_COLOR, fontSize: 9, fontStyle: 1, align: 'right', verticalAlign: 'middle', spacing: 0, pointerEvents: false },
        });
        mark.setConnectable(false);
        this.portDecorations.add(mark);
        decorations.push(mark);
      }

      const band = infoBand(doc, n);
      if (band) {
        const info = g.insertVertex({
          parent: nodeCell, value: band.lines.map(escapeHtml).join('<br>'), position: [band.x, band.y], size: [band.w, band.h],
          style: { fillColor: th.nodeText, strokeColor: 'none', fontColor: th.nodeFill, fontSize: PORT_LABEL_SIZE, align: 'center', verticalAlign: 'middle', spacing: 0, pointerEvents: false },
        });
        info.setConnectable(false);
        this.portDecorations.add(info);
        decorations.push(info);
      }

      // 撤去は、機器全体に×を重ねる(名前などは読めるように、細い線で)
      if (n.status === 'removed') {
        const cross = g.insertVertex({
          parent: nodeCell, position: [0, 0], size: [n.w, n.h],
          style: { shape: 'image', image: crossDataUri(n.w, n.h), imageAspect: false, pointerEvents: false },
        });
        cross.setConnectable(false);
        this.portDecorations.add(cross);
        decorations.push(cross);
      }

      const ports = getNodePorts(doc, n);
      const placements = layoutNodePorts(doc, n);
      for (const pl of placements) {
        const port = ports.find((p) => p.id === pl.portId)!;
        const sig = look.signals.get(port.signalType);
        const pk = portLook(look, n, pl, port); // 個別に動かしたポートは、グループの辺ではなく配置された辺に従う
        const cellId = `p:${n.id}/${port.id}`;
        const markerShape = pk.marker.shape === 'square' ? 'rectangle' : pk.marker.shape;
        const half = pk.marker.size / 2;
        if (pk.outline) {
          const o = pk.outline.size;
          const outline = g.insertVertex({
            parent: nodeCell,
            position: [pk.marker.cx - o / 2, pk.marker.cy - o / 2],
            size: [o, o],
            style: { shape: markerShape, direction: pk.marker.direction, fillColor: 'none', strokeColor: pk.outline.stroke, strokeWidth: 1, pointerEvents: false },
          });
          outline.setConnectable(false);
          this.portDecorations.add(outline);
          decorations.push(outline);
        }
        if (pk.label) {
          const width = Math.max(PORT_LABEL_SIZE, Array.from(pk.label.text).length * PORT_LABEL_SIZE);
          const x = pk.label.align === 'left' ? pk.label.x : pk.label.align === 'right' ? pk.label.x - width : pk.label.x - width / 2;
          const label = g.insertVertex({
            parent: nodeCell, value: escapeHtml(pk.label.text), position: [x, pk.label.y - PORT_LABEL_SIZE / 2], size: [width, PORT_LABEL_SIZE],
            style: { fillColor: 'none', strokeColor: 'none', fontColor: th.nodeText, fontSize: PORT_LABEL_SIZE, align: pk.label.align, verticalAlign: 'middle', spacing: 0, pointerEvents: false },
          });
          label.setConnectable(false);
          this.portDecorations.add(label);
          decorations.push(label);
        }
        if (pk.connector) {
          const c = pk.connector;
          const width = Math.ceil(smallTextWidth(c.text)) + 4;
          // 縦書きは、横長の箱を中心で回す
          const cx = c.vertical ? c.x : c.align === 'left' ? c.x + width / 2 : c.x - width / 2;
          const cy = c.vertical ? (c.align === 'left' ? c.y - width / 2 : c.y + width / 2) : c.y;
          const text = g.insertVertex({
            parent: nodeCell, value: escapeHtml(c.text), position: [cx - width / 2, cy - PORT_LABEL_SIZE / 2], size: [width, PORT_LABEL_SIZE],
            style: { fillColor: 'none', strokeColor: 'none', fontColor: th.nodeText, fontSize: PORT_LABEL_SIZE, align: c.vertical ? 'center' : c.align, verticalAlign: 'middle', spacing: 0, rotation: c.vertical ? -90 : 0, pointerEvents: false },
          });
          text.setConnectable(false);
          this.portDecorations.add(text);
          decorations.push(text);
        }
        // 空きは白抜き、接続済みは信号色で塗りつぶす(設計書 5.3)
        const cell = g.insertVertex({
          parent: nodeCell,
          id: cellId,
          position: [pk.marker.cx - half, pk.marker.cy - half],
          size: [pk.marker.size, pk.marker.size],
          style: {
            shape: markerShape,
            direction: pk.marker.direction,
            fillColor: pk.fill,
            strokeColor: pk.stroke,
            strokeWidth: 1.4,
          },
        });
        this.portInfo.set(cellId, { nodeId: n.id, portId: port.id });
        this.portLabels.set(cellId, portTooltipHtml(port, sig?.label, Boolean(n.count && n.count > 1)));
        portCells.set(portKey(n.id, port.id), cell);
      }
    }
    return portCells;
  }

  /** 接続の線 */
  private drawEdges(doc: DiagramDocument, page: Page, look: LookContext, portCells: ReadonlyMap<string, Cell>): Cell[] {
    const g = this.graph;
    const parent = g.getDefaultParent();
    const th = this.theme;
    const edgeCells: Cell[] = [];
    for (const e of page.edges) {
      const a = portCells.get(portKey(e.from.nodeId, e.from.portId));
      const b = portCells.get(portKey(e.to.nodeId, e.to.portId));
      if (!a || !b) continue; // 検証済みのドキュメントでは起きない。壊れた参照は描かない
      const fromPort = findPortByRef(this.store.doc, page.id, e.from);
      const toPort = findPortByRef(this.store.doc, page.id, e.to);
      const fromSide = this.findSide(e.from);
      const toSide = this.findSide(e.to);
      const line = edgeLook(look, e.id, fromPort);
      const edge = g.insertEdge({
        parent,
        id: `e:${e.id}`,
        source: a,
        target: b,
        style: {
          strokeColor: line.color,
          strokeWidth: th.edgeWidth,
          // 信号の線の種類(実線・破線・点線)。指摘のある接続は、次の issueStyle が上書きする
          ...dashStyle(line.signal),
          // 指摘のある接続は線種で示す。保存せず、描くたびに判定する(直せば実線に戻る)
          // 方向の不一致は破線、信号の不一致は点線(色だけに頼らず、印刷しても見分けられる)
          ...this.issueStyle(fromPort, toPort, doc.signalTypes),
          sourcePortConstraint: fromSide ? SIDE_TO_CONSTRAINT[fromSide] : undefined,
          targetPortConstraint: toSide ? SIDE_TO_CONSTRAINT[toSide] : undefined,
        },
      });
      // 手で引き直した経路があれば、それを通る(自動配線の中継点として渡す)
      const geometry = edge.getGeometry();
      if (geometry && e.waypoints && e.waypoints.length > 0) geometry.points = e.waypoints.map((p) => new Point(p.x, p.y));
      this.edgeByCell.set(`e:${e.id}`, e.id);
      edgeCells.push(edge);
    }
    return edgeCells;
  }

  /** ページ跨ぎの接続の札と、ポートからの引き出し線。札は選べる(Delete で接続を消す)が、動かせない */
  private drawLinkTags(doc: DiagramDocument, page: Page, look: LookContext): void {
    const g = this.graph;
    const parent = g.getDefaultParent();
    const th = this.theme;
    const tags = layoutLinkTags(doc, page.id);
    const colorOf = (signalId: string) => signalColor(th, look.signals.get(signalId)?.color ?? '#666666');
    // 引き出し線を全部描いてから札を載せる(重ねて並ぶ札の文字の上を、ほかの線が通らないように)
    for (const tag of tags) {
      const color = colorOf(tag.signalId);
      const width = th.edgeWidth;
      for (let i = 1; i < tag.stub.length; i++) {
        const a = tag.stub[i - 1];
        const b = tag.stub[i];
        const part = g.insertVertex({
          parent,
          position: [Math.min(a.x, b.x) - width / 2, Math.min(a.y, b.y) - width / 2],
          size: [Math.abs(a.x - b.x) + width, Math.abs(a.y - b.y) + width],
          style: { fillColor: color, strokeColor: 'none', pointerEvents: false },
        });
        part.setConnectable(false);
      }
    }
    for (const tag of tags) {
      const color = colorOf(tag.signalId);
      const id = `x:${tag.linkId}`;
      const cell = g.insertVertex({
        parent,
        id,
        value: escapeHtml(tag.text),
        position: [tag.box.x, tag.box.y],
        size: [tag.box.w, tag.box.h],
        style: { shape: 'rectangle', fillColor: th.nodeFill, strokeColor: color, strokeWidth: 1, fontColor: th.nodeText, fontSize: PORT_LABEL_SIZE, align: 'center', verticalAlign: 'middle', spacing: 0 },
      });
      cell.setConnectable(false);
      this.linkByCell.set(id, tag.linkId);
    }
  }

  private applyZOrder(edgeCells: Cell[], groupCells: Cell[]): void {
    const g = this.graph;
    // 重なり順は「グループ枠 < 線 < 機器とポート」にする(実ブラウザの検証で判明した2点)。
    // ・線が機器の上にあると、ポートへマウスを合わせたときに線に当たり、接続先にできない。
    // ・グループ枠(塗りなし)が線の上にあると、枠の内側にある線をクリックしても選択できない。
    // 機器の側を前面へ動かす方法は、子のポートの描画順が追従せず、機器本体が
    // ポートの上に来てしまうため使わない。線→枠の順に最背面へ送り、枠を一番奥にする。
    g.orderCells(true, edgeCells);
    g.orderCells(true, groupCells);
  }

  /** 輪郭・番号に「当たり判定を持たない」印(CSS)を付ける */
  private markDecorations(decorations: readonly Cell[]): void {
    const g = this.graph;
    for (const cell of decorations) {
      const state = g.getView().getState(cell);
      // 親だけを none にしても、子の要素(輪郭の見えない当たり判定・文字)の pointer-events 属性が残り、隣のポートの操作を奪う。
      // 子まで効かせるため CSS(index.html の .port-deco)で打ち消す。印は根の要素に付け、再描画(拡大縮小)でも残る
      for (const node of [state?.shape?.node, state?.text?.node]) {
        if (node) (node as HTMLElement | SVGElement).classList.add('port-deco');
      }
    }
  }

  private issueStyle(a: Port | undefined, b: Port | undefined, signals: readonly SignalType[]): { dashed?: boolean; dashPattern?: string } {
    if (!a || !b) return {};
    const issues = connectionIssues(a, b, signals);
    if (issues.includes('direction-mismatch')) return { dashed: true, dashPattern: '8 4' };
    if (issues.includes('signal-mismatch')) return { dashed: true, dashPattern: '2 4' };
    return {};
  }

  /** ポートが実際に置かれている辺(個別に動かした場合はその辺) */
  private findSide(ref: PortRef): Side | undefined {
    const doc = this.store.doc;
    const node = this.store.page.nodes.find((n) => n.id === ref.nodeId);
    return node ? layoutNodePorts(doc, node).find((p) => p.portId === ref.portId)?.side : undefined;
  }

  /** 枠で選んでいるポート */
  getPortSelection(): readonly PortRef[] {
    return this.ports.getPortSelection();
  }

  portAt(ev: MouseEvent): PortRef | undefined {
    const id = this.cellIdAt(ev);
    return id ? this.portInfo.get(id) : undefined;
  }

  /** 指定したポートを図の上で強調する(null で消す) */
  spotlightPorts(refs: readonly PortRef[]): void {
    this.ports.setSpotlight(refs);
  }

  /** ポートの選択を解除する(notify=false なら通知しない) */
  clearPortSelection(notify = true): void {
    this.ports.clearPortSelection(notify);
  }

  /** 図の座標を、コンテナ内の画面座標へ変換する(clientToGraph の逆。表示の平行移動と拡大率を考慮する) */
  graphToScreen(p: { x: number; y: number }): { x: number; y: number } {
    const tr = this.graph.getView().getTranslate();
    return { x: (p.x + tr.x) * this.zoom, y: (p.y + tr.y) * this.zoom };
  }

  /**
   * イベントの位置にある、モデル側の対象(機器・枠・接続)。ポートの上は、そのポートを持つ機器として返す。
   * 右クリックメニューが、何の上で開かれたかを知るために使う。何もなければ undefined。
   */
  targetAt(ev: MouseEvent): { kind: 'node' | 'frame' | 'edge' | 'link' | 'note'; id: string } | undefined {
    const model = this.graph.getDataModel();
    // 機器の中のアイコンなどの子セルに当たることがあるので、親をたどって機器・枠・接続を探す
    for (let cell: Cell | null | undefined = (() => { const id = this.cellIdAt(ev); return id ? model.getCell(id) : undefined; })(); cell; cell = cell.getParent()) {
      const id = cell.getId() as string;
      const node = this.nodeByCell.get(id);
      if (node) return { kind: 'node', id: node };
      const frame = this.frameByCell.get(id);
      if (frame) return { kind: 'frame', id: frame };
      const note = this.noteByCell.get(id);
      if (note) return { kind: 'note', id: note };
      const edge = this.edgeByCell.get(id);
      if (edge) return { kind: 'edge', id: edge };
      const link = this.linkByCell.get(id);
      if (link) return { kind: 'link', id: link };
      const port = this.portInfo.get(id);
      if (port) return { kind: 'node', id: port.nodeId };
    }
    return undefined;
  }

  /** イベントの位置にあるセルのID(なければ undefined)。getCellAt は、図の座標ではなく拡大後の画面座標(コンテナ内)で判定する */
  cellIdAt(ev: MouseEvent): string | undefined {
    const at = this.graphToScreen(this.clientToGraph(ev.clientX, ev.clientY));
    return this.graph.getCellAt(at.x, at.y)?.getId() as string | undefined;
  }
}
