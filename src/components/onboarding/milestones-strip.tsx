"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_ACTIVE_MILESTONES,
  MILESTONE_KINDS,
  MILESTONE_KIND_LABELS,
  MILESTONE_TITLE_MAX_LENGTH,
  formatMilestoneDate,
  groupMilestones,
  isMilestoneOverdue,
  type MilestoneRecord,
} from "@/lib/milestones";
import { cn } from "@/lib/utils";

type MilestonesStripProps = {
  // Vista CS: `/api/clients/{id}/milestones`; vista cliente: `/api/public-onboarding/client/{slug}/milestones`;
  // propuesta de Dinterweb (vendedor): `/api/sales-proposals/{slug}/milestones`;
  // prospecto: `/api/public-onboarding/prospect/{slug}/milestones`.
  endpoint: string;
  // "cs": gestiona según el permiso que devuelve la API (también el vendedor en la propuesta).
  // "client": ve y agrega. "prospect": solo ve, y la línea se oculta si la propuesta no tiene hitos.
  mode: "cs" | "client" | "prospect";
};

type FormState = {
  milestone: MilestoneRecord | null;
  title: string;
  description: string;
  targetDate: string;
  kind: string;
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

export function MilestonesStrip({ endpoint, mode }: MilestonesStripProps) {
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
  // Primer elemento abierto de la línea: el hito actual o, sin activos, la invitación a crear uno.
  const openStartRef = useRef<HTMLDivElement>(null);
  const scrollToHistoryRef = useRef(false);

  const canAdd = mode === "client" || canManage;
  const { history, active, pending, current } = groupMilestones(milestones);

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

  // En pantalla siempre arrancan los activos: el historial queda a la izquierda, fuera de la vista,
  // y se ve moviendo el scroll hacia atrás. Se recoloca al cargar y cada vez que cambia la línea.
  useLayoutEffect(() => {
    if (isLoading) return;
    const scroller = scrollerRef.current;
    const start = openStartRef.current;
    if (!scroller || !start) return;

    if (scrollToHistoryRef.current) {
      scrollToHistoryRef.current = false;
      scroller.scrollLeft = 0;
      return;
    }

    const offset = start.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
    scroller.scrollLeft = Math.max(0, scroller.scrollLeft + offset);
  }, [isLoading, milestones, hideHistory]);

  // "Ver historial": muestra los cumplidos si estaban ocultos y lleva el scroll al inicio.
  function showHistory() {
    if (hideHistory) {
      scrollToHistoryRef.current = true;
      setHideHistory(false);
      return;
    }
    scrollerRef.current?.scrollTo({ left: 0, behavior: "smooth" });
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
      kind: form.kind,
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
    setForm({ milestone: null, title: "", description: "", targetDate: "", kind: "", note: "" });
  }

  // Una propuesta puede no tener hitos: el prospecto no ve la sección en ese caso.
  if (mode === "prospect" && (isLoading || error || milestones.length === 0)) {
    return null;
  }

  const visibleHistory = hideHistory ? [] : history;
  const isFull = active.length >= MAX_ACTIVE_MILESTONES;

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
        {history.length ? (
          <div className="flex items-center gap-3 text-[13px] text-[#6b7280]">
            <span id="milestones-hide-history">Ocultar cumplidos</span>
            <button
              type="button"
              role="switch"
              aria-checked={hideHistory}
              aria-labelledby="milestones-hide-history"
              onClick={() => setHideHistory((value) => !value)}
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full border transition-colors",
                hideHistory ? "border-[#2d7be0] bg-[#2d7be0]" : "border-[#d6d3cc] bg-[#ecebe7]",
              )}
            >
              <span
                className={cn(
                  "absolute top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full shadow-sm transition-all",
                  hideHistory ? "left-[22px] bg-white" : "left-[3px] bg-[#c4c1b8]",
                )}
              />
            </button>
          </div>
        ) : null}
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
        tabIndex={0}
        aria-label="Linea de hitos"
        className="mt-2 flex items-end overflow-x-auto pb-2 outline-none [scrollbar-width:thin]"
      >
        {visibleHistory.map((milestone) => (
          <Fragment key={milestone.id}>
            <div className="shrink-0 pb-[18px]">
              <MilestoneCard milestone={milestone} variant="history" onOpen={() => setDetail(milestone)} />
            </div>
            <Connector outside />
          </Fragment>
        ))}

        {/* Los activos y el espacio para agregar van dentro del recuadro punteado. */}
        <div ref={openStartRef} className="flex shrink-0 flex-col">
          <div className="flex h-8 items-center">
            {history.length ? (
              <button
                type="button"
                onClick={showHistory}
                className="flex items-center gap-1 text-[13px] text-[#6b7280] transition hover:text-[#33475b]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Ver historial
              </button>
            ) : null}
          </div>
          <div className="flex items-center rounded-[18px] border-2 border-dashed border-[#d6d3cc] p-4">
            {isLoading ? (
              <div className="flex h-[150px] w-[220px] items-center justify-center text-[#9ca3af]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : null}

            {!isLoading && active.length === 0 ? (
              <div className="flex h-[150px] w-[260px] shrink-0 flex-col justify-center gap-1.5 rounded-[12px] border border-[#e5e7eb] bg-[#fafaf9] p-5">
                <p className="text-[14px] font-bold text-[#1f2933]">
                  {history.length || pending.length ? "Define los siguientes hitos" : "Aun no hay hitos"}
                </p>
                <p className="text-[12px] leading-5 text-[#6b7280]">
                  Un cambio que el equipo podra ver en su operacion. Ej.: la reunion semanal termina con
                  decisiones registradas.
                </p>
              </div>
            ) : null}

            {active.map((milestone, index) => (
              <Fragment key={milestone.id}>
                {index > 0 ? <Connector dashed /> : null}
                <MilestoneCard
                  milestone={milestone}
                  variant={milestone.id === current?.id ? "current" : "active"}
                  onOpen={() => setDetail(milestone)}
                  onComplete={
                    canManage ? () => setClosing({ milestone, action: "complete", note: "" }) : undefined
                  }
                />
              </Fragment>
            ))}

            {canAdd && !isLoading ? (
              <>
                <Connector dashed />
                <button
                  type="button"
                  onClick={openNewForm}
                  className="flex h-[150px] w-[220px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-[12px] border-2 border-dashed border-[#d6d3cc] p-5 text-center transition hover:border-[#2d7be0] hover:bg-[#f5f9fe]"
                >
                  <span className="flex items-center gap-1.5 text-[16px] font-bold text-[#1f2933]">
                    <Plus className="h-4 w-4" />
                    Agregar hito
                  </span>
                  <span className="text-[12px] text-[#6b7280]">
                    {isFull ? "Quedara en espera" : `Maximo ${MAX_ACTIVE_MILESTONES} activos`}
                  </span>
                </button>
              </>
            ) : null}
          </div>
        </div>

        {pending.map((milestone) => (
          <Fragment key={milestone.id}>
            <Connector dashed outside />
            <div className="shrink-0 pb-[18px]">
              <MilestoneCard milestone={milestone} variant="pending" onOpen={() => setDetail(milestone)} />
            </div>
          </Fragment>
        ))}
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
                Tipo de hito (opcional)
                <Select
                  className="mt-1"
                  value={form.kind}
                  onChange={(event) => setForm({ ...form, kind: event.target.value })}
                >
                  <option value="">Sin tipo</option>
                  {MILESTONE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {MILESTONE_KIND_LABELS[kind]}
                    </option>
                  ))}
                </Select>
              </label>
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
                        kind: detail.kind ?? "",
                        note: "",
                      })
                    }
                    disabled={isSaving}
                  >
                    Editar
                  </Button>
                  {detail.status === "active" && detail.id !== current?.id ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void patch(detail, { action: "make_current" }, "Hito marcado como actual.").then(
                          (ok) => ok && setDetail(null),
                        )
                      }
                      disabled={isSaving}
                    >
                      Marcar como actual
                    </Button>
                  ) : null}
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
                        kind: "",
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

