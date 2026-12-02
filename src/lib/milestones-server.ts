import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  MAX_ACTIVE_MILESTONES,
  MILESTONE_COLUMNS,
  MILESTONE_TITLE_MAX_LENGTH,
  compareMilestonesByPriority,
  isMilestoneKind,
  type MilestoneKind,
  type MilestoneRecord,
} from "@/lib/milestones";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UntypedAdmin = any;

export function getMilestonesAdmin(): UntypedAdmin {
  return createSupabaseAdminClient();
}

// Un hito pertenece a un cliente o, antes de que exista el cliente, a una propuesta de Dinterweb.
// Al activarse la propuesta se le asigna client_id (attachProposalMilestonesToClient).
export type MilestoneOwner = { clientId: string } | { proposalId: string };

// Hitos abiertos a edición del dueño: los del cliente, o los de la propuesta que aún no tienen
// cliente (los mismos que cuenta el trigger del máximo de activos).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scopeToOwner(query: any, owner: MilestoneOwner) {
  return "clientId" in owner
    ? query.eq("client_id", owner.clientId)
    : query.eq("sales_proposal_id", owner.proposalId).is("client_id", null);
}

export type MilestoneInput = {
  title: string;
  description: string | null;
  targetDate: string | null;
  kind: MilestoneKind | null;
};

function cleanOptionalText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

// Valida título, descripción, fecha objetivo y tipo. Devuelve un mensaje de error o los valores limpios.
export function parseMilestoneInput(body: Record<string, unknown>):
  | { ok: true; value: MilestoneInput }
  | { ok: false; message: string } {
  const title = typeof body.title === "string" ? body.title.trim() : "";

  if (!title) {
    return { ok: false, message: "Escribe un titulo para el hito." };
  }

  if (title.length > MILESTONE_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      message: `El titulo no puede superar ${MILESTONE_TITLE_MAX_LENGTH} caracteres.`,
    };
  }

  const rawDate = typeof body.targetDate === "string" ? body.targetDate.trim() : "";

  if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return { ok: false, message: "La fecha objetivo no es valida." };
  }

  const rawKind = typeof body.kind === "string" ? body.kind.trim() : "";

  if (rawKind && !isMilestoneKind(rawKind)) {
    return { ok: false, message: "El tipo de hito no es valido." };
  }

  return {
    ok: true,
    value: {
      title,
      description: cleanOptionalText(body.description, 2000),
      targetDate: rawDate || null,
      kind: rawKind ? (rawKind as MilestoneKind) : null,
    },
  };
}

export async function listMilestones(admin: UntypedAdmin, owner: MilestoneOwner) {
  const { data, error } = await scopeToOwner(
    admin.from("client_milestones").select(MILESTONE_COLUMNS),
    owner,
  ).is("deleted_at", null);

  if (error) throw error;

  return (data ?? []) as MilestoneRecord[];
}

// Todos los hitos que nacieron en la propuesta, también los ya asignados al cliente activado.
export async function listProposalMilestones(admin: UntypedAdmin, proposalId: string) {
  const { data, error } = await admin
    .from("client_milestones")
    .select(MILESTONE_COLUMNS)
    .eq("sales_proposal_id", proposalId)
    .is("deleted_at", null);

  if (error) throw error;

  return (data ?? []) as MilestoneRecord[];
}

async function countActiveMilestones(admin: UntypedAdmin, owner: MilestoneOwner) {
  const { count, error } = await scopeToOwner(
    admin.from("client_milestones").select("id", { count: "exact", head: true }),
    owner,
  )
    .eq("status", "active")
    .is("deleted_at", null);

  if (error) throw error;

  return count ?? 0;
}

// Crea un hito: queda activo si hay cupo y, si no, en espera.
export async function createMilestone(
  admin: UntypedAdmin,
  owner: MilestoneOwner,
  input: MilestoneInput,
  author: { userId: string | null; byClient: boolean },
) {
  const activeCount = await countActiveMilestones(admin, owner);
  const status = activeCount < MAX_ACTIVE_MILESTONES ? "active" : "pending";

  const { error } = await admin.from("client_milestones").insert({
    client_id: "clientId" in owner ? owner.clientId : null,
    sales_proposal_id: "proposalId" in owner ? owner.proposalId : null,
    title: input.title,
    description: input.description,
    target_date: input.targetDate,
    kind: input.kind,
    status,
    created_by_user_id: author.userId,
    updated_by_user_id: author.userId,
    created_by_client: author.byClient,
  });

  if (error) throw error;
}

