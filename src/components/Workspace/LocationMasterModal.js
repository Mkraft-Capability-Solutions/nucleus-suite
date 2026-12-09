"use client";

import { useTranslation } from '@/context/I18nContext';
import React, { useState, useRef } from 'react';
import { MapPin, CheckCircle2 } from 'lucide-react';
import { FilledField } from '@/components/Common/FilledField';
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, GridFull, KitDialog, OptionalMark, Pill } from '@/components/ui/dialog-kit';
import { FormProgressAside, sectionDone } from '@/core/form-engine';
import { useHRMS } from '@/context/HRMSContext';
import { useFormValidation } from '@/hooks/useFormValidation';
import { useDuplicateCheck, generateLocationCode } from '@/hooks/useDuplicateCheck';
import { useApiResource } from '@/hooks/useApiResource';
import { picklistOptions } from './onboarding/picklistOptions';

const NS = 'components.Workspace.LocationMasterModal';
const TITLE_ID = 'location-master-title';

/** IANA time zones the runtime supports (platform data, not tenant data). */
const TIME_ZONES = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];

const selectEntities = (payload) => (Array.isArray(payload?.data?.items) ? payload.data.items : []);
/** Reference list rows from GET /api/v1/workspace/lookups/{location-types|states} (system_enums, migration 0079). */
const selectLookup = (payload) => (Array.isArray(payload?.data) ? payload.data : []);

/** Loading / error / empty rows of a reference-backed select, then its options (label localised by code). */
function ReferenceOptions({ state, label, loadingText, failedText, emptyText }) {
    if (state.status === 'idle' || state.status === 'loading') return <option value="" disabled>{loadingText}</option>;
    if (state.status === 'error') return <option value="" disabled>{state.message || failedText}</option>;
    if (state.data.length === 0) return <option value="" disabled>{emptyText}</option>;
    return state.data.map(item => <option key={item.code} value={item.code}>{label(item)}</option>);
}

const LOCATION_RULES = [
    { key: 'locationName', label: 'Location Name', required: true, minLength: 3 },
    { key: 'entityCode',   label: 'Legal Entity',  required: true },
    { key: 'locationType', label: 'Location Type', required: true },
    { key: 'address',      label: 'Address',       required: true, minLength: 10 },
    { key: 'stateCode',    label: 'State',         required: true },
    { key: 'district',     label: 'District',      required: true, minLength: 2 },
    { key: 'timeZone',     label: 'Time Zone',     required: true },
    { key: 'weekStartDay', label: 'Week Start Day', required: true },
];
const REQUIRED = new Set(LOCATION_RULES.map(rule => rule.key));
const SECTIONS = [
    { id: 'identity', fields: ['locationName', 'entityCode', 'locationType'] },
    { id: 'address', fields: ['address', 'stateCode', 'district', 'geofencePoint', 'geofenceRadiusM'] },
    { id: 'time', fields: ['timeZone', 'weekStartDay', 'factoryLicenceNo'] },
];

