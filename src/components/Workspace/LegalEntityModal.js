"use client";

import { useTranslation } from '@/context/I18nContext';
import React, { useState, useRef } from 'react';
import { Building2, CheckCircle2 } from 'lucide-react';
import { FilledField } from '@/components/Common/FilledField';
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, GridFull, KitDialog, OptionalMark, Pill } from '@/components/ui/dialog-kit';
import { FormProgressAside, sectionDone } from '@/core/form-engine';
import { useHRMS } from '@/context/HRMSContext';
import { useFormValidation } from '@/hooks/useFormValidation';
import { useDuplicateCheck, generateEntityCode } from '@/hooks/useDuplicateCheck';
import { picklistOptions } from './onboarding/picklistOptions';
import { SALARY_CURRENCIES } from '@/lib/currencies';

const NS = 'components.Workspace.LegalEntityModal';
const TITLE_ID = 'legal-entity-title';

/** Validation rules for Legal Entity form */
const ENTITY_RULES = [
    { key: 'registeredName', label: 'Registered Name', required: true, minLength: 3 },
    { key: 'entityType',     label: 'Entity Type',     required: true },
    { key: 'cinLlpin',       label: 'CIN / LLPIN',     required: true, type: 'cin' },
    { key: 'entityPan',      label: 'Company PAN',     required: true, type: 'pan' },
    { key: 'tan',            label: 'Company TAN',     required: true, type: 'tan' },
    { key: 'gstin',          label: 'GSTIN',           required: false, type: 'gstin' },
    { key: 'establishmentType', label: 'Establishment Type', required: true },
    { key: 'registeredAddress', label: 'Registered Address', required: true, minLength: 10 },
    { key: 'fyStartMonth',   label: 'FY Start Month',  required: true },
    { key: 'currencyCode',   label: 'Base Currency',   required: true },
    { key: 'signatoryName',  label: 'Signing Authority', required: true, minLength: 2 },
    { key: 'signatoryDesignation', label: 'Signatory Designation', required: true, minLength: 2 },
];
const REQUIRED = new Set(ENTITY_RULES.filter(rule => rule.required).map(rule => rule.key));

/** The form's numbered sections and the fields each holds (also the summary order). */
const SECTIONS = [
    { id: 'identity', fields: ['registeredName', 'tradeName', 'entityType'] },
    { id: 'statutory', fields: ['cinLlpin', 'entityPan', 'tan', 'gstin', 'pfCode', 'esiCode', 'ptRegNo', 'establishmentType'] },
    { id: 'fiscal', fields: ['registeredAddress', 'fyStartMonth', 'currencyCode'] },
    { id: 'signatory', fields: ['signatoryName', 'signatoryDesignation'] },
];
const UPPER = new Set(['cinLlpin', 'entityPan', 'tan', 'gstin']);

