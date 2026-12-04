import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import prisma from '../src/prisma';
import { openStoredArtifact, saveFile, withTraceDirectory } from '../src/services/run-artifacts';

test('legacy fallback, multi-chunk ranges, project isolation and cascade cleanup', async () => {
  const project = await prisma.project.create({ data: { name: 'Trace storage fixture' } });
  const name = 'validation-' + randomUUID() + '.zip';
  const owner = { validationProjectId: project.id };
  const bytes = randomBytes(1_250_000);
  let temp = '';
  try {
    await withTraceDirectory(async root => {
      temp = root;
      await fs.writeFile(path.join(root, name), bytes);
      const legacy = await openStoredArtifact(root, name, owner);
      assert.equal(legacy?.size, bytes.length);
      await legacy?.close();
      await saveFile(root, name, owner);
      await assert.rejects(saveFile(root, name, owner));
      await fs.unlink(path.join(root, name));
      assert.equal(await openStoredArtifact(root, name, { validationProjectId: 'other' }), null);
      const stored = await openStoredArtifact(root, name, owner);
      assert.ok(stored);
      assert.equal(stored.size, bytes.length);
      for (const [start, end] of [[0, bytes.length - 1], [524280, 524301], [bytes.length - 1, bytes.length - 1]]) {
        const chunks = [];
        for await (const part of stored.stream(start, end)) chunks.push(part);
        assert.deepEqual(Buffer.concat(chunks), bytes.subarray(start, end + 1));
      }
    });
    await assert.rejects(fs.access(temp));
  } finally {
    await prisma.project.delete({ where: { id: project.id } });
  }
  assert.equal(await prisma.runArtifactChunk.count({ where: { filename: name } }), 0);
});
