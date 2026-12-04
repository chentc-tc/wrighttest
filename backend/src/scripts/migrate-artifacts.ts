import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import prisma from '../prisma';
import { openArtifact } from '../services/artifact-path';
import { readChunks, saveFile, screenshotsDir, tracesDir } from '../services/run-artifacts';

async function hash(source: AsyncIterable<Uint8Array>) {
  const digest = createHash('sha256');
  for await (const chunk of source) digest.update(chunk);
  return digest.digest('hex');
}

async function migrate() {
  const verifyOnly = process.argv.includes('--verify-only');
  const counts = { inserted: 0, verified: 0, bytes: 0, archivedValidation: 0, failed: 0 };
  async function processFile(root: string, filename: string, runId: string | null, validationProjectId: string | null = null) {
    try {
      let stored = await prisma.runArtifact.findUnique({ where: { filename } });
      if (!stored && !verifyOnly) {
        stored = await saveFile(root, filename, runId ? { runId } : { validationProjectId: null });
        counts.inserted++;
      }
      if (!stored || stored.runId !== runId || stored.validationProjectId !== validationProjectId) {
        throw new Error('Missing record or owner mismatch');
      }
      const size = Number(stored.size);
      const source = await openArtifact(root, filename).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null; // A database-only run has no legacy copy.
      });
      if (source) {
        const checksum = await hash(source.handle.createReadStream({ autoClose: true }));
        if (source.size !== size || checksum !== stored.sha256) throw new Error('Source checksum mismatch');
      }
      if (await hash(readChunks(filename, 0, size - 1)) !== stored.sha256) throw new Error('Database checksum mismatch');
      counts.bytes += size;
      counts.verified++;
      if (!runId && !validationProjectId) counts.archivedValidation++;
      if (counts.verified % 200 === 0) console.log(counts);
    } catch (error) {
      counts.failed++;
      console.error(filename, error instanceof Error ? error.message : 'Artifact migration failed');
    }
  }

  let cursor: string | undefined;
  while (true) {
    const runs = await prisma.testRun.findMany({
      where: { status: { in: ['PASSED', 'FAILED'] }, id: { gt: cursor } },
      orderBy: { id: 'asc' }, take: 100, select: { id: true, screenshots: true, tracePath: true }
    });
    if (!runs.length) break;
    for (const run of runs) {
      if (Array.isArray(run.screenshots)) {
        for (const name of run.screenshots) {
          if (typeof name === 'string') await processFile(screenshotsDir, name, run.id);
        }
      }
      if (run.tracePath) await processFile(tracesDir, run.tracePath, run.id);
    }
    cursor = runs[runs.length - 1].id;
  }

  // Old validation ZIPs carry no project reference. Archive them without granting access.
  const files = await readdir(tracesDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const pending = new Set(files.filter(name => /^validation-[a-f0-9-]+\.zip$/i.test(name)));
  const validations = await prisma.runArtifact.findMany({
    where: { runId: null }, select: { filename: true, validationProjectId: true }
  });
  for (const item of validations) {
    pending.delete(item.filename);
    await processFile(tracesDir, item.filename, null, item.validationProjectId);
  }
  for (const name of pending) await processFile(tracesDir, name, null);
  console.log('Artifact migration', counts);
  if (counts.failed) process.exitCode = 1;
}

migrate().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
