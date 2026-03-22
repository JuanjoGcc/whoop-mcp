# MCP Whoop OpenClaw

Servidor MCP que expone datos de Whoop a través de tu backend Express existente (puerto 3001).

## Instalación

```bash
cd mcp-whoop-openclaw
npm install
```

## Variables de entorno

Copia `.env.example` a `.env` y ajusta si es necesario:

```env
BACKEND_BASE_URL=http://localhost:3001
REQUEST_TIMEOUT_MS=8000
LOG_LEVEL=info
```

## Arrancar el MCP

```bash
# Producción
npm start

# Desarrollo (auto-reload)
npm run dev
```

El servidor se comunica vía stdio (estándar MCP).

## Conectar a OpenClaw

En la configuración de OpenClaw, agrega el MCP:

```json
{
  "mcpServers": {
    "whoop": {
      "command": "node",
      "args": ["src/server.js"],
      "cwd": "/ruta/a/mcp-whoop-openclaw",
      "env": {
        "BACKEND_BASE_URL": "http://localhost:3001"
      }
    }
  }
}
```

## Tools disponibles

### `get_auth_status`

Verifica autenticación con Whoop.

```
→ Sin parámetros
← { authenticated, message, next_step? }
```

### `get_daily_summary`

Resumen consolidado del día: recovery, fatiga, readiness, periodización, proyección de mañana.

```
→ Sin parámetros
← { date, recovery, fatigue, readiness, tomorrow, periodization, recommendation_short, recommendation_detailed, isMock, sources_status }
```

### `get_key_metrics`

Métricas clave compactas.

```
→ Sin parámetros
← { recovery_hoy, fatigue_cardiovascular, fatigue_neuromuscular, readiness_tarde, recovery_manana, semaforo_manana, fase_actual, isMock }
```

### `log_morning_session`

Registra sesión matutina.

```
→ { sessionType: "power"|"speed"|"technical"|"conditioning"|"recovery", rpe: 1-10, jumpVolume: ≥0, sprintVolume: ≥0, notes?: string }
← { success, saved_entry, user_message }
```

## Ejemplos de uso natural

| Pregunta | Tool |
|---|---|
| "Dame mis datos clave de hoy" | `get_key_metrics` |
| "¿Puedo hacer potencia esta tarde?" | `get_daily_summary` |
| "Registra sesión matutina RPE 7, 40 saltos, 8 sprints" | `log_morning_session` |

## Troubleshooting

| Problema | Solución |
|---|---|
| `ECONNREFUSED` | Backend apagado o `BACKEND_BASE_URL` incorrecto |
| Siempre devuelve mock | Autenticación pendiente → `http://localhost:3001/auth/whoop` |
| 401 en endpoints | Tokens expirados → re-autenticar |
| `get_daily_summary` incompleto | Revisar `sources_status` en la respuesta |
| `log_morning_session` falla | Verificar `rpe` (1-10), `sessionType` válido |

## Requisitos

- Node.js 18+
- Backend Express corriendo en puerto 3001
- Usuario autenticado con Whoop al menos una vez
