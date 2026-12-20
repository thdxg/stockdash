// Minimal reader for a single-file ZIP (DART's corpCode.xml download). Uses
// the central directory, so sizes are known even when the local header has a
// data descriptor. Only "stored" (0) and "deflate" (8) are supported.

import { inflateRawSync } from "node:zlib";

export function unzipFirst(buf: Buffer): Buffer {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: end of central directory not found");
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) throw new Error("zip: bad central directory");
  const method = buf.readUInt16LE(cdOffset + 10);
  const compSize = buf.readUInt32LE(cdOffset + 20);
  const localOffset = buf.readUInt32LE(cdOffset + 42);
  if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("zip: bad local header");
  const nameLen = buf.readUInt16LE(localOffset + 26);
  const extraLen = buf.readUInt16LE(localOffset + 28);
  const start = localOffset + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + compSize);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`zip: unsupported method ${method}`);
}

/** stock_code (6 chars) → corp_code (8 digits) from DART's CORPCODE.xml; listed companies only. */
export function parseCorpCodes(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of xml.matchAll(/<list>([\s\S]*?)<\/list>/g)) {
    const body = m[1];
    const corp = /<corp_code>\s*(\d{8})\s*<\/corp_code>/.exec(body)?.[1];
    const stock = /<stock_code>\s*([0-9A-Z]{6})\s*<\/stock_code>/i.exec(body)?.[1];
    if (corp && stock) out[stock.toUpperCase()] = corp;
  }
  return out;
}
