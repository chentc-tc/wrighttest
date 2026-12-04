import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import prisma from '../prisma';
import { openArtifact } from './artifact-path';

// Part of the persistent format. Range requests fetch only intersecting chunks.
const CHUNK = 512 * 1024;
export const screenshotsDir = path.resolve(process.env.SCREENSHOTS_DIR || './screenshots');
export const tracesDir = path.resolve(process.env.TRACES_DIR || './traces');

type Owner = { runId: string } | { validationProjectId: string | null };

export async function withTraceDirectory<T>(work: (dir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wrighttest-trace-'));
  try {
    return await work(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() =>
      console.warn('[Artifacts] Could not remove temporary trace directory'));
  }
}

async function store(filename: string, owner: Owner, size: number,
  read: (offset: number, length: number) => Promise<Buffer>) {
  if (!size) throw new Error('Empty artifact');
  return prisma.$transaction(async tx => {
    await tx.runArtifact.create({ data: { filename, ...owner, size: BigInt(size), sha256: '' } });
    const digest = createHash('sha256');
    for (let offset = 0; offset < size; offset += CHUNK) {
      const length = Math.min(CHUNK, size - offset);
      const data = await read(offset, length);
      if (data.length !== length) throw new Error('Incomplete artifact');
      digest.update(data);
      await tx.runArtifactChunk.create({
        data: { filename, position: offset / CHUNK, data: new Uint8Array(data) },
        select: { position: true }
      });
    }
    return tx.runArtifact.update({ where: { filename }, data: { sha256: digest.digest('hex') } });
  }, { timeout: 300_000 });
}

export function saveScreenshot(runId: string, filename: string, data: Buffer) {
  return store(filename, { runId }, data.length, async (offset, length) => data.subarray(offset, offset + length));
}

export async function saveFile(root: string, filename: string, owner: Owner) {
  const { handle, size } = await openArtifact(root, filename);
  try {
    return await store(filename, owner, size, async (offset, length) => {
      const data = Buffer.allocUnsafe(length);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await handle.read(data, filled, length - filled, offset + filled);
        if (!bytesRead) throw new Error('Unexpected end of artifact');
        filled += bytesRead;
      }
      return data;
    });
  } finally {
    await handle.close();
  }
}

export async function* readChunks(filename: string, start: number, end: number) {
  for (let position = Math.floor(start / CHUNK); position <= Math.floor(end / CHUNK); position++) {
    const { data } = await prisma.runArtifactChunk.findUniqueOrThrow({
      where: { filename_position: { filename, position } }, select: { data: true }
    });
    const offset = position * CHUNK;
    const from = Math.max(0, start - offset);
    const to = Math.min(CHUNK, end - offset + 1);
    if (data.length < to) throw new Error('Incomplete artifact chunk');
    yield Buffer.from(data.buffer, data.byteOffset + from, to - from);
  }
}

export async function openStoredArtifact(root: string, filename: string, owner: Owner) {
  const record = await prisma.runArtifact.findUnique({ where: { filename } });
  if (record) {
    if ('runId' in owner ? record.runId !== owner.runId :
      !owner.validationProjectId || record.validationProjectId !== owner.validationProjectId) return null;
    return {
      size: Number(record.size),
      stream: (start: number, end: number) => Readable.from(readChunks(filename, start, end), { objectMode: false }),
      close: async () => {}
    };
  }
  // Read-only fallback during upgrades and for previously issued validation tickets.
  const legacy = await openArtifact(root, filename).catch(() => null);
  if (!legacy) return null;
  return {
    size: legacy.size,
    stream: (start: number, end: number) => legacy.handle.createReadStream({ start, end, autoClose: true }),
    close: () => legacy.handle.close()
  };
}