/** Location / work-site master (kit "form"): three numbered sections beside a live summary of what will be saved. */
export default function LocationMasterModal({ isOpen, onClose, onSave, existingLocations = [] }) {
    const { t, locale } = useTranslation();
    const L = (key, fallback, params) => t(`${NS}.${key}`, fallback, params ?? {});
    const idempotencyKey = useRef(crypto.randomUUID());
    const { showToast } = useHRMS();
    const { state: entities } = useApiResource(isOpen ? '/api/v1/organization/legal-entities' : null, selectEntities);
    const { state: locationTypes } = useApiResource(isOpen ? '/api/v1/workspace/lookups/location-types' : null, selectLookup);
    const { state: states } = useApiResource(isOpen ? '/api/v1/workspace/lookups/states' : null, selectLookup);
    const { isDuplicate } = useDuplicateCheck(existingLocations);
    const { getFieldError, getAllErrors, setFieldTouched, handleSubmitGuard, resetValidation } = useFormValidation(LOCATION_RULES);
    const [busy, setBusy] = useState(false);

    const [rawForm, setFormData] = useState({
        locationCode: '',
        locationName: '',
        entityCode: '',
        locationType: '',
        parentLocation: '',
        address: '',
        stateCode: '',
        district: '',
        calendarId: '',
        shiftGroup: '',
        weekStartDay: 'monday',
        geofencePoint: '',
        geofenceRadiusM: 200,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ptState: '',
        lwfApplicable: true,
        esiCovered: true,
        factoryLicenceNo: '',
        status: 'Active',
        effectiveFrom: new Date().toISOString().split('T')[0]
    });
    // Code is derived from the form values (no state sync effect).
    // The professional-tax state follows the work-site state.
    const formData = { ...rawForm, ptState: rawForm.ptState || rawForm.stateCode, locationCode: rawForm.stateCode ? generateLocationCode(rawForm.stateCode, existingLocations.map(l => l.locationCode)) : '' };

    if (!isOpen) return null;

    const typeLabel = (item) => t(`${NS}.location_type_${item.code}`, item.name);
    const stateLabel = (item) => t(`${NS}.state_${item.code}`, item.name);
    const weekdays = picklistOptions('PL_WEEKDAY', t);
    const lookup = (state, code, label) => (state.status === 'ready' ? state.data.find(item => item.code === code) : null) ? label(state.data.find(item => item.code === code)) : code;
    const entityName = (code) => (entities.status === 'ready' ? entities.data.find(entity => entity.code === code)?.legal_name : null) || code;
    const labels = {
        locationName: L('text_location_name', 'Location Name'),
        entityCode: L('text_legal_entity', 'Legal Entity'),
        locationType: L('text_location_type', 'Location Type'),
        address: L('text_address', 'Address'),
        stateCode: L('text_state', 'State'),
        district: L('text_district', 'District'),
        geofencePoint: L('text_geofence_centre_lat_long', 'Geofence Centre (Lat, Long)'),
        geofenceRadiusM: L('text_geofence_radius_metres', 'Geofence Radius (metres)'),
        timeZone: L('text_time_zone', 'Time Zone'),
        weekStartDay: L('text_week_start_day', 'Week Start Day'),
        factoryLicenceNo: L('text_factory_licence_no', 'Factory Licence No'),
    };
    const duplicateName = isDuplicate('locationName', formData.locationName) ? L('text_duplicate_name', 'A location with this name already exists.') : '';
    const codeTaken = isDuplicate('locationCode', formData.locationCode);
    const errorOf = (key) => (key === 'locationName' && duplicateName) || getFieldError(key) || undefined;
    const display = (key) => {
        const value = String(formData[key] ?? '').trim();
        if (key === 'entityCode') return entityName(value);
        if (key === 'locationType') return lookup(locationTypes, value, typeLabel);
        if (key === 'stateCode') return lookup(states, value, stateLabel);
        if (key === 'weekStartDay') return weekdays.find(option => option.value === value)?.label ?? value;
        if (key === 'geofenceRadiusM') return Number.isFinite(Number(value)) && value !== '' ? new Intl.NumberFormat(locale || undefined, { style: 'unit', unit: 'meter' }).format(Number(value)) : '';
        return value;
    };
    const items = SECTIONS.flatMap(section => section.fields).map(key => ({
        key, label: labels[key], required: REQUIRED.has(key), filled: String(formData[key] ?? '').trim() !== '' && String(formData[key]) !== 'NaN', display: display(key), error: errorOf(key),
    }));
    const missing = items.filter(item => item.required && !item.filled).length;
    const done = (sectionId) => sectionDone(items.filter(item => SECTIONS.find(section => section.id === sectionId).fields.includes(item.key)));

    const handleChange = (field, value) => setFormData(previous => ({ ...previous, [field]: value }));
    const handleBlur = (key) => setFieldTouched(key);
    const close = () => { if (!busy) onClose(); };

    const handleSubmit = (event) => {
        event.preventDefault();
        const invalid = LOCATION_RULES.map(rule => rule.key).find(key => (key === 'locationName' && duplicateName) || getAllErrors(formData)[key]);
        if (invalid) window.requestAnimationFrame(() => document.getElementById(`location-master-${invalid}`)?.focus());
        handleSubmitGuard(formData, async () => {
            if (codeTaken) return showToast(L('text_duplicate_title', 'Duplicate entry'), L('text_duplicate_code', 'The generated location code is already in use. Try again after refreshing the list.'), 'error');
            if (duplicateName) return showToast(L('text_duplicate_title', 'Duplicate entry'), duplicateName, 'error');
            setBusy(true);
            const response = await fetch('/api/v1/organization/locations', {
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

    const status = busy ? { tone: 'loading', text: L('text_foot_saving', 'Saving the location…') }
        : missing > 0 ? { tone: 'idle', text: L('text_foot_missing', '{count, plural, one {# required field is} other {# required fields are}} still empty.', { count: missing }) }
        : items.some(item => item.error) || codeTaken ? { tone: 'block', text: L('text_foot_invalid', 'Fix the highlighted fields to save.') }
        : { tone: 'ready', text: L('text_foot_ready', '{name} will be added as a work site of {entity}, with an audit record.', { name: formData.locationName.trim(), entity: entityName(formData.entityCode) }) };
    const optional = <OptionalMark>{L('text_optional', '(optional)')}</OptionalMark>;
    const fieldProps = (key) => ({
        id: `location-master-${key}`, required: REQUIRED.has(key), label: REQUIRED.has(key) ? labels[key] : <>{labels[key]} {optional}</>,
        value: formData[key], onChange: event => handleChange(key, event.target.value), onBlur: () => handleBlur(key), error: errorOf(key),
    });
    const yes = L('text_applies', 'Applies');

    return (
        <KitDialog archetype="form" open onClose={close} labelledBy={TITLE_ID} busy={busy}>
            <DialogFrame
                titleId={TITLE_ID} icon={MapPin} hue={3}
                title={L('text_title', 'Add a work site')}
                subtitle={L('text_subtitle', 'Configure the work site, its address and geofence, time zone and statutory pack.')}
                headerExtra={<Pill tone="ok">{L('text_status_active', 'Active')}</Pill>}
                onClose={close} closeLabel={L('text_close', 'Close')} closeDisabled={busy}
                onSubmit={handleSubmit}
                status={status}
                actions={<>
                    <DialogButton onClick={close} disabled={busy}>{L('text_cancel', 'Cancel')}</DialogButton>
                    <DialogButton type="submit" variant="primary" intent="success" icon={CheckCircle2} busy={busy}>{L('text_save_location_master', 'Save Location Master')}</DialogButton>
                </>}
            >
                <DialogBody asideLabel={L('text_summary', 'Work site summary')} aside={
                    <FormProgressAside items={items}>
                        <FactList label={L('text_record', 'Record')} items={[
                            { id: 'code', label: L('text_location_code', 'Location Code'), value: formData.locationCode || L('text_code_pending', 'Generated from the state'), tone: formData.locationCode ? (codeTaken ? 'danger' : undefined) : 'muted' },
                            { id: 'pt', label: L('text_pt_state', 'Professional tax state'), value: formData.ptState ? display('stateCode') : L('text_follows_state', 'Follows the work-site state'), tone: formData.ptState ? undefined : 'muted' },
                            { id: 'lwf', label: L('text_lwf', 'Labour welfare fund'), value: formData.lwfApplicable ? yes : L('text_not_applicable', 'Does not apply') },
                            { id: 'esi', label: L('text_esi', 'ESI coverage'), value: formData.esiCovered ? yes : L('text_not_applicable', 'Does not apply') },
                        ]} />
                    </FormProgressAside>
                }>
                    <DialogSection id="location-master-sec-identity" step={1} done={done('identity')} title={L('text_sec_identity', 'Site and legal entity')}>
                        <DialogGrid columns={2}>
                            <GridFull><FilledField {...fieldProps('locationName')} hint={L('placeholder_eg_bangalore_electronic_city_plant_1', 'e.g. Bangalore Electronic City Plant 1')} /></GridFull>
                            <FilledField as="select" {...fieldProps('entityCode')}>
                                <option value="">{L('text_select_entity', '— Select Entity —')}</option>
                                {entities.status === 'loading' && <option value="" disabled>{L('text_entities_loading', 'Loading legal entities…')}</option>}
                                {entities.status === 'error' && <option value="" disabled>{entities.message || L('text_entities_failed', 'Legal entities could not be loaded.')}</option>}
                                {entities.status === 'ready' && entities.data.length === 0 && <option value="" disabled>{L('text_entities_empty', 'No legal entity exists yet. Create one first.')}</option>}
                                {entities.status === 'ready' && entities.data.map(entity => <option key={entity.id} value={entity.code}>{entity.legal_name || entity.code}</option>)}
                            </FilledField>
                            <FilledField as="select" {...fieldProps('locationType')}>
                                <option value="">{L('text_select', '— Select —')}</option>
                                <ReferenceOptions state={locationTypes} label={typeLabel} loadingText={L('text_location_types_loading', 'Loading location types…')} failedText={L('text_location_types_failed', 'Location types could not be loaded.')} emptyText={L('text_location_types_empty', 'No location types are configured.')} />
                            </FilledField>
                        </DialogGrid>
                    </DialogSection>
                    <DialogSection id="location-master-sec-address" step={2} done={done('address')} title={L('text_sec_address', 'Address and geofence')}>
                        <DialogGrid columns={2}>
                            <GridFull><FilledField as="textarea" rows={2} {...fieldProps('address')} hint={L('placeholder_full_address_of_the_work_site', 'Full address of the work site')} /></GridFull>
                            <FilledField as="select" {...fieldProps('stateCode')}>
                                <option value="">{L('text_select_state', '— Select State —')}</option>
                                <ReferenceOptions state={states} label={stateLabel} loadingText={L('text_states_loading', 'Loading states…')} failedText={L('text_states_failed', 'States could not be loaded.')} emptyText={L('text_states_empty', 'No states are configured.')} />
                            </FilledField>
                            <FilledField {...fieldProps('district')} hint={L('placeholder_eg_bangalore_urban', 'e.g. Bangalore Urban')} />
                            <FilledField {...fieldProps('geofencePoint')} hint={L('placeholder_128452_776602', '12.8452, 77.6602')} />
                            <FilledField {...fieldProps('geofenceRadiusM')} type="number" min={50} max={5000} onChange={event => handleChange('geofenceRadiusM', parseInt(event.target.value))} />
                        </DialogGrid>
                    </DialogSection>
                    <DialogSection id="location-master-sec-time" step={3} done={done('time')} title={L('text_sec_time', 'Time and statutory pack')}>
                        <DialogGrid columns={2}>
                            <FilledField as="select" {...fieldProps('timeZone')}>
                                {(TIME_ZONES.includes(formData.timeZone) ? TIME_ZONES : [formData.timeZone, ...TIME_ZONES]).map(zone => <option key={zone} value={zone}>{zone}</option>)}
                            </FilledField>
                            <FilledField as="select" {...fieldProps('weekStartDay')}>
                                {weekdays.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </FilledField>
                            <GridFull><FilledField {...fieldProps('factoryLicenceNo')} /></GridFull>
                        </DialogGrid>
                    </DialogSection>
                </DialogBody>
            </DialogFrame>
        </KitDialog>
    );
}
