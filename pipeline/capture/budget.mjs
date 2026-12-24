/** What a picture may cost on the player's graphics setting. */
export const budgetFor = (budgets, quality) => ({ ...budgets, ...budgets[quality] });

/** Hardware-independent checks. Frame rate is deliberately absent: cloud machines render on the CPU. */
export function checkBudget(probe, budgets, consoleErrors) {
  const problems = [];
  for (const metric of ['triangles', 'drawCalls', 'textureMemoryMB']) {
    if (!Number.isFinite(probe?.[metric])) problems.push(`${metric} was not reported`);
    else if (probe[metric] > budgets[metric]) problems.push(`${metric} ${Math.round(probe[metric])} is over the limit of ${budgets[metric]}`);
  }
  if (probe && !(probe.triangles > 0 && probe.drawCalls > 0)) problems.push('nothing was drawn');
  if (probe?.finite !== true) problems.push('NaN or infinite values in the scene');
  for (const e of consoleErrors) problems.push(`console error: ${e}`);
  return problems;
}