// Al liberarse un cupo, el hito en espera con mayor prioridad (fecha más cercana) pasa a activo.
export async function promotePendingMilestones(admin: UntypedAdmin, owner: MilestoneOwner) {
  const milestones = await listMilestones(admin, owner);
  const activeCount = milestones.filter((milestone) => milestone.status === "active").length;
  const freeSlots = MAX_ACTIVE_MILESTONES - activeCount;

  if (freeSlots <= 0) return;

  const toPromote = milestones
    .filter((milestone) => milestone.status === "pending")
    .sort(compareMilestonesByPriority)
    .slice(0, freeSlots);

  for (const milestone of toPromote) {
    const { error } = await admin
      .from("client_milestones")
      .update({ status: "active" })
      .eq("id", milestone.id)
      .eq("status", "pending");

    if (error) throw error;
  }
}

export async function findMilestone(admin: UntypedAdmin, owner: MilestoneOwner, milestoneId: string) {
  const { data, error } = await scopeToOwner(
    admin.from("client_milestones").select(MILESTONE_COLUMNS).eq("id", milestoneId),
    owner,
  )
    .is("deleted_at", null)
    .maybeSingle();

  if (error) throw error;

  return (data ?? null) as MilestoneRecord | null;
}

type ActionResult = { ok: true } | { ok: false; status: number; message: string };

const MILESTONE_ACTIONS = new Set([
  "update",
  "complete",
  "discard",
  "activate",
  "pause",
  "reopen",
  "make_current",
]);

function cleanNote(value: unknown) {
  return cleanOptionalText(value, 2000);
}

// Aplica una acción sobre un hito (editar, cumplir, descartar, activar, poner en espera, reabrir o
// marcar como actual). Compartida por la vista del cliente (CS) y la propuesta de Dinterweb.
export async function applyMilestoneAction(
  admin: UntypedAdmin,
  owner: MilestoneOwner,
  milestone: MilestoneRecord,
  body: Record<string, unknown>,
  userId: string,
): Promise<ActionResult> {
  const action = typeof body.action === "string" ? body.action : "";

  if (!MILESTONE_ACTIONS.has(action)) {
    return { ok: false, status: 400, message: "Accion no valida." };
  }

  const isOpen = milestone.status === "active" || milestone.status === "pending";
  const now = new Date().toISOString();
  let patch: Record<string, unknown>;

  if (action === "update") {
    if (isOpen) {
      const parsed = parseMilestoneInput(body);
      if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };

      patch = {
        title: parsed.value.title,
        description: parsed.value.description,
        target_date: parsed.value.targetDate,
        kind: parsed.value.kind,
      };
    } else {
      // En el historial solo se corrige la descripción y la nota de cierre.
      patch = {
        description: cleanNote(body.description),
        ...(milestone.status === "completed"
          ? { completion_note: cleanNote(body.note) }
          : { discard_reason: cleanNote(body.note) }),
      };
    }
  } else if (action === "complete" || action === "discard") {
    if (!isOpen) return { ok: false, status: 400, message: "Este hito ya esta cerrado." };

    patch =
      action === "complete"
        ? {
            status: "completed",
            is_current: false,
            completed_at: now,
            completed_by_user_id: userId,
            completion_note: cleanNote(body.note),
          }
        : {
            status: "discarded",
            is_current: false,
            discarded_at: now,
            discarded_by_user_id: userId,
            discard_reason: cleanNote(body.note),
          };
  } else if (action === "activate") {
    if (milestone.status !== "pending") {
      return { ok: false, status: 400, message: "Solo se activan hitos en espera." };
    }
    patch = { status: "active" };
  } else if (action === "pause") {
    if (milestone.status !== "active") {
      return { ok: false, status: 400, message: "Solo se pausan hitos activos." };
    }
    patch = { status: "pending", is_current: false };
  } else if (action === "make_current") {
    if (milestone.status !== "active") {
      return { ok: false, status: 400, message: "Solo un hito activo puede ser el actual." };
    }

    // Un solo actual por dueño (índice único): primero se desmarca el anterior.
    const { error: clearError } = await scopeToOwner(
      admin.from("client_milestones").update({ is_current: false }),
      owner,
    )
      .eq("is_current", true)
      .neq("id", milestone.id);

    if (clearError) throw clearError;
    patch = { is_current: true };
  } else {
    if (isOpen) return { ok: false, status: 400, message: "Este hito ya esta abierto." };

    const activeCount = await countActiveMilestones(admin, owner);

    patch = {
      status: activeCount < MAX_ACTIVE_MILESTONES ? "active" : "pending",
      is_current: false,
      completed_at: null,
      completed_by_user_id: null,
      discarded_at: null,
      discarded_by_user_id: null,
    };
  }

  const { error: updateError } = await admin
    .from("client_milestones")
    .update({ ...patch, updated_by_user_id: userId })
    .eq("id", milestone.id);

  if (updateError) {
    if (isMaxActiveMilestonesError(updateError)) {
      return {
        ok: false,
        status: 400,
        message: "Ya hay 3 hitos activos. Cumple, descarta o pausa uno para activar otro.",
      };
    }
    throw updateError;
  }

  if (action === "complete" || action === "discard" || action === "pause") {
    await promotePendingMilestones(admin, owner);
  }

  return { ok: true };
}

