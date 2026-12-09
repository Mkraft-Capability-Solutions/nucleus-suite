"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Receipt } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { majorToMinor, minorToMajor, sumMinor } from "@/lib/travel-expense/money";
import { evaluateLine, type TravelExpensePolicy } from "@/lib/travel-expense/policy";
import { CLAIM_LINES_MAX, claimInputSchema } from "@/lib/travel-expense/schema";
import type { ClaimView, DeskContextView, TravelView } from "@/lib/travel-expense/views";
import { formatDate, formatMoney, useResource, useSubmitKey } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { ClaimLineCard, type ClaimLine } from "./ClaimLineCard";
import { ClaimSummary, type ClaimLinePreview } from "./DeskSummaries";
import type { PersonOption } from "./payroll-types";
import { deskListPath, deskSend, DESK_ENDPOINTS, fileToBase64 } from "./travel-expense-client";
import { policyIssueLabel, TE } from "./travel-expense-labels";
import type { Notify } from "./DeskParts";
import desk from "./TravelExpense.module.css";

/**
 * Raise (or edit a draft / returned) expense claim with line items. Each line carries its category, date, amount,
 * description, bill and vendor details and a receipt uploaded to the receipt endpoint (MIME, size and content are
 * checked there against the tenant policy). The category limit and receipt rule from the tenant policy are
 * previewed per line; the server applies the same `evaluateLine` before it accepts a submission.
 */

type Line = ClaimLine;

const blankLine = (category: string): Line => ({
  key: crypto.randomUUID(), expenseDate: "", category, amount: "", description: "", billNumber: "", vendor: "", vendorGstin: "",
  receiptDocumentId: "", receiptName: "", uploading: false, justification: "",
});

function policyOf(context: DeskContextView): TravelExpensePolicy | null {
  const policy = context.policy;
  if (!policy.configured || !policy.currency) return null;
  return {
    currency: policy.currency, categoryLimitsMinor: policy.categoryLimitsMinor, limitEnforcement: policy.limitEnforcement ?? "flag",
    ...(policy.receiptRequiredAboveMinor === null ? {} : { receiptRequiredAboveMinor: policy.receiptRequiredAboveMinor }),
  };
}

