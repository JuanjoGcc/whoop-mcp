import { post } from '../client/backendClient.js';
import { ValidationError, formatErrorForTool } from '../utils/errors.js';

const VALID_SESSION_TYPES = ['power', 'speed', 'technical', 'conditioning', 'recovery'];

export const definition = {
  name: 'log_morning_session',
  description:
    'Registra una sesión matutina de entrenamiento. Requiere tipo de sesión, RPE (1-10), volumen de saltos y sprints. Ejemplo: "Registra sesión matutina RPE 7, 40 saltos, 8 sprints".',
  inputSchema: {
    type: 'object',
    properties: {
      sessionType: {
        type: 'string',
        enum: VALID_SESSION_TYPES,
        description: 'Tipo de sesión: power, speed, technical, conditioning o recovery.',
      },
      rpe: {
        type: 'number',
        minimum: 1,
        maximum: 10,
        description: 'Rate of Perceived Exertion (1-10).',
      },
      jumpVolume: {
        type: 'number',
        minimum: 0,
        description: 'Número total de saltos en la sesión.',
      },
      sprintVolume: {
        type: 'number',
        minimum: 0,
        description: 'Número total de sprints en la sesión.',
      },
      notes: {
        type: 'string',
        description: 'Notas opcionales sobre la sesión.',
      },
    },
    required: ['sessionType', 'rpe', 'jumpVolume', 'sprintVolume'],
  },
};

export async function handler(args) {
  try {
    validate(args);

    const payload = {
      session: 'morning',
      sessionType: args.sessionType,
      rpe: args.rpe,
      jumpVolume: args.jumpVolume,
      sprintVolume: args.sprintVolume,
    };
    if (args.notes) payload.notes = args.notes;

    const data = await post('/api/fatigue-log', payload);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              success: true,
              saved_entry: data,
              user_message: `Sesión matutina registrada: ${args.sessionType}, RPE ${args.rpe}, ${args.jumpVolume} saltos, ${args.sprintVolume} sprints.`,
            },
            null,
            2
          ),
        },
      ],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: JSON.stringify(formatErrorForTool(err), null, 2) }],
      isError: true,
    };
  }
}

function validate(args) {
  if (!args.sessionType || !VALID_SESSION_TYPES.includes(args.sessionType)) {
    throw new ValidationError(
      `sessionType debe ser uno de: ${VALID_SESSION_TYPES.join(', ')}. Recibido: ${args.sessionType}`,
      'sessionType'
    );
  }

  const rpe = Number(args.rpe);
  if (!Number.isInteger(rpe) || rpe < 1 || rpe > 10) {
    throw new ValidationError('rpe debe ser un entero entre 1 y 10.', 'rpe');
  }

  const jumpVolume = Number(args.jumpVolume);
  if (!Number.isInteger(jumpVolume) || jumpVolume < 0) {
    throw new ValidationError('jumpVolume debe ser un entero >= 0.', 'jumpVolume');
  }

  const sprintVolume = Number(args.sprintVolume);
  if (!Number.isInteger(sprintVolume) || sprintVolume < 0) {
    throw new ValidationError('sprintVolume debe ser un entero >= 0.', 'sprintVolume');
  }
}
