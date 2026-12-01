import { NextResponse } from "next/server";

import {
  createClientMilestone,
  getMilestonesAdmin,
  listClientMilestones,
  parseMilestoneInput,
  resolvePublicClientId,
} from "@/lib/milestones-server";
import { enforceRateLimits, getRequestIp } from "@/lib/rate-limit-server";
import { formatUserError } from "@/lib/utils";

type RouteContext = { params: Promise<{ audience: string; slug: string }> };

// Vista del cliente (sin sesión, por enlace): puede ver sus hitos y proponer nuevos.
// Cumplir, descartar y reordenar quedan para Customer Success.

export async function GET(_request: Request, context: RouteContext) {
  const { audience, slug } = await context.params;

  if (audience !== "client") {
    return NextResponse.json({ milestones: [] });
  }

  try {
    const admin = getMilestonesAdmin();
    const clientId = await resolvePublicClientId(admin, slug);

    if (!clientId) {
      return NextResponse.json({ message: "No encontramos este onboarding." }, { status: 404 });
    }

    return NextResponse.json({ milestones: await listClientMilestones(admin, clientId) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos cargar los hitos.") },
      { status: 500 },
    );
  }
}

export async function POST(request: Request, context: RouteContext) {
  const { audience, slug } = await context.params;

  if (audience !== "client") {
    return NextResponse.json(
      { message: "Solo la vista del cliente permite agregar hitos." },
      { status: 403 },
    );
  }

  const limited = await enforceRateLimits([
    { bucket: `milestones:slug:${slug}`, rule: { limit: 20, windowSeconds: 3600 } },
    { bucket: `milestones:ip:${getRequestIp(request)}`, rule: { limit: 30, windowSeconds: 3600 } },
  ]);
  if (limited) return limited;

  try {
    const parsed = parseMilestoneInput((await request.json()) as Record<string, unknown>);

    if (!parsed.ok) {
      return NextResponse.json({ message: parsed.message }, { status: 400 });
    }

    const admin = getMilestonesAdmin();
    const clientId = await resolvePublicClientId(admin, slug);

    if (!clientId) {
      return NextResponse.json({ message: "No encontramos este onboarding." }, { status: 404 });
    }

    await createClientMilestone(admin, clientId, parsed.value, { userId: null, byClient: true });
    return NextResponse.json({ milestones: await listClientMilestones(admin, clientId) });
  } catch (caughtError) {
    return NextResponse.json(
      { message: formatUserError(caughtError, "No pudimos agregar el hito.") },
      { status: 500 },
    );
  }
}
