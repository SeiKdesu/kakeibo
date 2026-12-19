// 端末内の保存（IndexedDB）。家計簿のデータはここ以外のどこにも送らない。
//   tx       … 支出 1 件ずつ
//   kv       … 分類・支払い方法・覚えた店・設定など
//   imported … 取り込んだ行の目印（同じ行を二度取り込まないため）

const DB_NAME = 'kakeibo';
const DB_VERSION = 1;
export const STORES = ['tx', 'kv', 'imported'];
const KEY_PATHS = { tx: 'id', kv: 'k', imported: 'key' };

let opening = null;

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const name of STORES) {
          if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: KEY_PATHS[name] });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('データベースを開けませんでした'));
    });
  }
  return opening;
}

export async function getAll(store) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const req = d.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ops: [{ store, type: 'put' | 'delete' | 'clear', value?, key? }] を 1 回でまとめて書く（途中で失敗したら全部取り消し）。
export async function write(ops) {
  if (!ops.length) return;
  const d = await open();
  const stores = [...new Set(ops.map((o) => o.store))];
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, 'readwrite');
    for (const o of ops) {
      const s = t.objectStore(o.store);
      if (o.type === 'put') s.put(o.value);
      else if (o.type === 'delete') s.delete(o.key);
      else if (o.type === 'clear') s.clear();
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('保存できませんでした'));
  });
}

export const put = (store, value) => write([{ store, type: 'put', value }]);
export const remove = (store, key) => write([{ store, type: 'delete', key }]);

export async function replaceAll({ tx, kv, imported }) {
  await write([
    ...STORES.map((store) => ({ store, type: 'clear' })),
    ...tx.map((value) => ({ store: 'tx', type: 'put', value })),
    ...kv.map((value) => ({ store: 'kv', type: 'put', value })),
    ...imported.map((value) => ({ store: 'imported', type: 'put', value })),
  ]);
}

export const clearAll = () => write(STORES.map((store) => ({ store, type: 'clear' })));
