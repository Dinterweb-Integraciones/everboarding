import { NextResponse } from "next/server";

import { proposalSupportsMilestones } from "@/lib/milestones-server";
import { getSalesProposalMutationAccess } from "@/lib/sales-proposal-access";

// Acceso a los hitos de una propuesta de Dinterweb: mismo control que editar la propuesta
// (vendedor dueño o admin). Se editan mientras la propuesta no esté activada; después los hitos
// ya son del cliente y se gestionan desde su tablero.
export async function getProposalMilestonesAccess(slug: string) {
  const access = await getSalesProposalMutationAccess(slug);

  if (!access.ok) {
    return { error: NextResponse.json({ message: access.message }, { status: access.status }) } as const;
  }

  const proposalId = access.proposal.id;

  if (!proposalId || !proposalSupportsMilestones(access.proposal, access.proposalRow)) {
    return {
      error: NextResponse.json(
        { message: "Solo las propuestas de Dinterweb admiten hitos." },
        { status: 400 },
      ),
    } as const;
  }

  const isActivated =
    access.proposal.status === "board_activated" || Boolean(access.proposal.activatedClientId);

  return {
    proposalId,
    canEdit: !isActivated && Boolean(access.actorUserId),
    userId: access.actorUserId,
  } as const;
}

export function proposalMilestonesLockedResponse() {
  return NextResponse.json(
    { message: "La propuesta ya fue activada: gestiona los hitos desde el tablero del cliente." },
    { status: 409 },
  );
}
