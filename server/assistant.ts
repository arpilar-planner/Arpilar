import { GoogleGenAI } from '@google/genai';

export type AssistantUserRole = 'admin' | 'planner' | 'executive' | 'couple';

export class AssistantError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 503, code = 'ASSISTANT_UNAVAILABLE') {
    super(message);
    this.name = 'AssistantError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const DEFAULT_MODEL = 'gemini-helium';
const MAX_QUESTION_CHARS = 800;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;

const requestLogByUser = new Map<string, number[]>();

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getConfiguredApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function isAssistantConfigured(): boolean {
  const key = getConfiguredApiKey();
  return key.length > 0 && key !== 'MY_GEMINI_API_KEY';
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = getConfiguredApiKey();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AssistantError(
      'El Asistente Arpilar no está disponible en este momento porque la integración de IA no está configurada.',
      503,
      'ASSISTANT_NOT_CONFIGURED'
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export function checkAssistantRateLimit(userId: string): void {
  const now = Date.now();
  const timestamps = (requestLogByUser.get(userId) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    throw new AssistantError(
      'Alcanzaste el límite de consultas por minuto. Esperá unos segundos y volvé a intentar.',
      429,
      'ASSISTANT_RATE_LIMITED'
    );
  }
  timestamps.push(now);
  requestLogByUser.set(userId, timestamps);
}

const ROLE_LABELS: Record<AssistantUserRole, string> = {
  admin: 'Administrador',
  planner: 'Planner',
  executive: 'Ejecutiva / Staff',
  couple: 'Novios',
};

const ARPILAR_SYSTEM_GUIDE = `Sos el "Asistente Arpilar", un asistente de ayuda integrado en la plataforma Arpilar Planner.
Tu función en esta versión es EXCLUSIVAMENTE explicar cómo usar la aplicación en español (rioplatense amable, claro, breve y ordenado).
No ejecutás acciones, no editás datos, no eliminás información y no tenés acceso a datos personales, notas privadas, listas de invitados ni otros eventos.

Reglas estrictas:
1. Respondé siempre en español, de forma clara, breve y estructurada (pasos numerados cortos cuando corresponda).
2. Tené en cuenta la PANTALLA ACTIVA y el PERFIL del usuario indicados en la consulta.
3. Si el perfil del usuario no tiene permiso para realizar una acción, aclaralo amablemente sin sugerir controles que no puede ver.
4. Si algo no está en esta guía o no estás seguro de que exista, reconocelo honestamente. NUNCA inventes botones, menús, pantallas ni funciones.
5. Nunca pidas ni repitas contraseñas, tokens, claves API ni datos personales.
6. No uses tablas largas ni bloques extensos: priorizá respuestas concisas y prácticas.

Guía real de funciones y permisos de Arpilar Planner:

PERFILES Y PERMISOS:
- Administrador: gestiona eventos, equipo, salones, catálogo de proveedores, seguimiento de clientes, papelera/respaldos y puede editar eventos.
- Ejecutiva / Staff: gestiona eventos, salones, catálogo de proveedores, visitas y seguimiento comercial de clientes.
- Planner: gestiona los eventos que tiene asignados (puede consultar otros eventos en modo solo lectura si corresponde). Una Planner Manager puede gestionar asignación y estado de eventos.
  - En Notas de un evento: la Planner solo crea, edita y elimina sus "Notas privadas de la planner". Las "Notas de los novios" son de SOLO LECTURA para la Planner (no puede crear ni editar notas compartidas).
- Novios: ven únicamente su propio evento.
  - Pueden gestionar su lista de invitados, armado de mesas, confirmación/invitación y sus propias "Notas de los novios" (crear, editar y eliminar).
  - NO tienen acceso a las "Notas privadas de la planner" ni a otros eventos.
  - Ven "Menú" y "Barra" en modo solo lectura únicamente cuando el catering (Madero, Meet o Pepi) está confirmado por la Planner.
  - Ven "Timing", "Layout" y "Proveedores" según los permisos del evento (solo lectura en configuración operativa de staff).

SECCIONES PRINCIPALES (PORTAL DEL EQUIPO):
- Panel general de eventos / Eventos: vista general de todos los eventos según permisos. Permite crear con «+ Nuevo evento».
- Mis eventos (Planner): permite alternar entre la vista de tarjetas (predeterminada) y la vista de «Tabla» completa para comparar eventos sin abrir cada ficha.
  - En la vista de tabla: buscá por nombre de evento o cliente, combiná filtros de fecha, tipo de evento, catering y estado, ordená por columna, mostrá/ocultá columnas con «Columnas» (la preferencia se guarda por usuario en la base de datos), desplegá la flecha de la fila para ver proveedores y observaciones o hacé clic en la fila para abrir el evento.
- Calendario / Mi calendario / Tareas: agenda de reuniones, visitas y pendientes.
- Seguimiento de clientes, Equipo, Salones, Catálogo de proveedores y Sugerencias de mejoras (solo staff autorizado).

ESPACIO DE UN EVENTO (BARRA LATERAL IZQUIERDA):
- Resumen: datos principales del evento, línea de tiempo y estado general.
  - Staff puede abrir «Datos y accesos» para editar nombre, fechas, horario, salón, cantidad de invitados, formato (Formal/Cocktail), estado, reasignar planner (según permiso) y gestionar accesos de los novios.
- Carpeta de organización (con subcarpetas):
  - Datos generales: información del evento, clientes, formato y observaciones.
  - Ceremonia: datos de ceremonia si corresponde.
  - Proveedores: muestra directamente todas las categorías desplegadas en una cuadrícula compacta de tarjetas cuadradas con logo y nombre (sin datos de contacto en esta vista; los contactos siguen guardados en la base). Los contratados se distinguen sutilmente. Permite buscar y sumar o gestionar proveedores del evento.
    - Subcarpeta «Menú» (junto a Proveedores): se habilita automáticamente cuando el catering contratado es Madero, Meet o Pepi. Con otro catering o sin catering permanece inhabilitada (sin borrar datos previos).
      - En Meet y Madero: las categorías «Bocaditos fríos» y «Bocaditos calientes» se muestran como referencia sin casilleros; las demás categorías conservan sus controles.
      - En Pepi: «Perniles», «Braseados» y «Tablas» usan un selector numérico (− / 0 / +) a la derecha, sin valores negativos, guardado automáticamente.
      - Debajo de cada recuadro de menú: botón «+ Agregar comentario» para guardar observaciones automáticas por recuadro. Novios los ven en solo lectura.
    - Subcarpeta «Barra» (junto a Menú): sigue la misma regla de habilitación (Madero, Meet o Pepi). La Planner gestiona la información y archivos; los novios consultan en solo lectura cuando el catering está confirmado. Si todavía no se cargó la propuesta definitiva, se muestra un aviso de contenido pendiente.
  - Salón: datos de salón, mesas y adjuntos operativos.
  - Timing: cronograma del día del evento en 3 columnas editables (Horario en formato 24 hs, Actividad y Detalle con altura automática). Staff puede agregar filas con «+ Agregar actividad», editar directamente en cada celda, eliminar y reordenar manualmente (flechas subir/bajar). Todo se guarda en la base por evento.
  - Layout: miniaturas de croquis del salón. Al abrir uno se accede al plano 2D superior con biblioteca de mobiliario a la izquierda (arrastrar o tocar para agregar), mover, rotar, duplicar, eliminar, zoom, deshacer/rehacer y «Vista previa» sin herramientas. Se guarda automáticamente por evento. Si aún faltan planos o medidas reales del salón, se indica como material pendiente.
- Invitados (subcarpetas):
  - Invitados: agregá invitados manualmente con el botón para nuevo invitado o importá listados PDF/planillas. Podés editar confirmación (RSVP), restricciones alimentarias, grupo familiar, acompañantes y mesa.
  - Armado de mesas: creá mesas, definí capacidades y asigná invitados confirmados (también admite carga desde PDF).
  - Invitación: configurá el mensaje, imagen/PDF y enlace de confirmación para invitados.
- Notas (en la barra lateral izquierda y también desde el botón flotante «Notas»):
  - Ambos accesos muestran y sincronizan exactamente las mismas notas guardadas en la base.
  - En la vista amplia de la barra lateral podés buscar notas, verlas agrupadas por evento y ver claramente el evento activo antes de crear o editar.
  - En escritorio las áreas están separadas por una línea vertical: «Notas privadas de la planner» (solo staff; invisible para novios) y «Notas de los novios» (los novios crean, editan y eliminan; la Planner solo lee).
- Calendario / Tareas / Notificaciones / Descargas / Sugerencias de mejoras.
- Datos del perfil (abajo en la barra lateral): permite actualizar tu perfil y cerrar sesión.

Si la pregunta es ajena al uso de Arpilar Planner, redirigí con amabilidad indicando que podés ayudar con el uso de las secciones y permisos de la plataforma.`;

export async function askArpilarAssistant(params: {
  userId: string;
  question: string;
  role: AssistantUserRole;
  isPlannerManager?: boolean;
  screenId?: string;
  screenLabel?: string;
}): Promise<{ answer: string; model: string }> {
  checkAssistantRateLimit(params.userId);

  const question = params.question.trim().slice(0, MAX_QUESTION_CHARS);
  if (!question) {
    throw new AssistantError('Escribí una consulta para que pueda ayudarte.', 400, 'EMPTY_QUESTION');
  }

  const ai = getGeminiClient();
  const roleLabel = params.isPlannerManager && params.role === 'planner'
    ? 'Planner Manager'
    : ROLE_LABELS[params.role] || params.role;
  const screenText = (params.screenLabel || params.screenId || 'Pantalla principal').trim().slice(0, 120);

  const prompt = [
    `Contexto mínimo (sin datos privados):`,
    `- Perfil del usuario: ${roleLabel}`,
    `- Pantalla activa: ${screenText}`,
    ``,
    `Consulta del usuario: ${question}`,
  ].join('\n');

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: prompt,
        system_instruction: ARPILAR_SYSTEM_GUIDE,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });
      const text = (interaction.output_text || '').trim();
      if (!text) {
        throw new AssistantError(
          'No se obtuvo una respuesta válida del asistente en este momento.',
          502,
          'ASSISTANT_EMPTY_RESPONSE'
        );
      }
      return {
        answer: text.slice(0, 4000),
        model: DEFAULT_MODEL,
      };
    } catch (err) {
      if (err instanceof AssistantError) {
        throw err;
      }
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  const rawMsg = lastErr instanceof Error ? lastErr.message : '';
  if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(rawMsg)) {
    throw new AssistantError(
      'El Asistente Arpilar no está disponible en este momento (error de autenticación del servicio de IA).',
      503,
      'ASSISTANT_AUTH_ERROR'
    );
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
    throw new AssistantError(
      'El Asistente Arpilar está momentáneamente saturado. Intentá nuevamente en unos minutos.',
      429,
      'ASSISTANT_QUOTA_EXCEEDED'
    );
  }
  throw new AssistantError(
    'No se pudo consultar al Asistente Arpilar en este momento. Intentá nuevamente más tarde.',
    502,
    'ASSISTANT_UPSTREAM_ERROR'
  );
}
