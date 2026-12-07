import { buildLibrary, validateLibrary } from '../model/deviceLibrary';
import type { DeviceLibrary } from '../model/deviceLibrary';
import type { DiagramDocument } from '../model/types';
import { MAX_DOCUMENT_BYTES } from './fileIo';

// 機器ライブラリのファイルの入出力(文字列との変換)。ブラウザのファイル操作は browserFile、中身の規則は model/deviceLibrary。

/** ライブラリのファイルとして読み込む上限(バイト)。図のファイルと同じ */
export const MAX_LIBRARY_BYTES = MAX_DOCUMENT_BYTES;

/** 図の登録機器(custom-*)を全部、ライブラリのJSON文字列にする */
export function serializeLibrary(doc: DiagramDocument): string {
  return JSON.stringify(buildLibrary(doc), null, 2);
}

export type LibraryFileResult = { ok: true; library: DeviceLibrary } | { ok: false; errors: string[] };

/** ライブラリのJSONを読み込む。構文エラーも検証エラーも、原因が分かる形で返す(例外にしない) */
export function parseLibrary(text: string): LibraryFileResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`JSONとして読み込めません: ${(err as Error).message}`] };
  }
  try {
    return validateLibrary(data);
  } catch (err) {
    // 想定外の構造で検証が例外になっても、読み込み失敗の理由として返す
    return { ok: false, errors: [`ファイルの内容を検証できませんでした: ${(err as Error).message}`] };
  }
}
