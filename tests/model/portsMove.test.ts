import { describe, expect, it } from 'vitest';
import { movePorts, planPortsMove } from '../../src/model/actions';
import { layoutNodePorts } from '../../src/model/query';
import { validateDocument } from '../../src/model/validate';
import { createSampleDocument } from '../fixtures/sampleDocument';

// サンプルのスイッチ(sw): 幅260×高さ130、グリッド10。
// 左辺 L1〜L8 は y=30〜100(10おき)、上辺 T1・T2 は x=10・20、下辺 B1〜B4 は x=10〜40 に自動配置される。
const P = 'page-1';
const fresh = () => createSampleDocument();
const sw = (doc: ReturnType<typeof fresh>) => doc.pages[0].nodes.find((n) => n.id === 'sw')!;
const at = (doc: ReturnType<typeof fresh>, portId: string) => layoutNodePorts(doc, sw(doc)).find((p) => p.portId === portId)!;

describe('movePorts(選んだポートをまとめて動かす)', () => {
  it('前提: サンプルのスイッチの左辺の配置', () => {
    const doc = fresh();
    expect(['lan-l-1', 'lan-l-2', 'lan-l-3'].map((id) => at(doc, id))).toMatchObject([
      { side: 'left', y: 30 },
      { side: 'left', y: 40 },
      { side: 'left', y: 50 },
    ]);
  });

  it('別の辺へ移すと、掴んだポートが落とした位置へ来て、間隔と並び順は保たれる', () => {
    const doc = fresh();
    const r = movePorts(P, 'sw', ['lan-l-1', 'lan-l-2', 'lan-l-3'], 'lan-l-2', 'bottom', 148)(doc);
    expect(r.ok).toBe(true);
    // 掴んだ L2 が 148→150(グリッド吸着)。L1 は 10 手前、L3 は 10 先
    expect(['lan-l-1', 'lan-l-2', 'lan-l-3'].map((id) => at(doc, id))).toMatchObject([
      { side: 'bottom', x: 140, y: 130 },
      { side: 'bottom', x: 150, y: 130 },
      { side: 'bottom', x: 160, y: 130 },
    ]);
  });

  it('同じ辺の中でずらせる(選ばなかったポートは自動配置で詰め直される)', () => {
    const doc = fresh();
    const r = movePorts(P, 'sw', ['lan-l-6', 'lan-l-7', 'lan-l-8'], 'lan-l-7', 'left', 110)(doc);
    expect(r.ok).toBe(true);
    expect(['lan-l-6', 'lan-l-7', 'lan-l-8'].map((id) => at(doc, id).y)).toEqual([100, 110, 120]);
  });

  it('辺からはみ出す位置へ落としても、間隔を保ったまま全体を辺の内側へ寄せる', () => {
    const doc = fresh();
    // 左辺の下端は 130-10=120。L8 が 120 に来るよう、全体が寄せられる
    const r = movePorts(P, 'sw', ['lan-l-6', 'lan-l-7', 'lan-l-8'], 'lan-l-6', 'left', 999)(doc);
    expect(r.ok).toBe(true);
    expect(['lan-l-6', 'lan-l-7', 'lan-l-8'].map((id) => at(doc, id).y)).toEqual([100, 110, 120]);
  });

  it('1つでもほかのポートと重なるときは、どれも動かさない', () => {
    const doc = fresh();
    const snapshot = JSON.stringify(doc);
    // 上辺の x=10・20 には T1・T2 がある
    const r = movePorts(P, 'sw', ['lan-l-1', 'lan-l-2'], 'lan-l-1', 'top', 10)(doc);
    expect(r).toMatchObject({ ok: false, error: 'position-occupied' });
    expect(JSON.stringify(doc)).toBe(snapshot);
  });

  it('辺の長さに並びきらないときは、どれも動かさない', () => {
    const doc = fresh();
    sw(doc).h = 60; // 左辺の範囲は 30〜50(長さ20)。B1〜B4 は幅30なので並びきらない
    const snapshot = JSON.stringify(doc);
    const r = movePorts(P, 'sw', ['lan-b-1', 'lan-b-2', 'lan-b-3', 'lan-b-4'], 'lan-b-1', 'left', 30)(doc);
    expect(r).toMatchObject({ ok: false, error: 'ports-do-not-fit' });
    expect(JSON.stringify(doc)).toBe(snapshot);
  });

  it('別々の辺にあるポート、掴んだポートが選択に無い場合は、まとめて動かせない', () => {
    const doc = fresh();
    expect(movePorts(P, 'sw', ['lan-l-1', 'lan-r-1'], 'lan-l-1', 'bottom', 150)(doc).error).toBe('invalid-value');
    expect(movePorts(P, 'sw', ['lan-l-1', 'lan-l-2'], 'lan-l-3', 'bottom', 150)(doc).error).toBe('invalid-value');
    expect(sw(doc).portPlacements).toBeUndefined();
  });

  it('1辺に収まらず折り返した段をまたいで選んだときは、まとめて動かせない(重ならないように)', () => {
    const doc = fresh();
    sw(doc).h = 60; // 左辺は y=30〜50 の3つずつで折り返す: L1〜L3 は x=0、L4〜L6 は x=20
    expect(at(doc, 'lan-l-1')).toMatchObject({ x: 0, y: 30 });
    expect(at(doc, 'lan-l-4')).toMatchObject({ x: 20, y: 30 });
    const ids = ['lan-l-1', 'lan-l-2', 'lan-l-3', 'lan-l-4', 'lan-l-5'];
    expect(planPortsMove(doc, sw(doc), ids, 'lan-l-1', 'bottom', 100)).toBe('not-same-side');
    expect(movePorts(P, 'sw', ids, 'lan-l-1', 'bottom', 100)(doc).error).toBe('invalid-value');
    // 同じ段の中だけなら動かせる
    expect(movePorts(P, 'sw', ['lan-l-4', 'lan-l-5'], 'lan-l-4', 'bottom', 100)(doc).ok).toBe(true);
    expect(['lan-l-4', 'lan-l-5'].map((id) => at(doc, id))).toMatchObject([
      { side: 'bottom', x: 100 },
      { side: 'bottom', x: 110 },
    ]);
  });

  it('存在しないページ・機器・ポートは失敗する', () => {
    const doc = fresh();
    expect(movePorts('x', 'sw', ['lan-l-1'], 'lan-l-1', 'top', 80)(doc).error).toBe('unknown-page');
    expect(movePorts(P, 'nope', ['lan-l-1'], 'lan-l-1', 'top', 80)(doc).error).toBe('unknown-node');
    expect(movePorts(P, 'sw', ['lan-l-1', 'nope'], 'lan-l-1', 'top', 80)(doc).error).toBe('unknown-port');
  });

  it('接続は保たれ、結果のドキュメントは検証を通る', () => {
    const doc = fresh();
    const edges = JSON.stringify(doc.pages[0].edges);
    movePorts(P, 'sw', ['lan-l-1', 'lan-l-2', 'lan-l-3'], 'lan-l-1', 'bottom', 150)(doc);
    expect(JSON.stringify(doc.pages[0].edges)).toBe(edges);
    expect(validateDocument(JSON.parse(JSON.stringify(doc)))).toEqual({ ok: true, errors: [] });
  });

  it('画面の目印に使う planPortsMove の結果と、実際に動いた位置が一致する', () => {
    const doc = fresh();
    const plan = planPortsMove(doc, sw(doc), ['lan-l-1', 'lan-l-2', 'lan-l-3'], 'lan-l-3', 'top', 203);
    expect(plan).toEqual({
      side: 'top',
      moves: [
        { portId: 'lan-l-1', pos: 180 },
        { portId: 'lan-l-2', pos: 190 },
        { portId: 'lan-l-3', pos: 200 },
      ],
    });
    movePorts(P, 'sw', ['lan-l-1', 'lan-l-2', 'lan-l-3'], 'lan-l-3', 'top', 203)(doc);
    expect(['lan-l-1', 'lan-l-2', 'lan-l-3'].map((id) => at(doc, id).x)).toEqual([180, 190, 200]);
  });
});
