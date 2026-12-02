import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth";
import {
  applyMilestoneAction,
  canEditClientMilestones,
  deleteMilestone,
  findMilestone,
  getMilestonesAdmin,
  listMilestones,
} from "@/lib/milestones-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ clientId: string; milestoneId: string }> };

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

  const owner = { clientId };
  const milestone = await findMilestone(admin, owner, milestoneId);

  if (!milestone) {
    return {
      error: NextResponse.json({ message: "No encontramos el hito." }, { status: 404 }),
    } as const;
  }

  return { admin, user, owner, milestone } as const;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const auth = await authorize(context);
    if ("error" in auth) return auth.error;

    const { admin, user, owner, milestone } = auth;
    const body = (await request.json()) as Record<string, unknown>;
    const result = await applyMilestoneAction(admin, owner, milestone, body, user.id);

    if (!result.ok) {
      return NextResponse.json({ message: result.message }, { status: result.status });
    }

    return NextResponse.json({ milestones: await listMilestones(admin, owner) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos actualizar el hito.") },
      { status: 500 },
    );
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const auth = await authorize(context);
    if ("error" in auth) return auth.error;

    const { admin, user, owner, milestone } = auth;
    await deleteMilestone(admin, owner, milestone, user.id);
    return NextResponse.json({ milestones: await listMilestones(admin, owner) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos eliminar el hito.") },
      { status: 500 },
    );
  }
}
