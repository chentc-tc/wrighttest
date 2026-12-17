import { z } from 'zod';
import prisma from '../prisma';

// Node 定时器使用有符号 32 位毫秒数，换算成分钟后限制输入，避免溢出导致会话立即过期。
const maxMinutes = Math.floor(0x7fffffff / 60_000);
const positiveInt = z.number().int().min(1).max(0x7fffffff);
export const browserSessionSettingsSchema = z.strictObject({
  sessionLimit: positiveInt,
  sessionUserLimit: positiveInt,
  sessionIdleMinutes: positiveInt.max(maxMinutes),
  sessionMaxMinutes: positiveInt.max(maxMinutes),
  sessionRevision: z.number().int().min(0).max(0x7ffffffe)
}).refine(s => s.sessionUserLimit <= s.sessionLimit && s.sessionIdleMinutes <= s.sessionMaxMinutes);

export type BrowserSessionSettings = z.infer<typeof browserSessionSettingsSchema>;

export async function getBrowserSessionSettings(): Promise<BrowserSessionSettings> {
  return prisma.instanceSettings.upsert({
    where: { id: 1 },
    create: { id: 1, activeLocale: 'zh-CN' },
    update: {},
    select: {
      sessionLimit: true, sessionUserLimit: true, sessionIdleMinutes: true,
      sessionMaxMinutes: true, sessionRevision: true
    }
  });
}