// Conector entre tarjetas: sólido hacia el historial, punteado entre activos y en espera.
// Fuera del recuadro se alinea con las tarjetas de dentro (padding 16px + borde 2px).
function Connector({ dashed = false, outside = false }: { dashed?: boolean; outside?: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        "flex w-8 shrink-0 items-center",
        outside ? "mb-[18px] h-[150px] self-end" : "self-stretch",
      )}
    >
      <div
        className={cn("w-full border-t-2", dashed ? "border-dashed border-[#d6d3cc]" : "border-[#d6d3cc]")}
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
  const targetDate = formatMilestoneDate(milestone.target_date);
  const dateLabel =
    variant === "history"
      ? formatMilestoneDate(milestone.completed_at ?? milestone.discarded_at)
      : targetDate
        ? overdue
          ? `Vencido · ${targetDate}`
          : targetDate
        : "Sin fecha";

  return (
    <div
      className={cn(
        "group relative flex h-[150px] w-[220px] shrink-0 flex-col rounded-[12px] transition",
        variant === "history" && "border border-[#e5e7eb] bg-white",
        variant === "current" && "border-2 border-[#2d7be0] bg-[#e7f0fb]",
        variant === "active" && "border-2 border-[#d6d3cc] bg-white",
        variant === "pending" && "border-2 border-dashed border-[#e5e7eb] bg-[#fafaf9]",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-2 rounded-[12px] p-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-[#2d7be0]"
      >
        <span className="flex items-start justify-between gap-2">
          <span
            className={cn(
              "text-[11px] font-bold uppercase tracking-[0.08em]",
              variant === "history" && !isDiscarded && "text-[#16a34a]",
              (isDiscarded || variant === "pending") && "text-[#9ca3af]",
              (variant === "current" || variant === "active") && "text-[#1f2933]",
            )}
          >
            {variant === "history" ? (isDiscarded ? "✕ Descartado" : "✓ Cumplido") : null}
            {variant === "current" ? "Actual" : null}
            {variant === "active" ? "Activo" : null}
            {variant === "pending" ? "En espera" : null}
          </span>
          {milestone.kind ? (
            <span
              className={cn(
                "shrink-0 rounded-full border px-1.5 py-px text-[9px] font-semibold leading-3",
                variant === "current"
                  ? "border-[#b9d3f3] bg-white/70 text-[#2d6bc0]"
                  : "border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]",
              )}
            >
              {MILESTONE_KIND_LABELS[milestone.kind]}
            </span>
          ) : null}
        </span>
        <span
          className={cn(
            "line-clamp-2 text-[15px] font-bold leading-5",
            variant === "history" || variant === "pending" ? "text-[#6b7280]" : "text-[#1f2933]",
            isDiscarded && "line-through",
          )}
        >
          {milestone.title}
        </span>
        <span
          className={cn(
            "mt-auto flex items-center gap-1 text-[12px]",
            overdue ? "font-semibold text-[#b45309]" : "text-[#6b7280]",
          )}
        >
          {overdue ? <AlertTriangle className="h-3 w-3" /> : null}
          {dateLabel}
        </span>
      </button>
      {onComplete ? (
        <button
          type="button"
          onClick={onComplete}
          aria-label={`Marcar como cumplido: ${milestone.title}`}
          className="absolute bottom-3 right-3 flex items-center gap-1 rounded-full border border-[#16a34a] bg-white px-2.5 py-1 text-[11px] font-bold text-[#16a34a] opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Cumplir
        </button>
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
        {milestone.kind ? (
          <div>
            <dt className="font-bold text-[#7c98b6]">Tipo</dt>
            <dd className="text-[#33475b]">{MILESTONE_KIND_LABELS[milestone.kind]}</dd>
          </div>
        ) : null}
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
