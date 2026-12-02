import { NextResponse } from "next/server";

import {
  createMilestone,
  getMilestonesAdmin,
  listMilestones,
  listProposalMilestones,
  parseMilestoneInput,
} from "@/lib/milestones-server";
import {
  getProposalMilestonesAccess,
  proposalMilestonesLockedResponse,
} from "@/lib/proposal-milestones-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { slug } = await context.params;
    const access = await getProposalMilestonesAccess(slug);
    if ("error" in access) return access.error;

    const admin = getMilestonesAdmin();
    return NextResponse.json({
      milestones: await listProposalMilestones(admin, access.proposalId),
      canEdit: access.canEdit,
    });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos cargar los hitos.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { slug } = await context.params;
    const access = await getProposalMilestonesAccess(slug);
    if ("error" in access) return access.error;
    if (!access.canEdit) return proposalMilestonesLockedResponse();

    const parsed = parseMilestoneInput((await request.json()) as Record<string, unknown>);

    if (!parsed.ok) {
      return NextResponse.json({ message: parsed.message }, { status: 400 });
    }

    const admin = getMilestonesAdmin();
    const owner = { proposalId: access.proposalId };
    await createMilestone(admin, owner, parsed.value, { userId: access.userId, byClient: false });
    return NextResponse.json({ milestones: await listMilestones(admin, owner) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos crear el hito.") },
      { status: 500 },
    );
  }
}
