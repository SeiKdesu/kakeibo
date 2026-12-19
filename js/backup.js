// バックアップファイルの作成と読み込み。パスワードを付けると AES-GCM で暗号化する。
// 鍵はパスワードから PBKDF2（SHA-256, 310,000 回）で作る。どれもブラウザ標準の Web Crypto だけを使う。

const FORMAT = 'kakeibo-backup';
const VERSION = 1;
const ITERATIONS = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function validatePayload(p) {
  if (!p || !Array.isArray(p.tx) || !Array.isArray(p.kv) || !Array.isArray(p.imported)) {
    throw new Error('バックアップの中身が正しくありません');
  }
  return p;
}

export async function makeBackup(payload, password = '') {
  validatePayload(payload);
  const head = { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString() };
  if (!password) return JSON.stringify({ ...head, encrypted: false, data: payload });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(payload))));
  return JSON.stringify({
    ...head,
    encrypted: true,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(cipher),
  });
}

export function parseBackupText(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('バックアップファイルではありません');
  }
  if (!obj || obj.format !== FORMAT) throw new Error('この家計簿のバックアップファイルではありません');
  if (obj.version > VERSION) throw new Error('新しい版のアプリで作られたバックアップです');
  return obj;
}

export async function openBackup(obj, password = '') {
  if (!obj.encrypted) return validatePayload(obj.data);
  if (!password) throw new Error('パスワードが必要です');
  const key = await deriveKey(password, fromBase64(obj.kdf.salt), obj.kdf.iterations);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(obj.cipher.iv) }, key, fromBase64(obj.data));
  } catch {
    throw new Error('パスワードが違います');
  }
  return validatePayload(JSON.parse(dec.decode(plain)));
}