/** Legal entity master (kit "form"): four numbered sections beside a live summary of what will be saved. */
export default function LegalEntityModal({ isOpen, onClose, onSave, existingEntities = [] }) {
    const { t, locale } = useTranslation();
    const L = (key, fallback, params) => t(`${NS}.${key}`, fallback, params ?? {});
    const idempotencyKey = useRef(crypto.randomUUID());
    const { showToast } = useHRMS();
    const { isDuplicate } = useDuplicateCheck(existingEntities);
    const { getFieldError, getAllErrors, setFieldTouched, handleSubmitGuard, resetValidation } = useFormValidation(ENTITY_RULES);
    const [busy, setBusy] = useState(false);

    const [rawForm, setFormData] = useState({
        entityCode: '',
        registeredName: '',
        tradeName: '',
        entityType: 'private_limited',
        cinLlpin: '',
        entityPan: '',
        tan: '',
        gstin: '',
        pfCode: '',
        esiCode: '',
        ptRegNo: '',
        lwfRegNo: '',
        establishmentLicence: '',
        establishmentType: 'factory',
        registeredAddress: '',
        commAddress: '',
        fyStartMonth: 'april',
        currencyCode: 'INR',
        signatoryName: '',
        signatoryDesignation: '',
        status: 'Active',
        effectiveFrom: new Date().toISOString().split('T')[0]
    });
    // Code is derived from the form values (no state sync effect).
    const formData = { ...rawForm, entityCode: rawForm.registeredName.trim().length >= 3 ? generateEntityCode(rawForm.registeredName, existingEntities.map(e => e.entityCode)) : '' };

    if (!isOpen) return null;

    const entityTypes = picklistOptions('PL_ENTITY_TYPE', t);
    const establishmentTypes = picklistOptions('PL_ESTB_TYPE', t);
    const months = picklistOptions('PL_MONTH', t);
    const labels = {
        registeredName: L('text_registered_name', 'Registered Name'),
        tradeName: L('text_trade_brand_name', 'Trade / Brand Name'),
        entityType: L('text_entity_type', 'Entity Type'),
        cinLlpin: L('text_cin_llpin', 'CIN / LLPIN'),
        entityPan: L('text_company_pan', 'Company PAN'),
        tan: L('text_company_tan', 'Company TAN'),
        gstin: L('text_gstin', 'GSTIN'),
        pfCode: L('text_pf_establishment_code', 'PF Establishment Code'),
        esiCode: L('text_esi_employer_code', 'ESI Employer Code'),
        ptRegNo: L('text_pt_registration_no', 'PT Registration No'),
        establishmentType: L('text_establishment_type', 'Establishment Type'),
        registeredAddress: L('text_registered_address', 'Registered Address'),
        fyStartMonth: L('text_fy_start_month', 'FY Start Month'),
        currencyCode: L('text_base_currency', 'Base Currency'),
        signatoryName: L('text_signing_authority', 'Signing Authority'),
        signatoryDesignation: L('text_signatory_designation', 'Signatory Designation'),
    };
    const duplicates = {
        cinLlpin: isDuplicate('cinLlpin', formData.cinLlpin) ? L('text_duplicate_cin', 'A legal entity with this CIN / LLPIN already exists.') : '',
        entityPan: isDuplicate('entityPan', formData.entityPan) ? L('text_duplicate_pan', 'A legal entity with this PAN already exists.') : '',
    };
    const codeTaken = isDuplicate('entityCode', formData.entityCode);
    const errorOf = (key) => duplicates[key] || getFieldError(key) || undefined;
    const optionLabel = (options, value) => options.find(option => option.value === value)?.label ?? value;
    const display = (key) => {
        const value = String(formData[key] ?? '').trim();
        if (key === 'entityType') return optionLabel(entityTypes, value);
        if (key === 'establishmentType') return optionLabel(establishmentTypes, value);
        if (key === 'fyStartMonth') return optionLabel(months, value);
        return value;
    };
    const items = SECTIONS.flatMap(section => section.fields).map(key => ({
        key, label: labels[key], required: REQUIRED.has(key), filled: String(formData[key] ?? '').trim() !== '', display: display(key), error: errorOf(key),
    }));
    const missing = items.filter(item => item.required && !item.filled).length;
    const done = (sectionId) => sectionDone(items.filter(item => SECTIONS.find(section => section.id === sectionId).fields.includes(item.key)));

    const handleChange = (field, value) => setFormData(previous => ({ ...previous, [field]: UPPER.has(field) ? value.toUpperCase() : value }));
    const handleBlur = (key) => setFieldTouched(key);
    const close = () => { if (!busy) onClose(); };

    const duplicateToast = (message) => showToast(L('text_duplicate_title', 'Duplicate entry'), message, 'error');
    const handleSubmit = (event) => {
        event.preventDefault();
        const invalid = ENTITY_RULES.map(rule => rule.key).find(key => duplicates[key] || getAllErrors(formData)[key]);
        if (invalid) window.requestAnimationFrame(() => document.getElementById(`legal-entity-${invalid}`)?.focus());
        handleSubmitGuard(formData, async () => {
            if (duplicates.cinLlpin) return duplicateToast(duplicates.cinLlpin);
            if (duplicates.entityPan) return duplicateToast(duplicates.entityPan);
            if (codeTaken) return duplicateToast(L('text_duplicate_code', 'The generated entity code is already in use. Adjust the registered name.'));
            setBusy(true);
            const response = await fetch('/api/v1/organization/legal-entities', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey.current },
                body: JSON.stringify(formData)
            }).catch(() => null);
            const payload = response ? await response.json().catch(() => null) : null;
            setBusy(false);
            if (!response || !response.ok) {
                showToast(L('text_save_failed_title', 'Not saved'), payload?.error?.message || L('text_save_failed', 'The record could not be saved. Try again.'), 'error');
                return;
            }
            idempotencyKey.current = crypto.randomUUID();
            if (onSave) onSave({ ...formData, id: payload?.data?.id });
            showToast(L('text_saved_title', 'Saved'), L('text_saved', 'The record was saved.'), 'success');
            resetValidation();
            onClose();
        });
    };

    const status = busy ? { tone: 'loading', text: L('text_foot_saving', 'Saving the legal entity…') }
        : missing > 0 ? { tone: 'idle', text: L('text_foot_missing', '{count, plural, one {# required field is} other {# required fields are}} still empty.', { count: missing }) }
        : items.some(item => item.error) || codeTaken ? { tone: 'block', text: L('text_foot_invalid', 'Fix the highlighted fields to save.') }
        : { tone: 'ready', text: L('text_foot_ready', '{name} will be added as a legal entity, effective today, with an audit record.', { name: formData.registeredName.trim() }) };
    const optional = <OptionalMark>{L('text_optional', '(optional)')}</OptionalMark>;
    const field = (key, props = {}) => (
        <FilledField id={`legal-entity-${key}`} required={REQUIRED.has(key)} label={REQUIRED.has(key) ? labels[key] : <>{labels[key]} {optional}</>}
            value={formData[key]} onChange={event => handleChange(key, event.target.value)} onBlur={() => handleBlur(key)} error={errorOf(key)} {...props} />
    );
    const select = (key, options, { withEmpty = false, ...props } = {}) => (
        <FilledField as="select" id={`legal-entity-${key}`} required label={labels[key]} value={formData[key]} onChange={event => handleChange(key, event.target.value)} onBlur={() => handleBlur(key)} error={errorOf(key)} {...props}>
            {withEmpty && <option value="">{L('text_select', '— Select —')}</option>}
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </FilledField>
    );
    const effective = new Intl.DateTimeFormat(locale || undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${formData.effectiveFrom}T00:00:00`));

    return (
        <KitDialog archetype="form" open onClose={close} labelledBy={TITLE_ID} busy={busy}>
            <DialogFrame
                titleId={TITLE_ID} icon={Building2} hue={1}
                title={L('text_title', 'Add a legal entity')}
                subtitle={L('text_corporate_legal_entity_incorporation_and', 'Corporate legal entity incorporation and statutory tax registrations')}
                headerExtra={<Pill tone="ok">{L('text_status_active', 'Active')}</Pill>}
                onClose={close} closeLabel={L('text_close', 'Close')} closeDisabled={busy}
                onSubmit={handleSubmit}
                status={status}
                actions={<>
                    <DialogButton onClick={close} disabled={busy}>{L('text_cancel', 'Cancel')}</DialogButton>
                    <DialogButton type="submit" variant="primary" intent="success" icon={CheckCircle2} busy={busy}>{L('text_save_legal_entity', 'Save Legal Entity')}</DialogButton>
                </>}
            >
                <DialogBody asideLabel={L('text_summary', 'Legal entity summary')} aside={
                    <FormProgressAside items={items}>
                        <FactList label={L('text_record', 'Record')} items={[
                            { id: 'code', label: L('text_entity_code', 'Entity Code'), value: formData.entityCode || L('text_code_pending', 'Generated from the registered name'), tone: formData.entityCode ? (codeTaken ? 'danger' : undefined) : 'muted' },
                            { id: 'effective', label: L('text_effective_from', 'Effective from'), value: effective },
                        ]} />
                    </FormProgressAside>
                }>
                    <DialogSection id="legal-entity-sec-identity" step={1} done={done('identity')} title={L('text_sec_identity', 'Entity identity')}>
                        <DialogGrid columns={2}>
                            <GridFull>{field('registeredName', { hint: L('placeholder_eg_nucleus_hr_solutions_india_pvt_ltd', 'e.g. Nucleus HR Solutions India Pvt Ltd') })}</GridFull>
                            {field('tradeName')}
                            {select('entityType', entityTypes, { withEmpty: true })}
                        </DialogGrid>
                    </DialogSection>
                    <DialogSection id="legal-entity-sec-statutory" step={2} done={done('statutory')} title={L('text_sec_statutory', 'Statutory registrations')}>
                        <DialogGrid columns={2}>
                            {field('cinLlpin', { maxLength: 21, hint: L('placeholder_u72900ka2024ptc123456', 'U72900KA2024PTC123456') })}
                            {field('entityPan', { maxLength: 10, hint: L('placeholder_aaacn1234f', 'AAACN1234F') })}
                            {field('tan', { maxLength: 10, hint: L('placeholder_blrn12345e', 'BLRN12345E') })}
                            {field('gstin', { maxLength: 15, hint: L('placeholder_29aaacn1234f1z5', '29AAACN1234F1Z5') })}
                            {field('pfCode')}
                            {field('esiCode')}
                            {field('ptRegNo')}
                            {select('establishmentType', establishmentTypes, { withEmpty: true })}
                        </DialogGrid>
                    </DialogSection>
                    <DialogSection id="legal-entity-sec-fiscal" step={3} done={done('fiscal')} title={L('text_sec_fiscal', 'Address and fiscal controls')}>
                        <DialogGrid columns={2}>
                            <GridFull>{field('registeredAddress', { as: 'textarea', rows: 2, hint: L('placeholder_full_registered_office_address', 'Full registered office address') })}</GridFull>
                            {select('fyStartMonth', months)}
                            {select('currencyCode', SALARY_CURRENCIES.map(currency => ({ value: currency.code, label: currency.code })))}
                        </DialogGrid>
                    </DialogSection>
                    <DialogSection id="legal-entity-sec-signatory" step={4} done={done('signatory')} title={L('text_sec_signatory', 'Authorised signatory')}>
                        <DialogGrid columns={2}>
                            {field('signatoryName', { hint: L('placeholder_authorised_signatory_full_name', 'Authorised signatory full name') })}
                            {field('signatoryDesignation', { hint: L('placeholder_eg_director_chief_people_officer', 'e.g. Director & Chief People Officer') })}
                        </DialogGrid>
                    </DialogSection>
                </DialogBody>
            </DialogFrame>
        </KitDialog>
    );
}
