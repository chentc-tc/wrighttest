import prisma from '../prisma';

export function invalid(message: string) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

export async function assignment(projectId: string, input: { moduleId?: string | null }) {
  const { moduleId } = input;
  if (moduleId && !await prisma.checkModule.findFirst({ where: { projectId, id: moduleId } })) throw invalid('Invalid module');
  return { moduleId };
}
