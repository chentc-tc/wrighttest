export function runStepProgress({ stepResults, totalSteps, status }: { stepResults: unknown; totalSteps: number | null; status: string }) {
  if (!Array.isArray(stepResults)) return {};
  const executedSteps = stepResults.length;
  const failedSteps = stepResults.filter(step => step?.status === 'failed').length;
  const unexecutedSteps = totalSteps === null ? undefined : Math.max(0, totalSteps - executedSteps);
  const terminal = status === 'PASSED' || status === 'FAILED';
  return {
    executedSteps, failedSteps, passedSteps: executedSteps - failedSteps, unexecutedSteps,
    progressPercent: totalSteps ? Math.min(100, Math.round(executedSteps / totalSteps * 100)) : undefined,
    firstUnexecutedStep: terminal && unexecutedSteps ? executedSteps + 1 : undefined
  };
}
