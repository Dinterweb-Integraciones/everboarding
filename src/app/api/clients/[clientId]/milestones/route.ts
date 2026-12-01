import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import {
  canEditClientMilestones,
  createClientMilestone,
  getMilestonesAdmin,
  listClientMilestones,
  parseMilestoneInput,
} from "@/lib/milestones-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ clientId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { supabase, user, platformProfile } = await requireUser();
    const { clientId } = await context.params;
    const { data: canView, error: viewError } = await supabase.rpc(
      "can_view_client" as never,
      { target_client_id: clientId } as never,
    );

    if (viewError) throw viewError;

    const admin = getMilestonesAdmin();
    const canEdit = await canEditClientMilestones(admin, {
      userId: user.id,
      platformRole: platformProfile?.platform_role,
      clientId,
    });

    if (!canView && !canEdit) {
      return NextResponse.json({ message: "No tienes acceso a este cliente." }, { status: 403 });
    }

    const milestones = await listClientMilestones(admin, clientId);
    return NextResponse.json({ milestones, canEdit });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos cargar los hitos.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { user, platformProfile } = await requireUser();
    const { clientId } = await context.params;
    const admin = getMilestonesAdmin();

    const canEdit = await canEditClientMilestones(admin, {
      userId: user.id,
      platformRole: platformProfile?.platform_role,
      clientId,
    });

    if (!canEdit) {
      return NextResponse.json(
        { message: "No tienes permiso para editar los hitos de este cliente." },
        { status: 403 },
      );
    }

    const parsed = parseMilestoneInput((await request.json()) as Record<string, unknown>);

    if (!parsed.ok) {
      return NextResponse.json({ message: parsed.message }, { status: 400 });
    }

    await createClientMilestone(admin, clientId, parsed.value, { userId: user.id, byClient: false });
    const milestones = await listClientMilestones(admin, clientId);
    return NextResponse.json({ milestones });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos crear el hito.") },
      { status: 500 },
    );
  }
}
