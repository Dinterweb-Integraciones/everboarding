// Hitos por cliente (tabla client_milestones). Conviven con El Norte mientras dura la transición.
// La tabla no está en database.ts a propósito: agregarla degrada otras consultas a `never`, así que
// se consulta con el cliente admin sin tipar y se mapea con estos tipos.

export const MAX_ACTIVE_MILESTONES = 3;
export const MILESTONE_TITLE_MAX_LENGTH = 120;

export type MilestoneStatus = "pending" | "active" | "completed" | "discarded";

// Tipo de hito (opcional). Pueden combinarse en la práctica, pero cada hito se etiqueta con uno.
export type MilestoneKind = "habit" | "leading_indicator" | "visible_data";

export const MILESTONE_KIND_LABELS: Record<MilestoneKind, string> = {
  habit: "Hábito instalado",
  leading_indicator: "Indicador predictivo",
  visible_data: "Dato visible",
};

export const MILESTONE_KINDS = Object.keys(MILESTONE_KIND_LABELS) as MilestoneKind[];

export function isMilestoneKind(value: unknown): value is MilestoneKind {
  return typeof value === "string" && value in MILESTONE_KIND_LABELS;
}

export type MilestoneRecord = {
  id: string;
  client_id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  status: MilestoneStatus;
  completion_note: string | null;
  discard_reason: string | null;
  completed_at: string | null;
  discarded_at: string | null;
  created_at: string;
  created_by_client: boolean;
  is_current: boolean;
  kind: MilestoneKind | null;
};

export const MILESTONE_COLUMNS =
  "id, client_id, title, description, target_date, status, completion_note, discard_reason, completed_at, discarded_at, created_at, created_by_client, is_current, kind";

// Prioridad por fecha objetivo (sin fecha al final) y, a igual fecha, por antigüedad.
export function compareMilestonesByPriority(a: MilestoneRecord, b: MilestoneRecord) {
  if (a.target_date !== b.target_date) {
    if (!a.target_date) return 1;
    if (!b.target_date) return -1;
    return a.target_date < b.target_date ? -1 : 1;
  }

  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
}

function getClosedAt(milestone: MilestoneRecord) {
  return milestone.completed_at ?? milestone.discarded_at ?? milestone.created_at;
}

// Orden de la línea, de izquierda a derecha: historial (del más antiguo al más reciente),
// activos por prioridad (el primero es el actual) y luego los que están en espera.
export function groupMilestones(milestones: MilestoneRecord[]) {
  const history = milestones
    .filter((milestone) => milestone.status === "completed" || milestone.status === "discarded")
    .sort((a, b) => (getClosedAt(a) < getClosedAt(b) ? -1 : 1));
  // El actual puede elegirse a mano (is_current); si no, es el activo con fecha más próxima.
  // Siempre va primero entre los activos.
  const active = milestones
    .filter((milestone) => milestone.status === "active")
    .sort((a, b) =>
      a.is_current !== b.is_current ? (a.is_current ? -1 : 1) : compareMilestonesByPriority(a, b),
    );
  const pending = milestones
    .filter((milestone) => milestone.status === "pending")
    .sort(compareMilestonesByPriority);

  return { history, active, pending, current: active[0] ?? null };
}

export function isMilestoneOverdue(milestone: MilestoneRecord, today = new Date()) {
  if (milestone.status !== "active" && milestone.status !== "pending") return false;
  if (!milestone.target_date) return false;

  const todayIso = today.toISOString().slice(0, 10);
  return milestone.target_date < todayIso;
}

export function formatMilestoneDate(value: string | null) {
  if (!value) return null;

  // Las fechas objetivo son `date` (sin zona); se fija el mediodía UTC para no correr el día.
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return new Intl.DateTimeFormat("es-NI", { day: "numeric", month: "short", year: "numeric" }).format(date);
}
