import { fetchParallel } from '../client/backendClient.js';
import { formatErrorForTool } from '../utils/errors.js';
import { safeNumber, safeString, detectMock } from '../utils/normalize.js';

export const definition = {
  name: 'get_key_metrics',
  description:
    'Devuelve métricas clave compactas del día: recovery, fatiga, readiness, señal de mañana y fase. Ideal para respuestas rápidas tipo "Dame mis datos clave".',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
};

export async function handler() {
  try {
    const results = await fetchParallel({
      explosive: '/api/recovery/explosive',
      fatigue: '/api/fatigue-analysis',
      periodization: '/api/periodization/current',
    });

    const ex = results.explosive.data || {};
    const fa = results.fatigue.data || {};
    const pe = results.periodization.data || {};

    const isMock = detectMock(ex, fa, pe);

    const readiness = fa.readiness || {};
    const tomorrow = fa.tomorrow || {};

    const metrics = {
      recovery_hoy: safeNumber(ex.whoopRecovery ?? ex.recovery),
      fatigue_cardiovascular: safeNumber(fa.cardiovascularFatigue ?? fa.cardiovascular),
      fatigue_neuromuscular: safeNumber(fa.neuromuscularFatigue ?? fa.neuromuscular),
      readiness_tarde: safeNumber(readiness.score ?? readiness.afternoonScore),
      recovery_manana: safeNumber(tomorrow.projectedRecovery ?? tomorrow.projected),
      semaforo_manana: safeString(tomorrow.trafficLight ?? tomorrow.signal),
      fase_actual: safeString(pe.phaseName ?? pe.name),
      isMock,
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(metrics, null, 2) }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: JSON.stringify(formatErrorForTool(err), null, 2) }],
      isError: true,
    };
  }
}
