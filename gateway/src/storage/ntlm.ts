import { createCipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { StorageError } from "./types.ts";

/**
 * Sign-in at a Windows share (SMB): NTLMv2 inside SPNEGO (MS-NLMP), as every NAS and Windows offers it to people without
 * a domain controller. The password never goes out, only an answer to the challenge of the server.
 */

const hmacMd5 = (key: Buffer, ...parts: Buffer[]) => {
  const h = createHmac("md5", key);
  for (const p of parts) h.update(p);
  return h.digest();
};

/** MD4 (RFC 1320): Node has none any more, and NTLM stores passwords this way. Safe for nothing else. */
export function md4(message: Buffer): Buffer {
  const padded = Buffer.alloc(((message.length + 72) >> 6) << 6);
  message.copy(padded);
  padded[message.length] = 0x80;
  padded.writeBigUInt64LE(BigInt(message.length) * 8n, padded.length - 8);
  const rot = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  let [a, b, c, d] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  const rounds = [
    {
      add: 0,
      order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      by: [3, 7, 11, 19],
      f: (x: number, y: number, z: number) => (x & y) | (~x & z),
    },
    {
      add: 0x5a827999,
      order: [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15],
      by: [3, 5, 9, 13],
      f: (x: number, y: number, z: number) => (x & y) | (x & z) | (y & z),
    },
    {
      add: 0x6ed9eba1,
      order: [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15],
      by: [3, 9, 11, 15],
      f: (x: number, y: number, z: number) => x ^ y ^ z,
    },
  ];
  for (let at = 0; at < padded.length; at += 64) {
    const before = [a, b, c, d] as const;
    for (const { add, order, by, f } of rounds)
      for (let i = 0; i < 16; i++) {
        const sum = (a + f(b, c, d) + padded.readInt32LE(at + order[i]! * 4) + add) | 0;
        [a, b, c, d] = [d, rot(sum, by[i % 4]!), b, c];
      }
    a = (a + before[0]) | 0;
    b = (b + before[1]) | 0;
    c = (c + before[2]) | 0;
    d = (d + before[3]) | 0;
  }
  const out = Buffer.alloc(16);
  [a, b, c, d].forEach((x, i) => out.writeInt32LE(x, i * 4));
  return out;
}

/** RC4: only wraps the session key, as NTLM wants it. */
export function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(
    data.map((x) => {
      i = (i + 1) & 255;
      j = (j + s[i]!) & 255;
      [s[i], s[j]] = [s[j]!, s[i]!];
      return x ^ s[(s[i]! + s[j]!) & 255]!;
    }),
  );
}

/** AES-CMAC (RFC 4493). */
export function cmac(key: Buffer, message: Buffer): Buffer {
  const cbc = (data: Buffer) => {
    const c = createCipheriv("aes-128-cbc", key, Buffer.alloc(16)).setAutoPadding(false);
    return Buffer.concat([c.update(data), c.final()]);
  };
  const double = (x: Buffer) => {
    const n = BigInt(`0x${x.toString("hex")}`) << 1n;
    const over = n >> 128n ? 0x87n : 0n;
    return Buffer.from(((n & ((1n << 128n) - 1n)) ^ over).toString(16).padStart(32, "0"), "hex");
  };
  const whole = message.length > 0 && message.length % 16 === 0;
  const k1 = double(cbc(Buffer.alloc(16)));
  const last = whole ? k1 : double(k1);
  const data = whole ? Buffer.from(message) : Buffer.alloc((message.length >> 4) * 16 + 16);
  if (!whole) {
    message.copy(data);
    data[message.length] = 0x80;
  }
  for (let i = 0; i < 16; i++) data[data.length - 16 + i]! ^= last[i]!;
  return cbc(data).subarray(-16);
}

/** SP 800-108 in counter mode with HMAC-SHA256, 128 bits: every key of SMB 3. */
export const derive = (key: Buffer, label: string, context: Buffer) =>
  createHmac("sha256", key)
    .update(Buffer.from([0, 0, 0, 1]))
    .update(`${label}\0`)
    .update(Buffer.from([0]))
    .update(context)
    .update(Buffer.from([0, 0, 0, 0x80]))
    .digest()
    .subarray(0, 16);

export const sha512 = (...parts: Buffer[]) => {
  const h = createHash("sha512");
  for (const p of parts) h.update(p);
  return h.digest();
};

const utf16 = (text: string) => Buffer.from(text, "utf16le");
const SIGNATURE = Buffer.from("NTLMSSP\0", "latin1");
/** Unicode, target name, sign, NTLM, always sign, extended session security, target info, 128 bit, key exchange, 56 bit. */
const FLAGS = 0xe0888215;

/** `DOMAIN\user`, or a user alone. */
export function accountOf(user: string): { domain: string; name: string } {
  const at = user.indexOf("\\");
  return at < 0
    ? { domain: "", name: user }
    : { domain: user.slice(0, at), name: user.slice(at + 1) };
}

export const ntowf = (user: string, password: string) => {
  const { domain, name } = accountOf(user);
  return hmacMd5(md4(utf16(password)), utf16(name.toUpperCase() + domain));
};

export function hello(): Buffer {
  const out = Buffer.alloc(32);
  SIGNATURE.copy(out);
  out.writeUInt32LE(1, 8);
  out.writeUInt32LE(FLAGS, 12);
  return out;
}

