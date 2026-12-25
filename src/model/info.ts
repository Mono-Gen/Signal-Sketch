// 機器の情報欄(IPアドレスなど)。機器の下側に帯で出す。データは DiagramNode.note。

export const MAX_INFO_LENGTH = 300;
export const MAX_INFO_LINES = 6;
export const INFO_LINE_HEIGHT = 10;

/** 図に出す行(空行は除く) */
export function infoLines(note: string | undefined): string[] {
  return (note ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_INFO_LINES);
}

/** 帯の高さ。情報がなければ 0 */
export const infoHeight = (lines: number): number => (lines > 0 ? lines * INFO_LINE_HEIGHT + 4 : 0);
