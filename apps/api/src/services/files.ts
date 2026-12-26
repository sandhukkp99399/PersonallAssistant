import { randomUUID } from 'node:crypto';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { storage } from '../integrations/storage';
import { FileMeta, User } from '../models';
import { AppError, notFound } from '../utils/errors';
import { errInfo, log } from '../utils/logger';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_TEXT = 2_000_000;
const MAX_UNZIPPED = 100 * 1024 * 1024;

/** Lists a zip's entries from its central directory, so a zip bomb is refused before unpacking. */
function zipEntries(b: Buffer) {
  const names: string[] = [];
  let size = 0;
  for (let i = b.indexOf('PK\x01\x02', 0, 'latin1'); i >= 0 && i + 46 <= b.length; i = b.indexOf('PK\x01\x02', i + 46, 'latin1')) {
    size += b.readUInt32LE(i + 24);
    names.push(b.toString('utf8', i + 46, i + 46 + b.readUInt16LE(i + 28)));
  }
  return { names, size };
}

/** Decides the type from the bytes; the browser's claimed type and extension are not trusted. */
export function detectType(b: Buffer): string | null {
  const hex = b.subarray(0, 12).toString('hex');
  if (hex.startsWith('89504e470d0a1a0a')) return 'image/png';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (/^47494638(37|39)61/.test(hex)) return 'image/gif';
  if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250') return 'image/webp';
  if (b.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (hex.startsWith('504b0304')) {
    const z = zipEntries(b);
    return z.names.includes('word/document.xml') && z.size <= MAX_UNZIPPED ? DOCX : null;
  }
  if (b.includes(0)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return 'text/plain';
  } catch {
    return null;
  }
}

async function readText(b: Buffer, type: string): Promise<string> {
  if (type === 'text/plain') return b.toString('utf8');
  if (type === DOCX) return (await mammoth.extractRawText({ buffer: b })).value;
  if (type === 'application/pdf') return (await extractText(await getDocumentProxy(new Uint8Array(b)), { mergePages: true })).text;
  return '';
}

export async function saveFile(userId: string, name: string, data: Buffer) {
  if (!data.length) throw new AppError(422, 'empty_file', 'That file is empty.');
  const mimeType = detectType(data);
  if (!mimeType) throw new AppError(415, 'unsupported_file', 'Upload a PDF, DOCX, TXT, PNG, JPEG, GIF or WebP file.');
  let text = '';
  let textStatus: 'extracted' | 'none' | 'failed' = 'none';
  if (!mimeType.startsWith('image/')) {
    try {
      text = (await readText(data, mimeType)).trim();
      if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n[The rest of this document was not indexed because it is too long.]`;
      textStatus = text ? 'extracted' : 'none';
    } catch (e) {
      log.warn('text_extraction_failed', { mimeType, ...errInfo(e) });
      textStatus = 'failed';
    }
  }
  const storageKey = `${userId}/${randomUUID()}`;
  await storage.put(storageKey, data);
  try {
    // eslint-disable-next-line no-control-regex
    const safe = name.replace(/[\x00-\x1f"\\/<>]/g, '_').slice(-160) || 'file';
    const doc = (
      await FileMeta.create({ userId, name: safe, mimeType, size: data.length, storageKey, extractedText: text, textStatus })
    ).toObject();
    return publicFile(doc);
  } catch (e) {
    await storage.remove(storageKey);
    throw e;
  }
}
export const publicFile = (d: Record<string, any>) => ({
  _id: String(d._id),
  name: d.name,
  mimeType: d.mimeType,
  size: d.size,
  textStatus: d.textStatus,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

export async function getFile(userId: string, id: string, withText = false) {
  const doc = await FileMeta.findOne({ _id: id, userId })
    .select(withText ? '+extractedText' : '')
    .lean();
  if (!doc) throw notFound('File');
  return doc;
}
export async function deleteFile(userId: string, id: string) {
  const doc = await FileMeta.findOneAndDelete({ _id: id, userId });
  if (!doc) throw notFound('File');
  await storage.remove(doc.storageKey);
  await User.updateOne({ _id: userId, profileImage: id }, { profileImage: null });
}
