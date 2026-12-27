import { evaluationRun, type EvaluationRun } from '@platform/contracts';
import { z } from 'zod';
import results from './evaluation-results.json' with { type: 'json' };

/**
 * The results belong to the code they tested, so they are kept, reviewed and shipped with it. A
 * server then shows them without ever running an evaluation. Oldest first.
 */
export const evaluationResults: readonly EvaluationRun[] = z.array(evaluationRun).parse(results);