// Borrado lógico, solo para errores de captura. Para lo que dejó de ser relevante existe descartar.
export async function deleteMilestone(
  admin: UntypedAdmin,
  owner: MilestoneOwner,
  milestone: MilestoneRecord,
  userId: string,
) {
  const { error } = await admin
    .from("client_milestones")
    .update({ deleted_at: new Date().toISOString(), updated_by_user_id: userId })
    .eq("id", milestone.id);

  if (error) throw error;

  if (milestone.status === "active") {
    await promotePendingMilestones(admin, owner);
  }
}

// Al activarse la propuesta, sus hitos pasan al cliente. Si el cliente ya tenía hitos activos
// (p. ej. una propuesta para un cliente existente), los que no caben en el máximo quedan en espera
// y, si el cliente ya tiene un actual, se conserva el suyo. Una propuesta sin hitos no hace nada.
export async function attachProposalMilestonesToClient(
  admin: UntypedAdmin,
  proposalId: string,
  clientId: string,
) {
  const proposalMilestones = await listMilestones(admin, { proposalId });

  if (!proposalMilestones.length) return;

  const clientMilestones = await listMilestones(admin, { clientId });
  const clientActive = clientMilestones.filter((milestone) => milestone.status === "active");
  let freeSlots = MAX_ACTIVE_MILESTONES - clientActive.length;
  const clientHasCurrent = clientActive.some((milestone) => milestone.is_current);

  // Activos primero (el actual al frente) para que, si sobran, queden en espera los de menor prioridad.
  const ordered = [...proposalMilestones].sort((a, b) => {
    if ((a.status === "active") !== (b.status === "active")) return a.status === "active" ? -1 : 1;
    if (a.is_current !== b.is_current) return a.is_current ? -1 : 1;
    return compareMilestonesByPriority(a, b);
  });

  for (const milestone of ordered) {
    const patch: Record<string, unknown> = { client_id: clientId };

    if (milestone.status === "active") {
      if (freeSlots > 0) {
        freeSlots -= 1;
      } else {
        patch.status = "pending";
        patch.is_current = false;
      }
    }

    if (clientHasCurrent && milestone.is_current) {
      patch.is_current = false;
    }

    const { error } = await admin.from("client_milestones").update(patch).eq("id", milestone.id);

    if (error) throw error;
  }
}

// Mismo criterio que el cambio de estado de El Norte: admin de plataforma, asignado al cliente
// (dueño, vendedor o CSM) o miembro con acceso de edición.
export async function canEditClientMilestones(
  admin: UntypedAdmin,
  input: { userId: string; platformRole: string | null | undefined; clientId: string },
) {
  if (input.platformRole === "admin" || input.platformRole === "superadmin") return true;

  const [{ data: clientRow, error: clientError }, { data: membershipRow, error: membershipError }] =
    await Promise.all([
      admin
        .from("clients")
        .select("owner_user_id, seller_user_id, csm_user_id")
        .eq("id", input.clientId)
        .maybeSingle(),
      admin
        .from("client_members")
        .select("access_role")
        .eq("client_id", input.clientId)
        .eq("user_id", input.userId)
        .maybeSingle(),
    ]);

  if (clientError) throw clientError;
  if (membershipError) throw membershipError;
  if (!clientRow) return false;

  return (
    clientRow.owner_user_id === input.userId ||
    clientRow.seller_user_id === input.userId ||
    clientRow.csm_user_id === input.userId ||
    membershipRow?.access_role === "editor" ||
    membershipRow?.access_role === "owner"
  );
}

// Solo las propuestas de Dinterweb llevan hitos: no las de HubSpot ni las creadas desde un
// enlace de lista de precios (que también usan la variante "dinterweb").
export function proposalSupportsMilestones(
  proposal: { workspaceVariant?: string | null },
  proposalRow: unknown,
) {
  const linkId = (proposalRow as { price_list_link_id?: string | null }).price_list_link_id;
  return proposal.workspaceVariant === "dinterweb" && !linkId;
}

// Resuelve el cliente de la vista pública a partir del slug, como las demás rutas públicas.
export async function resolvePublicClientId(admin: UntypedAdmin, slug: string) {
  const { data: snapshot, error } = await admin.rpc("get_public_onboarding_snapshot", {
    p_slug: slug,
  });

  if (error) throw error;

  return ((snapshot as { client?: { id?: string } } | null)?.client?.id ?? null) as string | null;
}

// El trigger de la base rechaza un cuarto hito activo; se traduce a un mensaje claro.
export function isMaxActiveMilestonesError(error: unknown) {
  const message =
    error && typeof error === "object" && "message" in error ? String(error.message) : "";
  return message.includes("mas de 3 hitos activos");
}
