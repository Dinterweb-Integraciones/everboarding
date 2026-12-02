import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import { MAX_ACTIVE_MILESTONES, MILESTONE_COLUMNS, type MilestoneRecord } from "@/lib/milestones";
import {
  canEditClientMilestones,
  getMilestonesAdmin,
  isMaxActiveMilestonesError,
  listClientMilestones,
  parseMilestoneInput,
  promotePendingMilestones,
} from "@/lib/milestones-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ clientId: string; milestoneId: string }> };

type MilestoneAction =
  | "update"
  | "complete"
  | "discard"
  | "activate"
  | "pause"
  | "reopen"
  | "make_current";

const actions = new Set<MilestoneAction>([
  "update",
  "complete",
  "discard",
  "activate",
  "pause",
  "reopen",
  "make_current",
]);

function cleanNote(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 2000) : null;
}

async function authorize(context: RouteContext) {
  const { user, platformProfile } = await requireUser();
  const { clientId, milestoneId } = await context.params;
  const admin = getMilestonesAdmin();

  const canEdit = await canEditClientMilestones(admin, {
    userId: user.id,
    platformRole: platformProfile?.platform_role,
    clientId,
  });

  if (!canEdit) {
    return {
      error: NextResponse.json(
        { message: "No tienes permiso para editar los hitos de este cliente." },
        { status: 403 },
      ),
    } as const;
  }

  const { data: milestone, error } = await admin
    .from("client_milestones")
    .select(MILESTONE_COLUMNS)
    .eq("id", milestoneId)
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) throw error;

  if (!milestone) {
    return {
      error: NextResponse.json({ message: "No encontramos el hito." }, { status: 404 }),
    } as const;
  }

  return { admin, user, clientId, milestone: milestone as MilestoneRecord } as const;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const auth = await authorize(context);
    if ("error" in auth) return auth.error;

    const { admin, user, clientId, milestone } = auth;
    const body = (await request.json()) as Record<string, unknown>;
    const action = body.action as MilestoneAction;

    if (!actions.has(action)) {
      return NextResponse.json({ message: "Accion no valida." }, { status: 400 });
    }

    const isOpen = milestone.status === "active" || milestone.status === "pending";
    const now = new Date().toISOString();
    let patch: Record<string, unknown>;

    if (action === "update") {
      if (isOpen) {
        const parsed = parseMilestoneInput(body);
        if (!parsed.ok) return NextResponse.json({ message: parsed.message }, { status: 400 });

        patch = {
          title: parsed.value.title,
          description: parsed.value.description,
          target_date: parsed.value.targetDate,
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
      if (!isOpen) {
        return NextResponse.json({ message: "Este hito ya esta cerrado." }, { status: 400 });
      }

      patch =
        action === "complete"
          ? {
              status: "completed",
              is_current: false,
              completed_at: now,
              completed_by_user_id: user.id,
              completion_note: cleanNote(body.note),
            }
          : {
              status: "discarded",
              is_current: false,
              discarded_at: now,
              discarded_by_user_id: user.id,
              discard_reason: cleanNote(body.note),
            };
    } else if (action === "activate") {
      if (milestone.status !== "pending") {
        return NextResponse.json({ message: "Solo se activan hitos en espera." }, { status: 400 });
      }
      patch = { status: "active" };
    } else if (action === "pause") {
      if (milestone.status !== "active") {
        return NextResponse.json({ message: "Solo se pausan hitos activos." }, { status: 400 });
      }
      patch = { status: "pending", is_current: false };
    } else if (action === "make_current") {
      if (milestone.status !== "active") {
        return NextResponse.json(
          { message: "Solo un hito activo puede ser el actual." },
          { status: 400 },
        );
      }

      // Un solo actual por cliente (índice único): primero se desmarca el anterior.
      const { error: clearError } = await admin
        .from("client_milestones")
        .update({ is_current: false })
        .eq("client_id", clientId)
        .eq("is_current", true)
        .neq("id", milestone.id);

      if (clearError) throw clearError;
      patch = { is_current: true };
    } else {
      if (isOpen) {
        return NextResponse.json({ message: "Este hito ya esta abierto." }, { status: 400 });
      }

      const milestones = await listClientMilestones(admin, clientId);
      const activeCount = milestones.filter((item) => item.status === "active").length;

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
      .update({ ...patch, updated_by_user_id: user.id })
      .eq("id", milestone.id);

    if (updateError) {
      if (isMaxActiveMilestonesError(updateError)) {
        return NextResponse.json(
          { message: "Ya hay 3 hitos activos. Cumple, descarta o pausa uno para activar otro." },
          { status: 400 },
        );
      }
      throw updateError;
    }

    if (action === "complete" || action === "discard" || action === "pause") {
      await promotePendingMilestones(admin, clientId);
    }

    const milestones = await listClientMilestones(admin, clientId);
    return NextResponse.json({ milestones });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos actualizar el hito.") },
      { status: 500 },
    );
  }
}

// Borrado lógico, solo para errores de captura. Para lo que dejó de ser relevante existe descartar.
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const auth = await authorize(context);
    if ("error" in auth) return auth.error;

    const { admin, user, clientId, milestone } = auth;
    const { error } = await admin
      .from("client_milestones")
      .update({ deleted_at: new Date().toISOString(), updated_by_user_id: user.id })
      .eq("id", milestone.id);

    if (error) throw error;

    if (milestone.status === "active") {
      await promotePendingMilestones(admin, clientId);
    }

    const milestones = await listClientMilestones(admin, clientId);
    return NextResponse.json({ milestones });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos eliminar el hito.") },
      { status: 500 },
    );
  }
}
