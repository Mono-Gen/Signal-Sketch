/**
 * 右ボタンの操作が「右クリック」か「右ドラッグ」かの判定(画面の部品に依存しない)。
 * 右クリックのメニューのイベントは、出る時点が環境で異なる。Windows はボタンを離したあと、
 * Mac・Linux はボタンを押した時点で出る。押している間に出た分は保留し、動かさずに離したら出し直す。
 */

/** 押した位置からこれ以上(画面のpx)動いたら、ドラッグとみなす。クリック時の手ぶれを許すための余裕 */
export const RIGHT_DRAG_THRESHOLD_PX = 5;

export class RightButtonGesture {
  private origin: { x: number; y: number } | null = null;
  private dragged = false;
  private deferred = false;

  press(x: number, y: number): void {
    this.origin = { x, y };
    this.dragged = false;
    this.deferred = false;
  }

  /** ポインタが動いたとき。今の動きでドラッグに変わったときだけ true */
  move(x: number, y: number): boolean {
    if (!this.origin || this.dragged) return false;
    if (Math.hypot(x - this.origin.x, y - this.origin.y) < RIGHT_DRAG_THRESHOLD_PX) return false;
    this.dragged = true;
    return true;
  }

  get isDrag(): boolean {
    return this.dragged;
  }

  /** メニューのイベントが来たとき。true なら、今は出さない */
  holdMenu(): boolean {
    if (this.origin) {
      this.deferred = true;
      return true;
    }
    return this.dragged;
  }

  /** ボタンを離した(cancelled=false)か、取り消されたとき。true なら、保留したメニューを出し直す */
  release(cancelled: boolean): boolean {
    const reopen = !cancelled && !this.dragged && this.deferred;
    this.origin = null;
    this.deferred = false;
    return reopen;
  }

  /** 次の操作(ボタンの押下やキー入力)が始まったとき。前のドラッグによる抑止を終える */
  reset(): void {
    this.origin = null;
    this.dragged = false;
    this.deferred = false;
  }
}
