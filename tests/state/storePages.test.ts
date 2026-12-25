import { describe, expect, it } from 'vitest';
import { addNodeFromTemplate } from '../../src/model/actions';
import { createEmptyDocument } from '../../src/model/defaults';
import { addPage, movePage, removePage, renamePage } from '../../src/model/pageActions';
import { PRESETS, presetToTemplate } from '../../src/model/presets';
import { DocumentStore } from '../../src/state/store';

const template = presetToTemplate(PRESETS.find((p) => p.id === 'switch')!, 'switch');
const twoPages = () => {
  const store = new DocumentStore(createEmptyDocument());
  store.apply(addPage('page-1', 'Page 2'));
  return store;
};

describe('ページ操作と表示中のページ', () => {
  it('追加したページは同じ大きさで、切り替えは履歴に残らない', () => {
    const store = twoPages();
    store.setPage('page-2');
    expect(store.page.size).toEqual(store.doc.pages[0].size);
    store.undo();
    expect([store.doc.pages.length, store.pageId]).toEqual([1, 'page-1']);
  });

  it('表示していないページの操作を元に戻すと、そのページを表示する', () => {
    const store = twoPages();
    store.apply(addNodeFromTemplate('page-2', template, 'SW'));
    expect(store.pageId).toBe('page-1');
    store.undo();
    expect(store.pageId).toBe('page-2');
  });

  it('表示中のページを削除すると隣へ移り、元に戻すと戻る', () => {
    const store = twoPages();
    store.setPage('page-2');
    store.apply(removePage('page-2'));
    expect(store.pageId).toBe('page-1');
    store.undo();
    expect(store.pageId).toBe('page-2');
  });

  it('最後の1ページは削除できず、空の名前にはできない', () => {
    const store = new DocumentStore(createEmptyDocument());
    expect(store.apply(removePage('page-1')).ok).toBe(false);
    expect(store.apply(renamePage('page-1', '  ')).ok).toBe(false);
  });

  it('並べ替えても、表示中のページは変わらない', () => {
    const store = twoPages();
    store.apply(movePage('page-2', -1));
    expect(store.doc.pages.map((p) => p.id)).toEqual(['page-2', 'page-1']);
    expect(store.pageId).toBe('page-1');
  });
});
