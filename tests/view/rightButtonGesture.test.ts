import { describe, expect, it } from 'vitest';
import { RIGHT_DRAG_THRESHOLD_PX, RightButtonGesture } from '../../src/view/rightButtonGesture';

describe('RightButtonGesture', () => {
  it('動かさない右クリックは、離したあとのメニューをそのまま出す(Windows の順序)', () => {
    const g = new RightButtonGesture();
    g.press(10, 10);
    expect(g.release(false)).toBe(false);
    expect(g.holdMenu()).toBe(false);
  });

  it('押した時点のメニューは保留し、離したら出し直す(Mac・Linux の順序)', () => {
    const g = new RightButtonGesture();
    g.press(10, 10);
    expect(g.holdMenu()).toBe(true);
    expect(g.release(false)).toBe(true);
  });

  it('しきい値未満の手ぶれは、ドラッグにしない', () => {
    const g = new RightButtonGesture();
    g.press(0, 0);
    expect(g.move(RIGHT_DRAG_THRESHOLD_PX - 1, 0)).toBe(false);
    expect(g.isDrag).toBe(false);
  });

  it('しきい値に達したときに一度だけドラッグへ変わり、離したあとのメニューを抑える', () => {
    const g = new RightButtonGesture();
    g.press(0, 0);
    expect(g.move(-RIGHT_DRAG_THRESHOLD_PX, 0)).toBe(true);
    expect(g.move(-100, 50)).toBe(false);
    expect(g.release(false)).toBe(false);
    expect(g.holdMenu()).toBe(true);
  });

  it('保留したメニューは、ドラッグになったら出し直さない', () => {
    const g = new RightButtonGesture();
    g.press(0, 0);
    g.holdMenu();
    g.move(20, 20);
    expect(g.release(false)).toBe(false);
  });

  it('取り消した操作では、保留したメニューを出し直さない', () => {
    const g = new RightButtonGesture();
    g.press(0, 0);
    g.holdMenu();
    expect(g.release(true)).toBe(false);
  });

  it('次の操作が始まれば、抑止は終わる', () => {
    const g = new RightButtonGesture();
    g.press(0, 0);
    g.move(20, 0);
    g.release(false);
    g.reset();
    expect(g.holdMenu()).toBe(false);
  });
});
