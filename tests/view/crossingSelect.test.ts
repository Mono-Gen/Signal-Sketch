import { describe, expect, it } from 'vitest';
import { frameTouchesRect, isCrossingDrag, polylineTouchesRect, rectsTouch, segmentTouchesRect } from '../../src/view/crossingSelect';

// 仕様(CAD の範囲選択): 右から左へドラッグしたときは、範囲に「触れた」ものを選ぶ(交差選択)。
// 左から右へドラッグしたときは、従来どおり範囲に「完全に含まれた」ものだけを選ぶ(窓選択)。
// 枠(グループ)は、輪郭に触れたときだけ選ぶ。枠の内側の空き地だけを囲んでも、枠は選ばない。

const box = { x: 100, y: 100, w: 50, h: 50 }; // x 100〜150, y 100〜150

describe('isCrossingDrag(ドラッグの向き)', () => {
  it('開始より左へ動いたら交差選択', () => {
    expect(isCrossingDrag(200, 150)).toBe(true);
  });
  it('開始より右へ動いたら窓選択', () => {
    expect(isCrossingDrag(200, 250)).toBe(false);
  });
  it('横に動いていない(同じ x)ときは窓選択', () => {
    expect(isCrossingDrag(200, 200)).toBe(false);
  });
  it('縦の向きは関係しない(右下から左上でも、右上から左下でも交差選択)', () => {
    expect(isCrossingDrag(200, 100)).toBe(true);
  });
});

describe('rectsTouch(機器・メモの範囲)', () => {
  it('重なっていれば触れている', () => {
    expect(rectsTouch(box, { x: 140, y: 140, w: 30, h: 30 })).toBe(true);
  });
  it('範囲が機器の中にすっぽり入っていても触れている', () => {
    expect(rectsTouch(box, { x: 110, y: 110, w: 10, h: 10 })).toBe(true);
  });
  it('範囲が機器を包んでいても触れている', () => {
    expect(rectsTouch(box, { x: 0, y: 0, w: 500, h: 500 })).toBe(true);
  });
  it('辺がちょうど接していれば触れている', () => {
    expect(rectsTouch(box, { x: 150, y: 100, w: 20, h: 20 })).toBe(true);
  });
  it('離れていれば触れていない', () => {
    expect(rectsTouch(box, { x: 151, y: 100, w: 20, h: 20 })).toBe(false);
    expect(rectsTouch(box, { x: 100, y: 151, w: 20, h: 20 })).toBe(false);
  });
});

describe('segmentTouchesRect(線分と範囲)', () => {
  const r = { x: 100, y: 100, w: 50, h: 50 };
  it('範囲を横切る線分は触れている(端点は両方とも範囲の外)', () => {
    expect(segmentTouchesRect({ x: 50, y: 125 }, { x: 200, y: 125 }, r)).toBe(true);
  });
  it('端点が範囲の中にあれば触れている', () => {
    expect(segmentTouchesRect({ x: 120, y: 120 }, { x: 300, y: 300 }, r)).toBe(true);
  });
  it('範囲の外を通る線分は触れていない', () => {
    expect(segmentTouchesRect({ x: 50, y: 90 }, { x: 200, y: 90 }, r)).toBe(false);
  });
  it('斜めの線分が角をかすめずに通れば触れていない', () => {
    // (0,200)→(200,0) は x+y=200。範囲の角(150,150)は x+y=300、(100,100)は 200 → 角(100,100)にちょうど触れる
    expect(segmentTouchesRect({ x: 0, y: 200 }, { x: 200, y: 0 }, r)).toBe(true);
    // x+y=190 なら、最も近い角(100,100)の 200 より小さいので範囲に届かない
    expect(segmentTouchesRect({ x: 0, y: 190 }, { x: 190, y: 0 }, r)).toBe(false);
  });
  it('範囲の手前で終わる線分は触れていない(線を延ばせば届く場合でも)', () => {
    expect(segmentTouchesRect({ x: 0, y: 125 }, { x: 99, y: 125 }, r)).toBe(false);
  });
  it('縦の線分も判定できる', () => {
    expect(segmentTouchesRect({ x: 125, y: 0 }, { x: 125, y: 300 }, r)).toBe(true);
    expect(segmentTouchesRect({ x: 160, y: 0 }, { x: 160, y: 300 }, r)).toBe(false);
  });
  it('長さ0の線分(点)は、範囲の中なら触れている', () => {
    expect(segmentTouchesRect({ x: 120, y: 120 }, { x: 120, y: 120 }, r)).toBe(true);
    expect(segmentTouchesRect({ x: 20, y: 20 }, { x: 20, y: 20 }, r)).toBe(false);
  });
});

describe('polylineTouchesRect(直角に折れる線)', () => {
  const r = { x: 100, y: 100, w: 50, h: 50 };
  // 右へ → 下へ → 右へ、の配線。途中の縦の区間(x=125)だけが範囲の中を通る
  const wire = [{ x: 0, y: 20 }, { x: 125, y: 20 }, { x: 125, y: 300 }, { x: 400, y: 300 }];
  it('どれかの区間が範囲に触れていれば触れている', () => {
    expect(polylineTouchesRect(wire, r)).toBe(true);
  });
  it('どの区間も範囲に触れなければ触れていない', () => {
    expect(polylineTouchesRect(wire, { x: 200, y: 100, w: 50, h: 50 })).toBe(false);
  });
  it('折れ線の曲がり角の内側(両端の機器の間の空き)を囲んでも、線に触れなければ選ばない', () => {
    expect(polylineTouchesRect(wire, { x: 10, y: 100, w: 50, h: 50 })).toBe(false);
  });
  it('点が1つだけのときは、その点が範囲の中なら触れている', () => {
    expect(polylineTouchesRect([{ x: 120, y: 120 }], r)).toBe(true);
    expect(polylineTouchesRect([{ x: 10, y: 10 }], r)).toBe(false);
  });
  it('点が無ければ触れていない', () => {
    expect(polylineTouchesRect([], r)).toBe(false);
  });
});

describe('frameTouchesRect(枠は輪郭に触れたときだけ)', () => {
  const frame = { x: 100, y: 100, w: 300, h: 200 }; // x 100〜400, y 100〜300
  it('輪郭(上辺)をまたぐ範囲は触れている', () => {
    expect(frameTouchesRect(frame, { x: 200, y: 90, w: 30, h: 30 })).toBe(true);
  });
  it('輪郭(左辺)をまたぐ範囲は触れている', () => {
    expect(frameTouchesRect(frame, { x: 90, y: 150, w: 30, h: 30 })).toBe(true);
  });
  it('枠の内側の空き地だけを囲んでも、枠には触れていない', () => {
    expect(frameTouchesRect(frame, { x: 200, y: 150, w: 50, h: 50 })).toBe(false);
  });
  it('枠の外だけを囲んでも触れていない', () => {
    expect(frameTouchesRect(frame, { x: 0, y: 0, w: 50, h: 50 })).toBe(false);
  });
  it('範囲が枠全体を包んでいれば触れている(輪郭が範囲に入る)', () => {
    expect(frameTouchesRect(frame, { x: 0, y: 0, w: 1000, h: 1000 })).toBe(true);
  });
});
