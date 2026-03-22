export class BackendError extends Error {
  constructor(message, { status, endpoint, cause } = {}) {
    super(message);
    this.name = 'BackendError';
    this.status = status;
    this.endpoint = endpoint;
    if (cause) this.cause = cause;
  }
}

export class ValidationError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function formatErrorForTool(error) {
  if (error instanceof ValidationError) {
    return {
      success: false,
      error: 'validation_error',
      message: error.message,
      field: error.field,
    };
  }

  if (error instanceof BackendError) {
    if (error.status === 401 || error.status === 403) {
      return {
        success: false,
        error: 'auth_error',
        message: 'No autenticado con Whoop.',
        next_step: 'Abre http://localhost:3001/auth/whoop en tu navegador para autenticarte.',
      };
    }

    if (error.cause?.code === 'ECONNREFUSED' || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT') {
      return {
        success: false,
        error: 'backend_unavailable',
        message: 'El backend no está disponible. Verifica que esté corriendo en el puerto configurado.',
      };
    }

    return {
      success: false,
      error: 'backend_error',
      message: error.message,
      endpoint: error.endpoint,
    };
  }

  return {
    success: false,
    error: 'unknown_error',
    message: error.message || 'Error inesperado.',
  };
}
