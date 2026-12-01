import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  MAX_ACTIVE_MILESTONES,
  MILESTONE_COLUMNS,
  MILESTONE_TITLE_MAX_LENGTH,
  compareMilestonesByPriority,
  type MilestoneRecord,
} from "@/lib/milestones";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UntypedAdmin = any;

export function getMilestonesAdmin(): UntypedAdmin {
  return createSupabaseAdminClient();
}

export type MilestoneInput = {
  title: string;
  description: string | null;
  targetDate: string | null;
};

function cleanOptionalText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

// Valida título, descripción y fecha objetivo. Devuelve un mensaje de error o los valores limpios.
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

  return {
    ok: true,
    value: {
      title,
      description: cleanOptionalText(body.description, 2000),
      targetDate: rawDate || null,
    },
  };
}

export async function listClientMilestones(admin: UntypedAdmin, clientId: string) {
  const { data, error } = await admin
    .from("client_milestones")
    .select(MILESTONE_COLUMNS)
    .eq("client_id", clientId)
    .is("deleted_at", null);

  if (error) throw error;

  return (data ?? []) as MilestoneRecord[];
}

async function countActiveMilestones(admin: UntypedAdmin, clientId: string) {
  const { count, error } = await admin
    .from("client_milestones")
    .select("id", { count: "exact", head: true })
    .eq("client_id", clientId)
    .eq("status", "active")
    .is("deleted_at", null);

  if (error) throw error;

  return count ?? 0;
}

// Crea un hito: queda activo si hay cupo y, si no, en espera.
export async function createClientMilestone(
  admin: UntypedAdmin,
  clientId: string,
  input: MilestoneInput,
  author: { userId: string | null; byClient: boolean },
) {
  const activeCount = await countActiveMilestones(admin, clientId);
  const status = activeCount < MAX_ACTIVE_MILESTONES ? "active" : "pending";

  const { error } = await admin.from("client_milestones").insert({
    client_id: clientId,
    title: input.title,
    description: input.description,
    target_date: input.targetDate,
    status,
    created_by_user_id: author.userId,
    updated_by_user_id: author.userId,
    created_by_client: author.byClient,
  });

  if (error) throw error;
}

// Al liberarse un cupo, el hito en espera con mayor prioridad (fecha más cercana) pasa a activo.
export async function promotePendingMilestones(admin: UntypedAdmin, clientId: string) {
  const milestones = await listClientMilestones(admin, clientId);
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