export interface Challenge {
  raw: Buffer;
  nonce: Buffer;
  /** Pairs of the target info: names of the server, its time. */
  info: [number, Buffer][];
}

export function readChallenge(raw: Buffer): Challenge {
  const wrong = new StorageError(
    "The server asks for a sign-in that is not supported (NTLM only).",
  );
  if (raw.length < 48 || !raw.subarray(0, 8).equals(SIGNATURE) || raw.readUInt32LE(8) !== 2)
    throw wrong;
  const length = raw.readUInt16LE(40);
  const at = raw.readUInt32LE(44);
  const info: [number, Buffer][] = [];
  const block = raw.subarray(at, at + length);
  if (block.length !== length) throw wrong;
  for (let i = 0; i + 4 <= block.length;) {
    const id = block.readUInt16LE(i);
    const size = block.readUInt16LE(i + 2);
    if (id === 0) break;
    info.push([id, block.subarray(i + 4, i + 4 + size)]);
    i += 4 + size;
  }
  return { raw, nonce: raw.subarray(24, 32), info };
}

/** The proof of NTLMv2 and the key it gives. */
export function proofOf(key: Buffer, nonce: Buffer, blob: Buffer) {
  const proof = hmacMd5(key, nonce, blob);
  return { proof, base: hmacMd5(key, proof) };
}

/** The answer to the challenge, and the key of the session. */
export function answer(
  first: Buffer,
  challenge: Challenge,
  who: { user: string; password: string; host: string },
): { message: Buffer; key: Buffer } {
  const { domain, name } = accountOf(who.user);
  const stamp = challenge.info.find(([id]) => id === 7)?.[1];
  const time = Buffer.alloc(8);
  time.writeBigUInt64LE((BigInt(Date.now()) + 11644473600000n) * 10000n);
  const flag = Buffer.from([2, 0, 0, 0]);
  const info = [
    ...challenge.info.filter(([id]) => id !== 6 && id !== 9),
    // There is a checksum over all three messages, and this is the server that was meant.
    [6, flag] as const,
    [9, utf16(`cifs/${who.host}`)] as const,
  ].flatMap(([id, value]) => {
    const head = Buffer.alloc(4);
    head.writeUInt16LE(id, 0);
    head.writeUInt16LE(value.length, 2);
    return [head, value];
  });
  const blob = Buffer.concat([
    Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]),
    stamp?.length === 8 ? stamp : time,
    randomBytes(8),
    Buffer.alloc(4),
    ...info,
    Buffer.alloc(8),
  ]);
  const { proof, base } = proofOf(ntowf(who.user, who.password), challenge.nonce, blob);
  const key = randomBytes(16);
  const parts = [
    Buffer.alloc(24),
    Buffer.concat([proof, blob]),
    utf16(domain),
    utf16(name),
    Buffer.alloc(0),
    rc4(base, key),
  ];
  const head = Buffer.alloc(88);
  SIGNATURE.copy(head);
  head.writeUInt32LE(3, 8);
  let at = head.length;
  parts.forEach((p, i) => {
    head.writeUInt16LE(p.length, 12 + i * 8);
    head.writeUInt16LE(p.length, 14 + i * 8);
    head.writeUInt32LE(at, 16 + i * 8);
    at += p.length;
  });
  head.writeUInt32LE(FLAGS, 60);
  const message = Buffer.concat([head, ...parts]);
  hmacMd5(key, first, challenge.raw, message).copy(message, 72);
  return { message, key };
}

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const size = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const SPNEGO = Buffer.from("06062b0601050502", "hex");
const NTLM = Buffer.from("060a2b06010401823702020a", "hex");

const WAYS = der(0x30, NTLM);

/** SPNEGO around the first message, naming NTLM as the only way. */
export const wrapFirst = (token: Buffer) =>
  der(0x60, SPNEGO, der(0xa0, der(0x30, der(0xa0, WAYS), der(0xa2, der(4, token)))));

/** Around the answer, with a signature over the list of ways: Samba goes on only with it. */
export const wrapNext = (token: Buffer, key: Buffer) =>
  der(0xa1, der(0x30, der(0xa2, der(4, token)), der(0xa3, der(4, sign(key, WAYS)))));

/** The first signature of an NTLM session (MS-NLMP 3.4.4.2). */
export function sign(key: Buffer, message: Buffer): Buffer {
  const keyFor = (what: string) =>
    createHash("md5")
      .update(key)
      .update(`session key to client-to-server ${what} key magic constant\0`)
      .digest();
  const sum = hmacMd5(keyFor("signing"), Buffer.alloc(4), message).subarray(0, 8);
  return Buffer.concat([Buffer.from([1, 0, 0, 0]), rc4(keyFor("sealing"), sum), Buffer.alloc(4)]);
}

/** The NTLM message in an SPNEGO answer. */
export function unwrap(blob: Buffer): Buffer {
  const at = blob.indexOf(SIGNATURE);
  if (at < 0) return Buffer.alloc(0);
  const length =
    blob[at - 4] === 4 && blob[at - 3] === 0x82
      ? blob.readUInt16BE(at - 2)
      : blob[at - 3] === 4 && blob[at - 2] === 0x81
        ? blob[at - 1]!
        : blob[at - 2] === 4
          ? blob[at - 1]!
          : blob.length - at;
  return blob.subarray(at, at + length);
}
