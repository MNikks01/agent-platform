import type { RiskLevel } from './executions.ts';

/**
 * What an agent may do in a workspace, from the strictest to the widest. The order matters: when two
 * modes apply to a run, the stricter one counts.
 */
export const MODES = ['RESTRICTED', 'ADVISORY', 'ASSISTED', 'CONTROLLED'] as const;
export type Mode = (typeof MODES)[number];

/**
 * What a tool does to the world. `prepares` changes only a throw-away copy that belongs to the run,
 * such as a sandbox. `changes` alters anything else.
 */
export const EFFECTS = ['reads', 'prepares', 'changes'] as const;
export type Effect = (typeof EFFECTS)[number];

export type Verdict = 'allow' | 'approve' | 'deny';

/**
 * The one place that decides whether a tool may run by itself, waits for a person, or may not run.
 * The runtime enforces it before every call, and the web app shows it. No model takes part.
 */
export function decide(mode: Mode, tool: { effect: Effect; risk: RiskLevel }): Verdict {
  const isRisky = tool.risk === 'high' || tool.risk === 'critical';
  if (mode === 'RESTRICTED') {
    if (tool.effect !== 'reads' || isRisky) return 'deny';
    return tool.risk === 'low' ? 'allow' : 'approve';
  }
  if (tool.effect === 'changes') return mode === 'CONTROLLED' ? 'approve' : 'deny';
  if (tool.effect === 'prepares' && mode === 'ADVISORY') return 'deny';
  return isRisky ? 'approve' : 'allow';
}

export const stricter = (a: Mode, b: Mode): Mode => (MODES.indexOf(a) <= MODES.indexOf(b) ? a : b);
