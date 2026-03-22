import { get } from '../client/backendClient.js';
import { formatErrorForTool } from '../utils/errors.js';

export const definition = {
  name: 'get_auth_status',
  description:
    'Verifica si el usuario está autenticado con Whoop. Úsala antes de consultar datos si no estás seguro del estado de autenticación.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
};

export async function handler() {
  try {
    const data = await get('/auth/status');

    const authenticated = data.authenticated === true;

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              authenticated,
              message: authenticated
                ? 'Autenticado correctamente con Whoop.'
                : 'No autenticado con Whoop.',
              ...(authenticated
                ? {}
                : {
                    next_step:
                      'Abre http://localhost:3001/auth/whoop en tu navegador para iniciar sesión con Whoop.',
                  }),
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
