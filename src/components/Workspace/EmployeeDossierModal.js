"use client";

import { useTranslation } from '@/context/I18nContext';
import React, { useState } from 'react';
import { User, Phone, Briefcase, CreditCard, Clock, FileText, Printer, Pencil, GitBranch, Globe2, IdCard } from 'lucide-react';
import { DialogBody, DialogButton, DialogFrame, KitDialog, PersonChip, Pill } from '@/components/ui/dialog-kit';
import styles from './DossierViewer.module.css';
import { downloadPrintableDocument } from '@/utils/exportUtils';
import CareerHistory, { fetchCareer, formatDay } from '@/components/People/CareerHistory';
import EmployeeMasterPanel from '@/components/People/EmployeeMasterPanel';
import OverflowTabs from '@/components/Common/OverflowTabs';
import DossierDocuments from './DossierDocuments';
import EmployeeMasterBadges from '@/components/People/EmployeeMasterBadges';
import { durationLabel, MOVEMENT_LABELS } from '@/lib/career';
import { useAuth } from '@/context/AuthContext';
import { BankPanel, ContactPanel, OverviewPanel, PlacementPanel } from './DossierPanels';
import { DossierLeaves } from './DossierLeaves';
import { DossierSummary } from './DossierSummary';

const NS = 'components.Workspace.EmployeeDossierModal';

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

/**
 * The employee dossier (viewer popup, 90% × 90%): who the person is in the header, the record's sections as tabs in
 * the band under it, one section at a time in the body, and Close / Print / Edit in the footer. Read-only: every value
 * comes from the loaded employee record or its own API (career, master data, leave, documents).
 */
