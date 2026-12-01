"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Loader2,
  Plus,
  X,
  XCircle,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_ACTIVE_MILESTONES,
  MILESTONE_TITLE_MAX_LENGTH,
  formatMilestoneDate,
  groupMilestones,
  isMilestoneOverdue,
  type MilestoneRecord,
} from "@/lib/milestones";
import { cn } from "@/lib/utils";

type MilestonesStripProps = {
  // Vista CS: `/api/clients/{id}/milestones`; vista cliente: `/api/public-onboarding/client/{slug}/milestones`.
  endpoint: string;
  mode: "cs" | "client";
  northStar: {
    text: string | null;
    statusLabel: string;
    onOpen: () => void;
  };
};

type FormState = {
  milestone: MilestoneRecord | null;
  title: string;
  description: string;
  targetDate: string;
  note: string;
};

type CloseState = { milestone: MilestoneRecord; action: "complete" | "discard"; note: string };

async function readJson(response: Response) {
  const payload = (await response.json().catch(() => ({}))) as {
    milestones?: MilestoneRecord[];
    canEdit?: boolean;
    message?: string;
  };

  if (!response.ok) {
    throw new Error(payload.message || "No fue posible completar la accion.");
  }

  return payload;
}

export function MilestonesStrip({ endpoint, mode, northStar }: MilestonesStripProps) {
  const [milestones, setMilestones] = useState<MilestoneRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [hideHistory, setHideHistory] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [detail, setDetail] = useState<MilestoneRecord | null>(null);
  const [closing, setClosing] = useState<CloseState | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const hasPositionedRef = useRef(false);

  const canAdd = mode === "client" || canManage;
  const { history, active, pending, current } = groupMilestones(milestones);
  const completedCount = history.filter((milestone) => milestone.status === "completed").length;

  useEffect(() => {
    let cancelled = false;

    fetch(endpoint, { cache: "no-store" })
      .then(readJson)
      .then((payload) => {
        if (cancelled) return;
        setMilestones(payload.milestones ?? []);
        setCanManage(mode === "cs" && Boolean(payload.canEdit));
        setError(null);
      })
      .catch((caughtError: unknown) => {
        if (cancelled) return;
        setError(caughtError instanceof Error ? caughtError.message : "No pudimos cargar los hitos.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [endpoint, mode]);

  // La vista arranca en el hito actual; los cumplidos quedan a la izquierda, fuera de la vista.
  useLayoutEffect(() => {
    if (isLoading || hasPositionedRef.current) return;
    const scroller = scrollerRef.current;
    const currentCard = currentRef.current;
    if (!scroller || !currentCard) return;

    scroller.scrollLeft = Math.max(0, currentCard.offsetLeft - scroller.offsetLeft - 56);
    hasPositionedRef.current = true;
  }, [isLoading, milestones]);

  function toggleHistory() {
    setHideHistory((value) => !value);
  }

  function scrollBy(direction: -1 | 1) {
    scrollerRef.current?.scrollBy({ left: direction * 260, behavior: "smooth" });
  }

  async function run(request: Promise<Response>, message: string) {
    setIsSaving(true);
    setError(null);
    try {
      const payload = await readJson(await request);
      setMilestones(payload.milestones ?? []);
      setAnnouncement(message);
      return true;
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "No fue posible completar la accion.");
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  function patch(milestone: MilestoneRecord, body: Record<string, unknown>, message: string) {
    return run(
      fetch(`${endpoint}/${milestone.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      message,
    );
  }

  async function submitForm() {
    if (!form) return;
    const body = {
      title: form.title,
      description: form.description,
      targetDate: form.targetDate,
    };
    const ok = form.milestone
      ? await patch(
          form.milestone,
          form.milestone.status === "completed" || form.milestone.status === "discarded"
            ? {
                action: "update",
                description: form.description,
                note: form.note,
              }
            : { action: "update", ...body },
          "Hito actualizado.",
        )
      : await run(
          fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
          "Hito agregado.",
        );

    if (ok) setForm(null);
  }

  async function submitClose() {
    if (!closing) return;
    const ok = await patch(
      closing.milestone,
      { action: closing.action, note: closing.note },
      closing.action === "complete" ? "Hito cumplido." : "Hito descartado.",
    );
    if (ok) {
      setClosing(null);
      setDetail(null);
    }
  }

  async function simpleAction(
    milestone: MilestoneRecord,
    action: "activate" | "pause" | "reopen",
    message: string,
  ) {
    if (action === "reopen" && !window.confirm("¿Reabrir este hito?")) return;
    if (await patch(milestone, { action }, message)) setDetail(null);
  }

  async function removeMilestone(milestone: MilestoneRecord) {
    if (!window.confirm("¿Eliminar este hito? Usalo solo para errores de captura; si dejo de ser relevante, descartalo.")) {
      return;
    }
    if (await run(fetch(`${endpoint}/${milestone.id}`, { method: "DELETE" }), "Hito eliminado.")) {
      setDetail(null);
    }
  }

  function openNewForm() {
    setForm({ milestone: null, title: "", description: "", targetDate: "", note: "" });
  }

  const visibleHistory = hideHistory ? [] : history;
  const hasOpenMilestones = active.length + pending.length > 0;

  return (
    <section className="rounded-[10px] border border-[#dfe3eb] bg-white px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#00a88f]">Hitos</p>
          <span className="rounded-[3px] border border-[#dfe3eb] bg-[#f5f8fa] px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-[#516f90]">
            {`${active.length}/${MAX_ACTIVE_MILESTONES} activos`}
          </span>
          {pending.length ? (
            <span className="text-[11px] font-semibold text-[#7c98b6]">{`${pending.length} en espera`}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {history.length ? (
            <button
              type="button"
              onClick={toggleHistory}
              className="rounded-[4px] border border-[#dfe3eb] px-2.5 py-1 text-[11px] font-bold text-[#516f90] transition hover:bg-[#f5f8fa]"
            >
              {hideHistory ? `Mostrar historial (${history.length})` : "Ocultar historial"}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Ver hitos anteriores"
            onClick={() => scrollBy(-1)}
            className="rounded-full border border-[#dfe3eb] p-1 text-[#516f90] hover:bg-[#f5f8fa]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Ver hitos siguientes"
            onClick={() => scrollBy(1)}
            className="rounded-full border border-[#dfe3eb] p-1 text-[#516f90] hover:bg-[#f5f8fa]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {error ? (
        <p className="mt-3 rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      <div
        ref={scrollerRef}
        className="mt-3 flex snap-x items-stretch overflow-x-auto pb-2 [scrollbar-width:thin]"
      >
        {/* El Norte convive con los hitos como ancla de la línea mientras dura la transición. */}
        <button
          type="button"
          onClick={northStar.onOpen}
          className="flex w-[150px] shrink-0 snap-start flex-col justify-between gap-2 rounded-[8px] border border-[#cbd6e2] bg-[#f8fbff] p-3 text-left transition hover:border-[#00a88f]"
        >
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#00a88f]">
            <Compass className="h-4 w-4" />
            El Norte
          </span>
          <span className="line-clamp-3 text-[11px] leading-4 text-[#516f90]">
            {northStar.text?.trim() || "Sin definir"}
          </span>
          <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-[#7c98b6]">
            {northStar.statusLabel}
          </span>
        </button>

        {hideHistory && history.length ? (
          <>
            <Connector solid />
            <button
              type="button"
              onClick={toggleHistory}
              className="flex w-[92px] shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-[8px] border border-[#dfe3eb] bg-[#f5f8fa] p-2 text-center text-[11px] font-bold text-[#516f90] hover:bg-[#eaf0f6]"
            >
              <CheckCircle2 className="h-5 w-5 text-[#00a88f]" />
              {`${completedCount} cumplidos`}
            </button>
          </>
        ) : null}

        {visibleHistory.map((milestone) => (
          <Fragment key={milestone.id}>
            <Connector solid />
            <MilestoneCard milestone={milestone} variant="history" onOpen={() => setDetail(milestone)} />
          </Fragment>
        ))}

        {isLoading ? (
          <>
            <Connector />
            <div className="flex w-[220px] shrink-0 items-center justify-center rounded-[8px] border border-dashed border-[#cbd6e2] text-[#7c98b6]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          </>
        ) : null}

        {!isLoading && !hasOpenMilestones ? (
          <>
            <Connector />
            <div className="flex w-[300px] shrink-0 snap-start flex-col justify-center gap-1 rounded-[8px] border border-dashed border-[#00a88f] bg-[#f3fdfb] p-3">
              <p className="text-[12px] font-bold text-[#33475b]">
                {history.length ? "Define los siguientes hitos" : "Aun no hay hitos"}
              </p>
              <p className="text-[11px] leading-4 text-[#516f90]">
                Un hito es un cambio que el equipo podra ver en su operacion. Ej.: la reunion semanal
                termina con decisiones registradas.
              </p>
            </div>
          </>
        ) : null}

        {active.map((milestone) => {
          const isCurrent = milestone.id === current?.id;
          return (
            <Fragment key={milestone.id}>
              <Connector />
              <div ref={isCurrent ? currentRef : undefined} className="flex shrink-0 snap-start">
                <MilestoneCard
                  milestone={milestone}
                  variant={isCurrent ? "current" : "active"}
                  onOpen={() => setDetail(milestone)}
                  onComplete={
                    isCurrent && canManage
                      ? () => setClosing({ milestone, action: "complete", note: "" })
                      : undefined
                  }
                />
              </div>
            </Fragment>
          );
        })}

        {pending.map((milestone) => (
          <Fragment key={milestone.id}>
            <Connector />
            <MilestoneCard milestone={milestone} variant="pending" onOpen={() => setDetail(milestone)} />
          </Fragment>
        ))}

        {canAdd && !isLoading ? (
          <>
            <Connector />
            <button
              type="button"
              onClick={openNewForm}
              className="flex w-[130px] shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#cbd6e2] p-3 text-center text-[11px] font-bold text-[#516f90] transition hover:border-[#00a88f] hover:text-[#00a88f]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-current">
                <Plus className="h-5 w-5" />
              </span>
              Agregar hito
              {active.length >= MAX_ACTIVE_MILESTONES ? (
                <span className="text-[10px] font-semibold text-[#7c98b6]">Quedara en espera</span>
              ) : null}
            </button>
          </>
        ) : null}
      </div>

      {form ? (
        <ModalFrame
          title={form.milestone ? "Editar hito" : "Agregar hito"}
          onClose={() => setForm(null)}
        >
          {form.milestone && (form.milestone.status === "completed" || form.milestone.status === "discarded") ? (
            <>
              <p className="text-[13px] font-bold text-[#33475b]">{form.milestone.title}</p>
              <label className="block text-[11px] font-bold text-[#516f90]">
                {form.milestone.status === "completed" ? "Como se cumplio" : "Motivo del descarte"}
                <Textarea
                  className="mt-1"
                  rows={3}
                  value={form.note}
                  onChange={(event) => setForm({ ...form, note: event.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              <label className="block text-[11px] font-bold text-[#516f90]">
                Titulo
                <Input
                  className="mt-1"
                  maxLength={MILESTONE_TITLE_MAX_LENGTH}
                  placeholder="Ej.: El gerente ve el pipeline cada lunes sin armar el reporte"
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  autoFocus
                />
              </label>
              <p className="text-[11px] leading-4 text-[#7c98b6]">
                Describe un cambio en la operacion del equipo, no un entregable. Si Dinterweb puede
                cumplirlo sin que la operacion cambie, es un caso de uso.
              </p>
              <label className="block text-[11px] font-bold text-[#516f90]">
                Fecha objetivo (opcional)
                <Input
                  className="mt-1"
                  type="date"
                  value={form.targetDate}
                  onChange={(event) => setForm({ ...form, targetDate: event.target.value })}
                />
              </label>
            </>
          )}
          <label className="block text-[11px] font-bold text-[#516f90]">
            Descripcion (opcional)
            <Textarea
              className="mt-1"
              rows={3}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setForm(null)} disabled={isSaving}>
              Cancelar
            </Button>
            <Button
              onClick={() => void submitForm()}
              disabled={isSaving || (!form.milestone && !form.title.trim())}
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Guardar"}
            </Button>
          </div>
        </ModalFrame>
      ) : null}

      {detail && !form && !closing ? (
        <ModalFrame title="Hito" onClose={() => setDetail(null)}>
          <MilestoneDetail milestone={detail} isCurrent={detail.id === current?.id} />
          {canManage ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-[#dfe3eb] pt-3">
              {detail.status === "active" || detail.status === "pending" ? (
                <>
                  <Button variant="ghost" onClick={() => void removeMilestone(detail)} disabled={isSaving}>
                    Eliminar
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setForm({
                        milestone: detail,
                        title: detail.title,
                        description: detail.description ?? "",
                        targetDate: detail.target_date ?? "",
                        note: "",
                      })
                    }
                    disabled={isSaving}
                  >
                    Editar
                  </Button>
                  {detail.status === "active" ? (
                    <Button
                      variant="secondary"
                      onClick={() => void simpleAction(detail, "pause", "Hito en espera.")}
                      disabled={isSaving}
                    >
                      Poner en espera
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => void simpleAction(detail, "activate", "Hito activado.")}
                      disabled={isSaving || active.length >= MAX_ACTIVE_MILESTONES}
                      title={
                        active.length >= MAX_ACTIVE_MILESTONES
                          ? "Cumple, descarta o pon en espera un hito activo para activar otro."
                          : undefined
                      }
                    >
                      Activar
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => setClosing({ milestone: detail, action: "discard", note: "" })}
                    disabled={isSaving}
                  >
                    Descartar
                  </Button>
                  <Button
                    onClick={() => setClosing({ milestone: detail, action: "complete", note: "" })}
                    disabled={isSaving}
                  >
                    Cumplir
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setForm({
                        milestone: detail,
                        title: detail.title,
                        description: detail.description ?? "",
                        targetDate: "",
                        note:
                          (detail.status === "completed" ? detail.completion_note : detail.discard_reason) ?? "",
                      })
                    }
                    disabled={isSaving}
                  >
                    Editar nota
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void simpleAction(detail, "reopen", "Hito reabierto.")}
                    disabled={isSaving}
                  >
                    Reabrir
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </ModalFrame>
      ) : null}

      {closing ? (
        <ModalFrame
          title={closing.action === "complete" ? "Marcar hito como cumplido" : "Descartar hito"}
          onClose={() => setClosing(null)}
        >
          <p className="text-[13px] font-bold text-[#33475b]">{closing.milestone.title}</p>
          <label className="block text-[11px] font-bold text-[#516f90]">
            {closing.action === "complete"
              ? "Como se cumplio (opcional)"
              : "Por que deja de ser relevante (opcional)"}
            <Textarea
              className="mt-1"
              rows={3}
              value={closing.note}
              onChange={(event) => setClosing({ ...closing, note: event.target.value })}
              autoFocus
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setClosing(null)} disabled={isSaving}>
              Cancelar
            </Button>
            <Button
              variant={closing.action === "complete" ? "primary" : "danger"}
              onClick={() => void submitClose()}
              disabled={isSaving}
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : closing.action === "complete" ? (
                "Confirmar cumplido"
              ) : (
                "Descartar"
              )}
            </Button>
          </div>
        </ModalFrame>
      ) : null}
    </section>
  );
}

function Connector({ solid = false }: { solid?: boolean }) {
  return (
    <div aria-hidden className="flex w-5 shrink-0 items-center">
      <div
        className={cn(
          "w-full border-t-2",
          solid ? "border-[#00a88f]" : "border-dashed border-[#cbd6e2]",
        )}
      />
    </div>
  );
}

type CardVariant = "history" | "current" | "active" | "pending";

function MilestoneCard({
  milestone,
  variant,
  onOpen,
  onComplete,
}: {
  milestone: MilestoneRecord;
  variant: CardVariant;
  onOpen: () => void;
  onComplete?: () => void;
}) {
  const overdue = isMilestoneOverdue(milestone);
  const isDiscarded = milestone.status === "discarded";
  const date =
    variant === "history"
      ? formatMilestoneDate(milestone.completed_at ?? milestone.discarded_at)
      : formatMilestoneDate(milestone.target_date);

  return (
    <div
      className={cn(
        "relative flex shrink-0 snap-start flex-col gap-2 rounded-[8px] p-3 transition",
        variant === "history" && "w-[190px] border border-[#dfe3eb] bg-[#f5f8fa]",
        variant === "history" && isDiscarded && "opacity-60",
        variant === "current" && "w-[280px] border-2 border-[#00a88f] bg-white shadow-sm",
        variant === "active" && "w-[220px] border border-[#cbd6e2] bg-white",
        variant === "pending" && "w-[200px] border border-dashed border-[#cbd6e2] bg-[#fbfcfd]",
      )}
    >
      <button type="button" onClick={onOpen} className="flex flex-1 flex-col gap-1.5 text-left">
        <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.12em]">
          {variant === "history" && !isDiscarded ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-[#00a88f]" />
              <span className="text-[#00a88f]">Cumplido</span>
            </>
          ) : null}
          {isDiscarded ? (
            <>
              <XCircle className="h-4 w-4 text-[#7c98b6]" />
              <span className="text-[#7c98b6]">Descartado</span>
            </>
          ) : null}
          {variant === "current" ? (
            <span className="rounded-[3px] bg-[#00a88f] px-1.5 py-0.5 text-white">Actual</span>
          ) : null}
          {variant === "active" ? <span className="text-[#516f90]">Activo</span> : null}
          {variant === "pending" ? <span className="text-[#7c98b6]">En espera</span> : null}
        </span>
        <span
          className={cn(
            "font-bold text-[#33475b]",
            variant === "current" ? "line-clamp-3 text-[14px] leading-5" : "line-clamp-2 text-[12px] leading-4",
            isDiscarded && "line-through",
          )}
        >
          {milestone.title}
        </span>
        {milestone.description && variant !== "history" ? (
          <span className="line-clamp-2 text-[11px] leading-4 text-[#516f90]">{milestone.description}</span>
        ) : null}
        {date ? (
          <span
            className={cn(
              "mt-auto flex items-center gap-1 text-[10px] font-semibold",
              overdue ? "text-[#b45309]" : "text-[#7c98b6]",
            )}
          >
            {overdue ? <AlertTriangle className="h-3 w-3" /> : null}
            {variant === "history" ? date : overdue ? `Vencido · ${date}` : `Objetivo · ${date}`}
          </span>
        ) : null}
      </button>
      {onComplete ? (
        <Button className="h-8 rounded-[4px] text-[11px]" onClick={onComplete}>
          <CheckCircle2 className="h-4 w-4" />
          Cumplir
        </Button>
      ) : null}
    </div>
  );
}

function MilestoneDetail({ milestone, isCurrent }: { milestone: MilestoneRecord; isCurrent: boolean }) {
  const statusLabel =
    milestone.status === "completed"
      ? "Cumplido"
      : milestone.status === "discarded"
        ? "Descartado"
        : milestone.status === "pending"
          ? "En espera"
          : isCurrent
            ? "Actual"
            : "Activo";
  const note = milestone.status === "completed" ? milestone.completion_note : milestone.discard_reason;

  return (
    <div className="space-y-3">
      <span className="inline-block rounded-[3px] border border-[#dfe3eb] bg-[#f5f8fa] px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-[#516f90]">
        {statusLabel}
      </span>
      <p className="text-[15px] font-bold leading-6 text-[#33475b]">{milestone.title}</p>
      {milestone.description ? (
        <p className="whitespace-pre-wrap text-[13px] leading-6 text-[#516f90]">{milestone.description}</p>
      ) : null}
      <dl className="grid grid-cols-2 gap-2 text-[11px]">
        {milestone.target_date ? (
          <div>
            <dt className="font-bold text-[#7c98b6]">Fecha objetivo</dt>
            <dd className="text-[#33475b]">{formatMilestoneDate(milestone.target_date)}</dd>
          </div>
        ) : null}
        {milestone.completed_at || milestone.discarded_at ? (
          <div>
            <dt className="font-bold text-[#7c98b6]">
              {milestone.status === "completed" ? "Cumplido el" : "Descartado el"}
            </dt>
            <dd className="text-[#33475b]">
              {formatMilestoneDate(milestone.completed_at ?? milestone.discarded_at)}
            </dd>
          </div>
        ) : null}
        {milestone.created_by_client ? (
          <div>
            <dt className="font-bold text-[#7c98b6]">Origen</dt>
            <dd className="text-[#33475b]">Propuesto por el cliente</dd>
          </div>
        ) : null}
      </dl>
      {note ? (
        <div className="rounded-[4px] border border-[#dfe3eb] bg-[#f8fbff] px-3 py-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#7c98b6]">
            {milestone.status === "completed" ? "Como se cumplio" : "Motivo"}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-[#33475b]">{note}</p>
        </div>
      ) : null}
    </div>
  );
}

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/40 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-[10px] bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-[#33475b]">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="text-[#7c98b6] hover:text-[#33475b]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3">{children}</div>
      </div>
    </div>
  );
}
