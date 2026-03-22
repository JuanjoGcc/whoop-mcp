import { fetchParallel } from '../client/backendClient.js';
import { formatErrorForTool } from '../utils/errors.js';
import { safeNumber, safeString, detectMock, buildSourcesStatus } from '../utils/normalize.js';

export const definition = {
  name: 'get_daily_summary',
  description:
    'Obtiene el resumen consolidado del día: recovery, fatiga, readiness, periodización y proyección de mañana. Ideal para responder "¿Cómo estoy hoy?" o "¿Puedo entrenar esta tarde?".',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
};

export async function handler() {
  try {
    const results = await fetchParallel({
      dualSession: '/api/dual-session/today',
      explosive: '/api/recovery/explosive',
      fatigue: '/api/fatigue-analysis',
      periodization: '/api/periodization/current',
    });

    const ds = results.dualSession.data || {};
    const ex = results.explosive.data || {};
    const fa = results.fatigue.data || {};
    const pe = results.periodization.data || {};

    const isMock = detectMock(ds, ex, fa, pe);
    const sourcesStatus = buildSourcesStatus(results);

    // Build recovery section
    const whoopRecovery = safeNumber(ex.whoopRecovery ?? ds.recovery?.score);
    const explosiveRecovery = safeNumber(ex.explosiveRecovery);
    const delta = safeNumber(ex.delta);

    // Build fatigue section
    const cardiovascularFatigue = safeNumber(fa.cardiovascularFatigue ?? fa.cardiovascular);
    const neuromuscularFatigue = safeNumber(fa.neuromuscularFatigue ?? fa.neuromuscular);
    const cnsLoadLast3Days = safeNumber(fa.cnsLoadLast3Days ?? fa.cnsLoad);

    // Build readiness section
    const readiness = ds.readiness || fa.readiness || {};
    const readinessScore = safeNumber(readiness.score ?? readiness.afternoonScore);
    const recommendation = safeString(readiness.recommendation);
    const optimalStartTime = safeString(readiness.optimalStartTime);
    const warningFlags = readiness.warningFlags || readiness.warnings || [];

    // Build tomorrow section
    const tomorrow = ds.tomorrow || fa.tomorrow || {};
    const projectedRecovery = safeNumber(tomorrow.projectedRecovery ?? tomorrow.projected);
    const trafficLight = safeString(tomorrow.trafficLight ?? tomorrow.signal);
    const tomorrowRec = safeString(tomorrow.recommendation);

    // Build periodization section
    const phase = safeNumber(pe.phase ?? pe.currentPhase);
    const phaseName = safeString(pe.phaseName ?? pe.name);
    const strainGuideline = safeString(pe.strainGuideline ?? pe.strain);
    const recoveryExpectation = safeString(pe.recoveryExpectation ?? pe.recovery);

    // Build recommendations
    const recommendationShort =
      safeString(ds.recommendationShort ?? ds.recommendation_short) ||
      buildShortRecommendation(readinessScore, trafficLight);

    const recommendationDetailed =
      safeString(ds.recommendationDetailed ?? ds.recommendation_detailed) ||
      buildDetailedRecommendation({
        readinessScore,
        cardiovascularFatigue,
        neuromuscularFatigue,
        trafficLight,
        phaseName,
      });

    const summary = {
      date: new Date().toISOString().slice(0, 10),
      recovery: { whoopRecovery, explosiveRecovery, delta },
      fatigue: { cardiovascularFatigue, neuromuscularFatigue, cnsLoadLast3Days },
      readiness: {
        score: readinessScore,
        recommendation,
        optimalStartTime,
        warningFlags,
      },
      tomorrow: {
        projectedRecovery,
        trafficLight,
        recommendation: tomorrowRec,
      },
      periodization: { phase, phaseName, strainGuideline, recoveryExpectation },
      recommendation_short: recommendationShort,
      recommendation_detailed: recommendationDetailed,
      isMock,
      sources_status: sourcesStatus,
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: JSON.stringify(formatErrorForTool(err), null, 2) }],
      isError: true,
    };
  }
}

function buildShortRecommendation(readinessScore, trafficLight) {
  if (readinessScore === null) return 'Datos insuficientes para recomendación.';
  if (readinessScore >= 70) return 'Buen día para entrenar con intensidad moderada-alta.';
  if (readinessScore >= 40) return 'Día aceptable, modera la intensidad.';
  return 'Recovery bajo. Prioriza descanso o sesión técnica ligera.';
}

function buildDetailedRecommendation({ readinessScore, cardiovascularFatigue, neuromuscularFatigue, trafficLight, phaseName }) {
  const parts = [];

  if (readinessScore !== null) {
    parts.push(`Readiness: ${readinessScore}%.`);
  }
  if (cardiovascularFatigue !== null) {
    parts.push(`Fatiga cardiovascular: ${cardiovascularFatigue}.`);
  }
  if (neuromuscularFatigue !== null) {
    parts.push(`Fatiga neuromuscular: ${neuromuscularFatigue}.`);
  }
  if (phaseName) {
    parts.push(`Fase actual: ${phaseName}.`);
  }
  if (trafficLight) {
    parts.push(`Señal para mañana: ${trafficLight}.`);
  }

  if (parts.length === 0) return 'No hay datos suficientes para generar recomendación detallada.';
  return parts.join(' ');
}
