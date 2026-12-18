// Group keys, end-to-end encryption and Nostr event signing.
//
// A group is one random 32-byte secret, shared in its invite link. From it every member derives:
//   - a Nostr signing key: all of the group's records are published under this one public key,
//     so "give me everything by this author" fetches the whole group from any relay;
//   - an AES-256-GCM key: every record is encrypted before it leaves the phone (relays see only noise);
//   - a tag key: each record's relay address ("d" tag) is an HMAC of its id, so relays can't see structure.
import { schnorr, sha256, hmac, hkdf, bytesToHex } from '../vendor/noble.js';

const te = new TextEncoder();
const td = new TextDecoder();
const SALT = te.encode('oba-split v1');
export const KIND = 30078; // NIP-78 "application data", addressable: newest version per d tag wins

export const b64u = {
  enc(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  },
};

export function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }
export function newSecret() { return b64u.enc(randomBytes(32)); }
/** Short random id for records, members, devices: 16 url-safe characters (96 bits). */
export function newId() { return b64u.enc(randomBytes(12)); }

/** Everything a device needs to read and write one group, derived from its secret. */
export async function groupKeys(secret) {
  const raw = b64u.dec(secret);
  if (raw.length !== 32) throw new Error('Bad group key');
  let sk = hkdf(sha256, raw, SALT, te.encode('sign'), 32);
  let pub;
  for (;;) { // a scalar outside the curve order is astronomically unlikely; rehash if it ever happens
    try { pub = bytesToHex(schnorr.getPublicKey(sk)); break; } catch { sk = sha256(sk); }
  }
  const encRaw = hkdf(sha256, raw, SALT, te.encode('encrypt'), 32);
  const tagKey = hkdf(sha256, raw, SALT, te.encode('tag'), 32);
  const aes = await crypto.subtle.importKey('raw', encRaw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { sk, pub, aes, tagKey, dcache: new Map() };
}

/** The relay address of a record: HMAC(tag key, record id), 32 hex characters. */
export function dTag(keys, id) {
  let d = keys.dcache.get(id);
  if (!d) { d = bytesToHex(hmac(sha256, keys.tagKey, te.encode(id))).slice(0, 32); keys.dcache.set(id, d); }
  return d;
}

/** Encrypt a record. The d tag is bound in as associated data, so a relay can't swap records around. */
export async function seal(keys, d, obj) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(d) },
    keys.aes, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u.enc(out);
}

/** Decrypt a record; throws if it wasn't made with this group's key (or was tampered with). */
export async function unseal(keys, d, content) {
  const buf = b64u.dec(content);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12), additionalData: te.encode(d) },
    keys.aes, buf.subarray(12));
  return JSON.parse(td.decode(pt));
}

/** A signed Nostr event (NIP-01) for one record version. */
export function signEvent(keys, d, content, created_at) {
  const tags = [['d', d]];
  const idBytes = sha256(te.encode(JSON.stringify([0, keys.pub, created_at, KIND, tags, content])));
  return {
    id: bytesToHex(idBytes), pubkey: keys.pub, created_at, kind: KIND, tags, content,
    sig: bytesToHex(schnorr.sign(idBytes, keys.sk)),
  };
}
