import { NextResponse } from "next/server";

import {
  applyMilestoneAction,
  deleteMilestone,
  findMilestone,
  getMilestonesAdmin,
  listMilestones,
} from "@/lib/milestones-server";
import {
  getProposalMilestonesAccess,
  proposalMilestonesLockedResponse,
} from "@/lib/proposal-milestones-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ slug: string; milestoneId: string }> };

async function authorize(context: RouteContext) {
  const { slug, milestoneId } = await context.params;
  const access = await getProposalMilestonesAccess(slug);
  if ("error" in access) return { error: access.error } as const;
  if (!access.canEdit || !access.userId) return { error: proposalMilestonesLockedResponse() } as const;

  const admin = getMilestonesAdmin();
  const owner = { proposalId: access.proposalId };
  const milestone = await findMilestone(admin, owner, milestoneId);

  if (!milestone) {
    return {
      error: NextResponse.json({ message: "No encontramos el hito." }, { status: 404 }),
    } as const;
  }

  return { admin, owner, milestone, userId: access.userId } as const;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const auth = await authorize(context);
    if ("error" in auth) return auth.error;

    const { admin, owner, milestone, userId } = auth;
    const body = (await request.json()) as Record<string, unknown>;
    const result = await applyMilestoneAction(admin, owner, milestone, body, userId);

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

    const { admin, owner, milestone, userId } = auth;
    await deleteMilestone(admin, owner, milestone, userId);
    return NextResponse.json({ milestones: await listMilestones(admin, owner) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos eliminar el hito.") },
      { status: 500 },
    );
  }
}
