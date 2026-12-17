import redis from '../redis';
import { testQueuePrefix } from './queue';

// Observability only. Admission never relies on Redis worker counts.
const key = testQueuePrefix + ':test-runs:worker-capacity';
const ttl = 12;

export async function publishCapacity(id: string, capacity: number, running: boolean) {
  const member = id + ':' + capacity;
  if (!running) return redis.zrem(key, member);
  const [seconds] = await redis.time();
  return redis.zadd(key, Number(seconds) + ttl, member);
}

export async function workerCapacity(runLimit: number) {
  const [seconds] = await redis.time();
  await redis.zremrangebyscore(key, '-inf', seconds);
  const members = await redis.zrange(key, 0, -1);
  const workerLimits = members.map(member => Number(member.split(':')[1])).sort((a, b) => b - a);
  return {
    workerLimits,
    effectiveLimit: Math.min(runLimit, workerLimits.reduce((sum, n) => sum + n, 0))
  };
}
