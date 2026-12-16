// 範囲選択の「交差選択」(CAD と同じ)の判定。画面の座標だけを扱う、maxGraph に依らない関数。
//
// 右から左へドラッグしたとき: 範囲に触れたものを選ぶ(交差選択)。
// 左から右へドラッグしたとき: 範囲に完全に含まれたものだけを選ぶ(窓選択。従来の動き)。
// 枠(グループ)は、輪郭に触れたときだけ選ぶ。枠の内側の空き地だけを囲んでも選ばない
// (大きな枠が、中の機器や線を選ぶ邪魔にならないようにするため)。

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 開始位置より左へ動いていれば交差選択。縦の向きは見ない(CAD と同じ) */
export function isCrossingDrag(startX: number, currentX: number): boolean {
  return currentX < startX;
}

/** 2つの長方形が重なる、または辺が接する */
export function rectsTouch(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/** 線分が範囲(境界を含む)に触れる。端点が範囲の外でも、範囲を横切れば触れる(Liang–Barsky 法) */
export function segmentTouchesRect(p: Pt, q: Pt, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  // 4つの境界それぞれについて、線分のうち範囲の内側にある区間 [t0, t1] を絞り込む
  const checks: Array<[number, number]> = [
    [-dx, p.x - r.x],
    [dx, r.x + r.w - p.x],
    [-dy, p.y - r.y],
    [dy, r.y + r.h - p.y],
  ];
  for (const [pk, qk] of checks) {
    if (pk === 0) {
      if (qk < 0) return false; // 境界と平行で、範囲の外側にある
    } else {
      const t = qk / pk;
      if (pk < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

/** 折れ線(配線)が範囲に触れる。どれかの区間が触れていればよい。点が1つだけなら、その点が範囲の中にあるか */
export function polylineTouchesRect(points: readonly Pt[], r: Rect): boolean {
  if (points.length === 0) return false;
  if (points.length === 1) return segmentTouchesRect(points[0]!, points[0]!, r);
  for (let i = 1; i < points.length; i++) {
    if (segmentTouchesRect(points[i - 1]!, points[i]!, r)) return true;
  }
  return false;
}

/** 枠は、輪郭(4辺)に触れたときだけ。範囲が枠全体を包んでいる場合も、輪郭が範囲に入るので触れる */
export function frameTouchesRect(frame: Rect, r: Rect): boolean {
  const { x, y, w, h } = frame;
  const outline: Pt[] = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];
  return polylineTouchesRect(outline, r);
}
