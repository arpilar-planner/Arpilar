export interface OrganizationPhaseDefinition {
  phase: number;
  shortTitle: string;
  title: string;
  subtitle: string;
  defaultTasks: {
    title: string;
    description: string;
    assignee: 'couple' | 'planner';
  }[];
}

export const ORGANIZATION_PHASES: OrganizationPhaseDefinition[] = [
  {
    phase: 1,
    shortTitle: 'Inicio',
    title: 'Fase 1 · Inicio & Locación',
    subtitle: 'Salón, fecha y estimación inicial',
    defaultTasks: [
      {
        title: 'Confirmar salón y fecha del evento',
        description: 'Validar reserva del espacio, horarios de ingreso y capacidad máxima.',
        assignee: 'planner',
      },
      {
        title: 'Definir cantidad estimada de invitados',
        description: 'Estimar asistentes a comer y después de comer para cotización inicial.',
        assignee: 'couple',
      },
      {
        title: 'Cargar invitación digital y datos base',
        description: 'Subir diseño o PDF de invitación y revisar mensaje RSVP.',
        assignee: 'couple',
      },
    ],
  },
  {
    phase: 2,
    shortTitle: 'Proveedores',
    title: 'Fase 2 · Proveedores Principales',
    subtitle: 'Selección y contratación de servicios',
    defaultTasks: [
      {
        title: 'Contratar Catering y Barra',
        description: 'Definir servicio gastronómico (incl. opción Kosher si aplica) y barras.',
        assignee: 'planner',
      },
      {
        title: 'Confirmar DJ, sonido e iluminación',
        description: 'Asegurar técnica, pista, audio de ceremonia y requerimientos eléctricos.',
        assignee: 'planner',
      },
      {
        title: 'Seleccionar Foto & Video y Ambientación',
        description: 'Definir estética floral, mobiliario y cobertura audiovisual.',
        assignee: 'couple',
      },
    ],
  },
  {
    phase: 3,
    shortTitle: 'Invitaciones',
    title: 'Fase 3 · Invitaciones & Listas',
    subtitle: 'Armado de listas y envío personalizado',
    defaultTasks: [
      {
        title: 'Armar listas de invitados (a comer / después de comer)',
        description: 'Cargar o subir las listas con acompañantes (+1), menores y adolescentes.',
        assignee: 'couple',
      },
      {
        title: 'Completar WhatsApp o mail de contacto',
        description: 'Asegurar al menos un canal de envío por cada invitado.',
        assignee: 'couple',
      },
      {
        title: 'Enviar invitaciones personalizadas',
        description: 'Compartir los enlaces personalizados para que confirmen con sus datos precargados.',
        assignee: 'couple',
      },
    ],
  },
  {
    phase: 4,
    shortTitle: 'Degustación',
    title: 'Fase 4 · Degustación & Técnica',
    subtitle: 'Pruebas gastronómicas y visita al salón',
    defaultTasks: [
      {
        title: 'Agendar y realizar degustación de menú',
        description: 'Confirmar entrada, plato principal, mesa dulce y opciones especiales.',
        assignee: 'planner',
      },
      {
        title: 'Coordinar visita técnica al salón',
        description: 'Recorrido presencial con ambientación, técnica y equipo Arpilar.',
        assignee: 'planner',
      },
      {
        title: 'Revisar menús especiales, menores y adolescentes',
        description: 'Confirmar viandas celíacas, vegetarianas, veganas e infantiles.',
        assignee: 'couple',
      },
    ],
  },
  {
    phase: 5,
    shortTitle: 'Mesas',
    title: 'Fase 5 · Confirmaciones & Mesas',
    subtitle: 'Cierre RSVP y distribución del salón',
    defaultTasks: [
      {
        title: 'Cerrar confirmaciones de asistencia (RSVP)',
        description: 'Hacer seguimiento a invitados pendientes antes del cierre con catering.',
        assignee: 'couple',
      },
      {
        title: 'Armar plano y asignación de mesas',
        description: 'Ubicar a todos los invitados confirmados en mesas medianas o grandes.',
        assignee: 'couple',
      },
      {
        title: 'Validar plano final de mesas con la planner',
        description: 'Chequear capacidades, cabecera y accesibilidad.',
        assignee: 'planner',
      },
    ],
  },
  {
    phase: 6,
    shortTitle: 'Semana final',
    title: 'Fase 6 · Semana del Evento',
    subtitle: 'Listados finales y timing operativo',
    defaultTasks: [
      {
        title: 'Enviar listados finales a recepción y catering',
        description: 'Exportar recepción, por mesa, menús especiales y totales de edades.',
        assignee: 'planner',
      },
      {
        title: 'Confirmar horarios de armado de proveedores',
        description: 'Validar ingresos, acreditaciones y logística de desmontaje.',
        assignee: 'planner',
      },
      {
        title: 'Revisar timing final del evento',
        description: 'Confirmar horarios de ceremonia, ingreso, platos y tanda de baile.',
        assignee: 'planner',
      },
    ],
  },
];

export function getPhaseDefinition(phase: number): OrganizationPhaseDefinition | undefined {
  return ORGANIZATION_PHASES.find((p) => p.phase === phase);
}