export default function ExpenseClaimDialog({ context, existing, onClose, onSaved, notify }: {
  context: DeskContextView; existing: ClaimView | null; onClose: () => void; onSaved: () => void; notify: Notify;
}) {
  const { t, locale } = usePayrollT();
  const currency = existing?.currency ?? context.currency ?? "";
  const policy = policyOf(context);
  const people = useResource<PersonOption[]>(context.capabilities.canFileOnBehalf && !existing ? DESK_ENDPOINTS.people : null);
  const [employeeId, setEmployeeId] = useState("");
  const onBehalf = employeeId !== "" && employeeId !== context.employee?.id;
  const trips = useResource<TravelView[]>(context.capabilities.canFile && !onBehalf ? deskListPath(DESK_ENDPOINTS.travel, "mine", "") : null);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [travelId, setTravelId] = useState(existing?.travelId ?? "");
  const [lines, setLines] = useState<Line[]>(() => existing
    ? existing.lines.map((line) => ({
      key: crypto.randomUUID(), expenseDate: line.expenseDate, category: line.category, amount: currency ? minorToMajor(line.amountMinor, currency) : "",
      description: line.description, billNumber: line.billNumber ?? "", vendor: line.vendor ?? "", vendorGstin: line.vendorGstin ?? "",
      receiptDocumentId: line.receiptDocumentId ?? "", receiptName: line.receiptDocumentId ? t(`${TE}.text_receipt_on_file`, "Receipt on file") : "", uploading: false, justification: line.justification ?? "",
    }))
    : [blankLine(context.categories[0] ?? "")]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitKey = useSubmitKey();
  const firstRef = useRef<HTMLInputElement>(null);
  const dialogTitle = existing ? t(`${TE}.text_edit_claim`, "Edit expense claim") : t(`${TE}.text_new_claim`, "New expense claim");

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const update = (key: string, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const minorOf = (line: Line) => (currency ? majorToMinor(line.amount, currency) : null);
  const total = sumMinor(lines.map((line) => minorOf(line) ?? 0));
  const claimableTrips = trips.state.status === "ready" ? trips.state.data.filter((trip) => ["approved", "advance_paid"].includes(trip.status)) : [];

  const attach = async (line: Line, file: File | undefined) => {
    if (!file) return;
    if (!context.receipts.mimeTypes.includes(file.type)) {
      setErrors((current) => ({ ...current, [`${line.key}.receipt`]: t(`${TE}.text_err_receipt_type`, "Attach a PDF or an image (JPEG, PNG or WebP).") }));
      return;
    }
    if (file.size > context.receipts.maxBytes) {
      setErrors((current) => ({ ...current, [`${line.key}.receipt`]: t(`${TE}.text_err_receipt_size`, "The receipt is larger than {size} MB.", { size: Math.floor(context.receipts.maxBytes / (1024 * 1024)) }) }));
      return;
    }
    update(line.key, { uploading: true });
    const contentBase64 = await fileToBase64(file).catch(() => "");
    const result = await deskSend<{ id: string }>(DESK_ENDPOINTS.receipts, { fileName: file.name, mimeType: file.type, contentBase64, ...(onBehalf ? { employeeId } : {}) }, {
      key: crypto.randomUUID(), fallbackError: t(`${TE}.text_err_receipt_upload`, "The receipt could not be uploaded."),
    });
    if (!result.ok || !result.data) {
      update(line.key, { uploading: false });
      setErrors((current) => ({ ...current, [`${line.key}.receipt`]: result.message }));
      return;
    }
    setErrors((current) => { const next = { ...current }; delete next[`${line.key}.receipt`]; return next; });
    update(line.key, { uploading: false, receiptDocumentId: result.data.id, receiptName: file.name });
  };

  const save = async (submit: boolean) => {
    if (pending || lines.some((line) => line.uploading)) return;
    const body = {
      ...(onBehalf && !existing ? { employeeId } : {}), ...(travelId ? { travelId } : {}), title: title.trim(), submit,
      lines: lines.map((line) => ({
        expenseDate: line.expenseDate, category: line.category, amountMinor: minorOf(line) ?? -1, description: line.description.trim(),
        ...(line.billNumber.trim() ? { billNumber: line.billNumber.trim() } : {}), ...(line.vendor.trim() ? { vendor: line.vendor.trim() } : {}),
        ...(line.vendorGstin.trim() ? { vendorGstin: line.vendorGstin.trim().toUpperCase() } : {}),
        ...(line.receiptDocumentId ? { receiptDocumentId: line.receiptDocumentId } : {}), ...(line.justification.trim() ? { justification: line.justification.trim() } : {}),
      })),
    };
    const next: Record<string, string> = {};
    const parsed = claimInputSchema.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const [head, index, field] = issue.path.map(String);
        if (head === "lines" && index !== undefined && field) next[`${lines[Number(index)]?.key}.${field}`] = t(`${TE}.text_err_field`, "Check this field.");
        else next[head ?? "form"] = t(`${TE}.text_err_field`, "Check this field.");
      }
    }
    if (submit) {
      lines.forEach((line) => {
        const minor = minorOf(line);
        if (minor === null) return;
        const issues = evaluateLine(policy, { category: line.category, amountMinor: minor, receiptDocumentId: line.receiptDocumentId || null, justification: line.justification }, currency).issues;
        if (issues.length > 0) next[`${line.key}.policy`] = issues.map((issue) => policyIssueLabel(t, issue)).join(" ");
      });
    }
    if (!currency) setServerError(t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered."));
    setErrors(next);
    if (Object.keys(next).length > 0 || !currency) return;
    setPending(true);
    setServerError(null);
    const path = existing ? `${DESK_ENDPOINTS.claims}/${encodeURIComponent(existing.id)}/edit` : DESK_ENDPOINTS.claims;
    const result = await deskSend<ClaimView>(path, body, { key: submitKey.key(JSON.stringify(body)), version: existing?.version, fallbackError: t(`${TE}.text_save_failed`, "This could not be saved. Check the details and try again.") });
    setPending(false);
    if (!result.ok) {
      setServerError(result.message);
      const mapped: Record<string, string> = {};
      for (const detail of result.details) {
        const [head, index, field] = detail.field.split(".");
        const line = head === "lines" && index !== undefined ? lines[Number(index)] : undefined;
        if (line) mapped[`${line.key}.${field ?? "policy"}`] = detail.messageKey ? policyIssueLabel(t, detail.messageKey) : detail.issue;
        else if (head) mapped[head] = detail.issue;
      }
      setErrors(mapped);
      notify(dialogTitle, result.message, "error");
      return;
    }
    submitKey.reset();
    notify(dialogTitle, submit ? t(`${TE}.text_claim_submitted`, "Claim submitted to your manager.") : t(`${TE}.text_draft_saved`, "Draft saved."), "success");
    onSaved();
    onClose();
  };

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void save(true); };
  const personList = people.state.status === "ready" ? people.state.data.filter((person) => person.status !== "separated") : [];

  const previewOf = (line: Line) => {
    const minor = minorOf(line);
    return minor === null ? null : evaluateLine(policy, { category: line.category, amountMinor: minor, receiptDocumentId: line.receiptDocumentId || null, justification: line.justification }, currency);
  };
  const previews: ClaimLinePreview[] = lines.map((line, index) => {
    const preview = previewOf(line);
    return { key: line.key, index, minor: minorOf(line), overLimit: Boolean(preview?.overLimit), receiptMissing: Boolean(preview?.receiptRequired) && !line.receiptDocumentId && !line.uploading, uploading: line.uploading };
  });
  const uploading = lines.some((line) => line.uploading);
  const status: FootStatusValue = serverError ? { tone: "failed", text: serverError }
    : !currency ? { tone: "block", text: t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered.") }
      : uploading ? { tone: "loading", text: t(`${TE}.text_uploading`, "Uploading…") }
        : previews.some((line) => line.minor === null) ? { tone: "idle", text: t(`${TE}.text_claim_foot_idle`, "Enter an amount on every line to see the claim total.") }
          : previews.some((line) => line.overLimit || line.receiptMissing) ? { tone: "warn", text: t(`${TE}.text_claim_foot_warn`, "Some lines need a receipt or a justification before they can be submitted; see the checks.") }
            : { tone: "ready", text: t(`${TE}.text_claim_foot_ready`, "Submitting sends {count, plural, one {# line} other {# lines}} totalling {amount} to your manager.", { count: lines.length, amount: formatMoney(total, currency, locale) }) };

  return (
    <KitDialog archetype="form" open onClose={() => { if (!pending) onClose(); }} labelledBy="claim-dialog-title" busy={pending}>
      <DialogFrame titleId="claim-dialog-title" icon={Receipt} hue={4} title={dialogTitle} onSubmit={onSubmit} onClose={onClose} closeDisabled={pending} closeLabel={t(`${TE}.text_close`, "Close")} status={status}
        subtitle={t(`${TE}.text_claim_dialog_sub`, "Goes to your reporting manager, then finance, then payroll. Amounts are in {currency}.", { currency: currency || t(`${TE}.text_currency_unknown`, "your entity currency") })}
        actions={<>
          <DialogButton onClick={onClose} disabled={pending}>{t(`${TE}.text_cancel`, "Cancel")}</DialogButton>
          <DialogButton onClick={() => void save(false)} disabled={pending}>{t(`${TE}.text_save_draft`, "Save draft")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" busy={pending} disabled={uploading}>{pending ? t(`${TE}.text_working`, "Working…") : t(`${TE}.text_submit_for_approval`, "Submit for approval")}</DialogButton>
        </>}>
        <DialogBody asideLabel={t(`${TE}.text_claim_summary`, "Claim summary")} aside={<ClaimSummary currency={currency} totalMinor={total} lines={previews} maxLines={CLAIM_LINES_MAX} policyConfigured={Boolean(policy)} />}>
          {serverError && <InlineError message={serverError} />}
                    <DialogSection id="claim-s1" step={1} done={title.trim().length > 0} title={t(`${TE}.text_section_claim`, "About the claim")}>
          <DialogGrid columns={2}>
            <FilledField id="claim-title" ref={firstRef} required maxLength={200} label={t(`${TE}.text_claim_title`, "What is this claim for?")} value={title} onChange={(event) => setTitle(event.target.value)} error={errors.title} disabled={pending} />
            {context.capabilities.canFileOnBehalf && !existing && (
              <FilledField as="select" id="claim-employee" label={t(`${TE}.text_claimant`, "Claimant")} value={employeeId} onChange={(event) => { setEmployeeId(event.target.value); setTravelId(""); }} disabled={pending || people.state.status !== "ready"}>
                <option value="">{context.employee?.name ?? t(`${TE}.text_myself`, "Myself")}</option>
                {personList.filter((person) => person.id !== context.employee?.id).map((person) => <option key={person.id} value={person.id}>{`${person.firstName} ${person.lastName} (${person.employeeCode})`}</option>)}
              </FilledField>
            )}
            {!onBehalf && (
              <FilledField as="select" id="claim-travel" label={t(`${TE}.text_link_trip`, "Trip (optional)")} value={travelId} onChange={(event) => setTravelId(event.target.value)} error={errors.travelId} disabled={pending || trips.state.status === "loading"}
                hint={t(`${TE}.text_link_trip_hint`, "Link the claim to an approved trip so it settles against the advance.")}>
                <option value="">{t(`${TE}.text_no_trip`, "Not linked to a trip")}</option>
                {claimableTrips.map((trip) => <option key={trip.id} value={trip.id}>{t(`${TE}.text_trip_option`, "{from} to {to}, {date}", { from: trip.origin, to: trip.destination, date: formatDate(trip.startDate, locale) ?? trip.startDate })}</option>)}
              </FilledField>
            )}
          </DialogGrid>
          </DialogSection>

          <DialogSection id="claim-s2" step={2} done={lines.every((line) => minorOf(line) !== null && line.description.trim() && line.expenseDate)} title={t(`${TE}.text_section_lines`, "Expense lines")}
            action={<DialogButton icon={Plus} onClick={() => setLines((current) => [...current, blankLine(context.categories[0] ?? "")])} disabled={pending || lines.length >= CLAIM_LINES_MAX}>{t(`${TE}.text_add_line`, "Add line")}</DialogButton>}>
            <div className={desk.lines}>
              {lines.map((line, index) => (
                <ClaimLineCard key={line.key} line={line} index={index} count={lines.length} preview={previewOf(line)} errors={errors} currency={currency} context={context} pending={pending}
                  update={update} attach={(target, file) => void attach(target, file)} remove={(key) => setLines((current) => current.filter((item) => item.key !== key))} />
              ))}
            </div>
            {errors.lines && <InlineError message={errors.lines} />}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