export default function EmployeeDossierModal({ employee, onClose, onEdit, showToast, initialTab = 'overview' }) {
    const { t, locale } = useTranslation();
    const [activeTab, setActiveTab] = useState(initialTab); // overview, contact, placement, career, bank, master, leaves, docs
    const { isEntitled, tenantAccess } = useAuth();
    const showCareer = isEntitled ? isEntitled('people.records.career_history') : true;

    if (!employee) return null;

    // Database id when the employee is saved in the organisation's records; the employee code otherwise.
    const employeeRef = employee.details?.id || employee.dbId || employee.employeeCode || employee.id || null;
    const employeeDbId = employee.details?.id || employee.dbId || null;
    const notRecorded = t(`${NS}.text_not_recorded`, "Not recorded");
    const value = (...candidates) => {
        const found = candidates.find((candidate) => candidate !== undefined && candidate !== null && String(candidate).trim() !== '');
        return found === undefined ? notRecorded : String(found);
    };

    const handlePrint = async () => {
        const details = employee.details || {};
        const meta = employee.metadata || details.metadata || {};
        const profile = Object.fromEntries(Object.entries({
            'Employee code': value(employee.employeeCode, details.employeeCode, employee.id),
            'Full name': value(employee.name),
            'Designation': value(employee.role, employee.designation, details.designation),
            'Department': value(employee.dept, employee.department, details.department),
            'Location': value(employee.location, details.location),
            'Status': value(employee.status, details.status),
            'Work email': value(employee.email, employee.workEmail, details.workEmail),
            'Joining date': value(employee.joiningDate, details.joiningDate, meta.joiningDate),
            'Reporting manager': value(employee.manager),
            'Worker class': value(employee.band, details.category),
        }).map(([key, text]) => [key, escapeHtml(text)]));
        const career = employeeRef && showCareer ? await fetchCareer(employeeRef) : null;
        const stints = career && career.ok ? [...career.data.view.stints].reverse() : [];
        const rows = stints.length
            ? stints.map((stint) => [
                formatDay(stint.effectiveFrom),
                stint.current ? 'Present' : formatDay(stint.endsOn),
                (stint.companyPath.length ? stint.companyPath : [notRecorded]).join(' › '),
                [stint.designation, stint.grade].filter(Boolean).join(' · ') || notRecorded,
                [stint.department, stint.location].filter(Boolean).join(' · ') || notRecorded,
                MOVEMENT_LABELS[stint.movementType] || stint.movementType,
            ].map(escapeHtml))
            : [[escapeHtml(career && !career.ok ? career.message : 'No job history recorded'), '', '', '', '', '']];
        if (career && career.ok) {
            const currentPosition = career.data.view.stints[career.data.view.stints.length - 1];
            if (currentPosition?.managerName) profile['Reporting manager'] = escapeHtml(currentPosition.managerName);
            if (currentPosition?.companyPath?.length) profile['Company'] = escapeHtml(currentPosition.companyPath.join(' › '));
            profile['Time in the group'] = escapeHtml(durationLabel(career.data.view.totals.months));
            if (career.data.employee.exitedOn) profile['Left the group'] = escapeHtml(formatDay(career.data.employee.exitedOn));
        }
        downloadPrintableDocument(escapeHtml(`Employee dossier: ${employee.name || ''} (${employee.employeeCode || employee.id || ''})`), profile,
            ['From', 'To', 'Company', 'Designation / grade', 'Department · location', 'Move'], rows,
            { organisation: tenantAccess?.tenant?.name });
    };

    const tabs = [
        { id: 'overview', icon: User, label: t(`${NS}.text_overview_identity`, "Overview & Identity") },
        { id: 'contact', icon: Phone, label: t(`${NS}.text_contact_address`, "Contact & Address") },
        { id: 'placement', icon: Briefcase, label: t(`${NS}.text_job_hierarchy`, "Job & Hierarchy") },
        ...(showCareer ? [{ id: 'career', icon: GitBranch, label: t(`${NS}.text_career_history`, "Career history") }] : []),
        { id: 'bank', icon: CreditCard, label: t(`${NS}.text_bank_compensation`, "Bank & Compensation") },
        { id: 'master', icon: Globe2, label: t("components.People.EmployeeMaster.tab") },
        { id: 'leaves', icon: Clock, label: t(`${NS}.text_leaves_balances`, "Leaves & Balances") },
        { id: 'docs', icon: FileText, label: t(`${NS}.text_compliance_vault`, "Compliance & Vault") },
    ];
    const edit = () => { onClose(); onEdit(employee); };
    const code = employee.employeeCode || employee.details?.employeeCode || employee.id;
    const status = employee.status || employee.details?.status || null;

    return (
        <KitDialog archetype="viewer" open onClose={onClose} labelledBy="dossier-title">
            <DialogFrame as="div" titleId="dossier-title" icon={IdCard} hue={2} title={t(`${NS}.text_dossier_title`, "Employee dossier")}
                subtitle={t(`${NS}.text_dossier_subtitle`, "The employee's record, one section at a time.")}
                headerExtra={(
                    <span className={styles.headExtra}>
                        <PersonChip label={t(`${NS}.text_employee`, "Employee")} name={employee.name || null} missingText={notRecorded} locale={locale} hue={2}
                            meta={[code, employee.role || employee.designation || null, employee.dept || employee.department || null]} />
                        {status ? <Pill tone={String(status).toLowerCase() === 'active' ? 'ok' : 'neutral'}>{status}</Pill> : null}
                        <EmployeeMasterBadges employeeRef={employeeRef} />
                    </span>
                )}
                progress={(
                    <OverflowTabs className={styles.tabs} aria-label={t(`${NS}.aria_profile_sections`, "Profile sections")}>
                        {tabs.map((tab) => {
                            const Icon = tab.icon;
                            return (
                                <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}>
                                    <Icon size={16} aria-hidden="true" />{tab.label}
                                </button>
                            );
                        })}
                    </OverflowTabs>
                )}
                onClose={onClose} closeLabel={t(`${NS}.aria-label_close_dossier`, "Close dossier")}
                status={{ tone: 'idle', text: t(`${NS}.text_dossier_foot`, "Read-only. Print gives a dossier with the job history; Edit opens the employee's profile.") }}
                actions={(
                    <>
                        <DialogButton onClick={onClose}>{t(`${NS}.text_close`, "Close")}</DialogButton>
                        <DialogButton icon={Printer} onClick={handlePrint}>{t(`${NS}.text_print_dossier`, "Print Dossier")}</DialogButton>
                        {onEdit && <DialogButton variant="primary" icon={Pencil} onClick={edit}>{t(`${NS}.text_edit_employee_profile`, "Edit Employee Profile")}</DialogButton>}
                    </>
                )}>
                <DialogBody asideLabel={t(`${NS}.text_at_a_glance`, "At a glance")} aside={<DossierSummary employee={employee} t={t} locale={locale} onPrint={handlePrint} onEdit={onEdit ? edit : undefined} />}>
                    {activeTab === 'overview' && <OverviewPanel employee={employee} t={t} />}
                    {activeTab === 'contact' && <ContactPanel employee={employee} t={t} />}
                    {activeTab === 'placement' && <PlacementPanel employee={employee} t={t} />}
                    {showCareer && activeTab === 'career' && <CareerHistory employeeRef={employeeRef} />}
                    {activeTab === 'bank' && <BankPanel employee={employee} t={t} locale={locale} />}
                    {activeTab === 'master' && <EmployeeMasterPanel employeeRef={employeeRef} onToast={showToast} />}
                    {activeTab === 'leaves' && <DossierLeaves employee={employee} employeeId={employeeDbId} t={t} locale={locale} />}
                    {activeTab === 'docs' && <DossierDocuments employeeRef={employeeRef} />}
                </DialogBody>
            </DialogFrame>
        </KitDialog>
    );
}
