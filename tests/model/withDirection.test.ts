import { describe, expect, it } from 'vitest';
import { withDirection } from '../../src/model/ports';
import type { Direction, PortGroup, Side } from '../../src/model/types';

const group = (side: Side, direction: Direction = 'inout'): PortGroup => ({
  id: 'g',
  signalType: 'HDMI',
  direction,
  side,
  count: 2,
  labelPrefix: 'HDMI ',
  startNumber: 3,
  multi: true,
});

describe('withDirection(方向を変えたときの辺)', () => {
  // 仕様: 左右の辺にあるグループは、入力→左、出力→右。上下の辺と「入出力」は辺を変えない
  it.each<[Side, Direction, Side]>([
    ['left', 'in', 'left'],
    ['left', 'out', 'right'],
    ['right', 'in', 'left'],
    ['right', 'out', 'right'],
    ['left', 'inout', 'left'],
    ['right', 'inout', 'right'],
    ['top', 'in', 'top'],
    ['top', 'out', 'top'],
    ['bottom', 'in', 'bottom'],
    ['bottom', 'out', 'bottom'],
  ])('%s の辺で %s にすると、辺は %s', (side, direction, expected) => {
    const r = withDirection(group(side), direction);
    expect(r.direction).toBe(direction);
    expect(r.side).toBe(expected);
  });

  it('出力から入出力に戻しても、右の辺のまま(左へ戻さない)', () => {
    expect(withDirection(group('right', 'out'), 'inout').side).toBe('right');
  });

  it('方向と辺以外の項目は変えず、元のグループも書き換えない', () => {
    const before = group('left');
    const r = withDirection(before, 'out');
    expect(r).toEqual({ ...before, direction: 'out', side: 'right' });
    expect(before.side).toBe('left');
    expect(before.direction).toBe('inout');
  });
});
