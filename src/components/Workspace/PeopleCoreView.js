"use client";
import {useTranslation} from '@/context/I18nContext';
import DocumentsWorkspace from '@/modules/documents/DocumentsWorkspace';

import NextImage from 'next/image';
import Dialog from '@mui/material/Dialog';


import React, { useMemo, useState, useEffect } from 'react';
import {
    Users, Eye, Network, FileText, History, Layers, ShieldCheck,
    Search, Plus, Filter, Download, ArrowUpRight, CheckCircle2, AlertCircle,
    Building2, MapPin, UploadCloud, Edit, UserCog
} from 'lucide-react';
import styles from './PeopleCoreView.module.css';
import { FilledField } from '@/components/Common/FilledField';
import { useHRMS } from '@/context/HRMSContext';
import { useAuth } from '@/context/AuthContext';
import { launchAction } from '@/lib/action-launcher';
import { getWorkbookRowsForModule, recordCellValue } from '@/lib/demo-workbook-adapter.mjs';
import EmployeeCreationWizard from './EmployeeCreationWizard';
import EmployeeDossierModal from './EmployeeDossierModal';
import { fetchAllPeople } from '@/lib/http/people-pages';
import { useEmployeeOpenRequests } from './useComplianceAlerts';
import GroupStructurePanel from '@/components/People/GroupStructurePanel';
import BulkOnboardingModal from './BulkOnboardingModal';
import { picklistOptions } from './onboarding/picklistOptions';
import LegalEntityModal from './LegalEntityModal';
import LocationMasterModal from './LocationMasterModal';
import ReassignManagerDrawer from './ReassignManagerDrawer';
import OrgChartView from './OrgChartView';
import { downloadCSV } from '@/utils/exportUtils';
import TablePagination from '../Common/TablePagination';
import OverflowTabs from '../Common/OverflowTabs';
import KpiFigure from '../Common/KpiFigure';
import GlassKpiIcon from '../Common/GlassKpiIcon';
import { kpiFigureFor, kpiSplit } from '../Common/kpi-figure';
import { avatarDataUri } from "@/lib/avatar";
import { NavPageTitle } from '@/lib/nav-page-title';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination';
import CoreHrWorkspace from '@/modules/core-hr/CoreHrWorkspace';

const PeopleCoreView = ({ onNavigate, onSelectConsole, activeSubFeature }) => {
    const { isEntitled, tenantAccess } = useAuth();
  const { t } = useTranslation();
    const {t: translateText}=useTranslation();

    const {
        positions = [], documents = [], auditLogs = [], showToast, employees = [], addEmployee,
        recognitionAwards = [], grantRecognitionAward,
        sanctionedQuotas = [], calculateDepartmentCapacity,
    } = useHRMS() || {};
    const [activeSection, setActiveSection] = useState(() => {
        if (activeSubFeature === 'person_record') return 'directory';
        if (activeSubFeature === 'governance_hub') return 'overview';
        return 'directory';
    });

    // The deep-linked sub-feature picks the section; adjusted during render when it changes.
    const [seenSubFeature, setSeenSubFeature] = useState(activeSubFeature);
    if (activeSubFeature !== seenSubFeature) {
        setSeenSubFeature(activeSubFeature);
        if (activeSubFeature) {
        if (activeSubFeature === 'legal_entity' || activeSubFeature === 'entities') {
            setActiveSection('entities');
        } else if (activeSubFeature === 'location_master' || activeSubFeature === 'locations') {
            setActiveSection('locations');
        } else if (activeSubFeature === 'position_register' || activeSubFeature === 'positions' || activeSubFeature === 'sanctioned_strength') {
            setActiveSection('positions');
        } else if (activeSubFeature === 'document_vault' || activeSubFeature === 'documents') {
            setActiveSection('documents');
        } else if (activeSubFeature === 'orgchart' || activeSubFeature === 'org_chart') {
            setActiveSection('orgchart');
        } else if (activeSubFeature === 'person_record') {
            setActiveSection('directory'); // Dedicated Employee Record Screen
        } else if (activeSubFeature === 'core_people' || activeSubFeature === 'people_core') {
            setActiveSection('directory'); // Employee Directory is the first and default tab
        } else if (activeSubFeature === 'directory' || activeSubFeature === 'assignment_admin') {
            setActiveSection('directory');
        } else if (activeSubFeature === 'star_employees') {
            setActiveSection('star_employees');
        }
        }
    }
    const [searchQuery, setSearchQuery] = useState('');
    const [reassignTarget, setReassignTarget] = useState(null);
    const [managerOverrides, setManagerOverrides] = useState({});

    // Modal Visibility States
    const [isWizardOpen, setIsWizardOpen] = useState(false);
    const [wizardMode, setWizardMode] = useState('create');
    const [editingEmployee, setEditingEmployee] = useState(null);
    const [selectedDossierEmployee, setSelectedDossierEmployee] = useState(null);
    const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
    const [isEntityModalOpen, setIsEntityModalOpen] = useState(false);
    const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);

    // Dynamic UI Master Datasets (Client-side state with local persistence)
    const [customEmployees, setCustomEmployees] = useState(() => {
        if (typeof window !== 'undefined') {
            try {
                const stored = localStorage.getItem('nucleus_custom_employees');
                // Records the server already holds are read from the API, never from this browser copy
                // (an older save path cached them here and showed them twice).
                if (stored) {
                    const local = JSON.parse(stored).filter((entry) => entry && !entry.persisted && !entry.dbId);
                    localStorage.setItem('nucleus_custom_employees', JSON.stringify(local));
                    return local;
                }
            } catch (_) {}
        }
        return [];
    });

    // Live Database Ingestion for Nucleus
    const [directoryLoaded, setDirectoryLoaded] = useState(false);
    // A refused or failed directory read must never render as "0 employees": the KPIs show "Not available" instead.
    const [directoryFailed, setDirectoryFailed] = useState(false);
    useEffect(() => {
        let active = true;
        async function fetchDbEmployees() {
            try {
                // Every page of the directory (the API caps a page at 100), so no employee is left out.
                const result = await fetchAllPeople();
                if (!result.ok) { if (active) setDirectoryFailed(true); return; }
                const rows = result.rows;
                if (active && rows.length > 0) {
                    const dbPeople = rows.map(item => ({
                        id: item.employeeCode || item.id,
                        name: `${item.firstName || ''} ${item.lastName || ''}`.trim() || 'Employee',
                        role: item.designationName || item.designation || '',
                        dept: item.departmentName || item.department || '',
                        manager: item.managerName || item.manager || '',
                        location: item.locationName || item.location || '',
                        joiningDate: item.joiningDate || null,
                        status: item.status || 'active',
                        servingNotice: item.servingNotice === true,
                        band: item.category || '',
                        details: item
                    }));
                    setCustomEmployees(prev => {
                        const map = new Map();
                        // 1. Keep local cached items
                        prev.forEach(p => map.set(p.id, p));
                        // 2. Merge authoritative database records
                        dbPeople.forEach(p => map.set(p.id, { ...map.get(p.id), ...p }));
                        const merged = Array.from(map.values());
                        if (typeof window !== 'undefined') {
                            try {
                                localStorage.setItem('nucleus_custom_employees', JSON.stringify(merged));
                            } catch (_) {}
                        }
                        return merged;
                    });
                }
            } catch {
                // The directory shows its own empty/error state; the KPIs show "Not available".
                if (active) setDirectoryFailed(true);
            } finally {
                if (active) setDirectoryLoaded(true);
            }
        }
        fetchDbEmployees();
        return () => { active = false; };
    }, []);
    // Compliance alerts (banner Review, notification centre) open one employee at the section they concern.
    const [pendingOpen, setPendingOpen] = useState(null);
    const [dossierTab, setDossierTab] = useState('overview');
    useEmployeeOpenRequests(setPendingOpen);
    useEffect(() => {
        if (!pendingOpen || !directoryLoaded) return;
        const tab = pendingOpen.section === 'documents' ? 'docs' : 'master';
        const match = customEmployees.find((emp) => emp.details?.id === pendingOpen.employeeId || emp.dbId === pendingOpen.employeeId);
        if (match) {
            setDossierTab(tab);
            setSelectedDossierEmployee(match);
            setPendingOpen(null);
            return;
        }
        // Not in the first directory page: load the one record.
        let active = true;
        fetch(`/api/v1/people/${encodeURIComponent(pendingOpen.employeeId)}`, { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => {
                if (!active) return;
                const item = json?.data?.attributes ?? json?.data ?? null;
                if (item && item.id) {
                    setDossierTab(tab);
                    setSelectedDossierEmployee({
                        id: item.employeeCode || item.id,
                        name: `${item.firstName || ''} ${item.lastName || ''}`.trim() || item.employeeCode || '',
                        role: item.designationName || item.designation || '',
                        dept: item.departmentName || item.department || '',
                        manager: item.managerName || item.manager || '',
                        location: item.locationName || item.location || '',
                        joiningDate: item.joiningDate || null,
                        status: item.status || 'active',
                        band: item.category || '',
                        details: item,
                    });
                } else {
                    showToast?.(t('components.Workspace.PeopleCoreView.text_open_failed_title', 'Employee not available'), t('components.Workspace.PeopleCoreView.text_open_failed_body', 'This employee record could not be opened. It may be outside your access.'), 'error');
                }
                setPendingOpen(null);
            })
            .catch(() => { if (active) setPendingOpen(null); });
        return () => { active = false; };
    }, [pendingOpen, directoryLoaded, customEmployees, showToast, t]);

    // Legal entities and locations come from the organisation's own records. The sample rows are
    // shown only to organisations with Administration › Sample data switched on.
    const SAMPLE_ENTITIES = [
        { entityCode: 'ENT-NUC', registeredName: 'Nucleus HR Solutions India Pvt Ltd', entityType: 'Private Limited', cinLlpin: 'U72900KA2024PTC123456', entityPan: 'AAACN1234F', tan: 'BLRN12345E', status: 'Active', effectiveFrom: '2024-04-01' },
        { entityCode: 'ENT-GLB', registeredName: 'Nucleus Global Holdings Inc', entityType: 'Public Limited', cinLlpin: 'U72900DL2022PLC998877', entityPan: 'BBBCN9988G', tan: 'DELN99887F', status: 'Active', effectiveFrom: '2022-01-15' }
    ];
    const SAMPLE_LOCATIONS = [
        { locationCode: 'LOC-BLR-01', locationName: 'Bangalore Electronic City Plant 1', entityCode: 'ENT-NUC', locationType: 'Plant', stateCode: 'KA', timeZone: 'Asia/Kolkata', status: 'Active' },
        { locationCode: 'LOC-MUM-01', locationName: 'Mumbai BKC Corporate HQ', entityCode: 'ENT-NUC', locationType: 'Corporate Office', stateCode: 'MH', timeZone: 'Asia/Kolkata', status: 'Active' },
        { locationCode: 'LOC-DEL-01', locationName: 'Delhi Logistics & Warehouse Hub', entityCode: 'ENT-GLB', locationType: 'Warehouse', stateCode: 'DL', timeZone: 'Asia/Kolkata', status: 'Active' }
    ];
    const showSampleData = isEntitled('administration.sample_data') && Boolean(tenantAccess);
    const [savedEntities, setEntitiesList] = useState([]);
    const [savedLocations, setLocationsList] = useState([]);
    const [orgEntities, setOrgEntities] = useState([]);
    const [orgLocations, setOrgLocations] = useState([]);
    useEffect(() => {
        let active = true;
        fetch('/api/v1/people/directory', { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => {
                if (!active || !json?.data) return;
                setOrgEntities((json.data.legalEntities ?? []).map((row) => ({
                    entityCode: row.code, registeredName: row.legal_name, entityType: '', cinLlpin: '', entityPan: '', tan: '',
                    status: row.status === 'active' ? 'Active' : row.status, effectiveFrom: '',
                })));
                setOrgLocations((json.data.locations ?? []).map((row) => ({
                    locationCode: row.code, locationName: row.name, entityCode: '', locationType: row.establishment_type ?? '',
                    stateCode: row.state ?? '', timeZone: '', status: 'Active',
                })));
            })
            .catch(() => {});
        return () => { active = false; };
    }, []);
    const entitiesList = [...savedEntities, ...orgEntities, ...(showSampleData ? SAMPLE_ENTITIES : [])];
    const locationsList = [...savedLocations, ...orgLocations, ...(showSampleData ? SAMPLE_LOCATIONS : [])];

    // Demo employees from the sample workbook; the server sends an empty workbook unless the
    // organisation has sample data switched on.
    const workbookEmployees = useMemo(() => getWorkbookRowsForModule('person_record').map((record) => ({
        id: record.source['Employee code'],
        name: record.source['Full name'],
        role: recordCellValue(record, 'Position'),
        dept: recordCellValue(record, 'Department'),
        manager: record.source['Manager name'] || '',
        location: recordCellValue(record, 'Location'),
        status: recordCellValue(record, 'Status'),
        band: record.source['Worker class'] || '',
    })), []);

    // Deduplicate workbook entries against custom/database employees and sort alphabetically by name
    const directoryEmployees = useMemo(() => {
        const customIds = new Set(customEmployees.map(e => e.id));
        // Sample-workbook people have no database record (their dossier, documents and master would all be empty):
        // once the organisation's own directory has loaded, only its real employees are listed.
        const hasDatabaseDirectory = directoryLoaded && !directoryFailed && customEmployees.some((e) => e.details?.id);
        const workbookUnique = (hasDatabaseDirectory ? [] : workbookEmployees)
            .filter(e => !customIds.has(e.id))
            .map(employee => ({
                ...employee,
                manager: managerOverrides[employee.id] || employee.manager
            }));
        const combined = [...customEmployees, ...workbookUnique];
        return combined.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
    }, [customEmployees, workbookEmployees, managerOverrides, directoryLoaded, directoryFailed]);
    // Manager choices: employees read from the people API (they carry the database id the PATCH needs).
    const managerOptions = useMemo(() => directoryEmployees.filter((employee) => employee.details?.id), [directoryEmployees]);

    const [directoryPage, setDirectoryPage] = useState(1);
    const [directoryPageSize, setDirectoryPageSize] = useState(DEFAULT_PAGE_SIZE);
    const [sortColumn, setSortColumn] = useState('name');
    const [sortAsc, setSortAsc] = useState(true);

    const filteredEmployees = useMemo(() => {
        const q = searchQuery.toLowerCase().trim();
        return directoryEmployees.filter(emp =>
            !q ||
            (emp.name && emp.name.toLowerCase().includes(q)) ||
            (emp.dept && emp.dept.toLowerCase().includes(q)) ||
            (emp.role && emp.role.toLowerCase().includes(q)) ||
            (emp.id && String(emp.id).toLowerCase().includes(q)) ||
            (emp.location && emp.location.toLowerCase().includes(q))
        );
    }, [directoryEmployees, searchQuery]);

    const sortedEmployees = useMemo(() => {
        return [...filteredEmployees].sort((a, b) => {
            const valA = String(a[sortColumn] || '').toLowerCase();
            const valB = String(b[sortColumn] || '').toLowerCase();
            return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
        });
    }, [filteredEmployees, sortColumn, sortAsc]);

    const paginatedEmployees = useMemo(() => {
        const start = (directoryPage - 1) * directoryPageSize;
        return sortedEmployees.slice(start, start + directoryPageSize);
    }, [sortedEmployees, directoryPage, directoryPageSize]);

    // Export Handlers
    const exportDirectoryCSV = () => {
        const headers = ['Employee Code', 'Full Name', 'Position / Role', 'Department', 'Reporting Manager', 'Location', 'Status', 'Worker Class'];
        const rows = directoryEmployees.map(emp => [emp.id, emp.name, emp.role, emp.dept, emp.manager, emp.location, emp.status, emp.band]);
        downloadCSV('nucleus_employee_directory.csv', headers, rows);
        showToast('Export Complete', 'Employee Directory CSV downloaded.', 'success');
    };

    const exportEntitiesCSV = () => {
        const headers = ['Entity Code', 'Registered Name', 'Entity Type', 'CIN / LLPIN', 'PAN', 'TAN', 'Status', 'Effective From'];
        const rows = entitiesList.map(e => [e.entityCode, e.registeredName, e.entityType, e.cinLlpin, e.entityPan, e.tan, e.status, e.effectiveFrom]);
        downloadCSV('nucleus_legal_entities.csv', headers, rows);
        showToast('Export Complete', 'Legal Entities CSV downloaded.', 'success');
    };

    const exportLocationsCSV = () => {
        const headers = ['Location Code', 'Location Name', 'Legal Entity', 'Location Type', 'State', 'Time Zone', 'Status'];
        const rows = locationsList.map(l => [l.locationCode, l.locationName, l.entityCode, l.locationType, l.stateCode, l.timeZone, l.status]);
        downloadCSV('nucleus_locations_master.csv', headers, rows);
        showToast('Export Complete', 'Locations Master CSV downloaded.', 'success');
    };

    const exportPositionsCSV = () => {
        const headers = ['Position Code', 'Position Title', 'Department', 'Open Slots', 'Filled', 'Budget', 'Status'];
        const rows = (positions || []).map(p => [p.id, p.title, p.dept, p.openSlots, p.filled, p.budget, p.status]);
        downloadCSV('nucleus_positions_register.csv', headers, rows);
        showToast('Export Complete', 'Positions CSV downloaded.', 'success');
    };

    const exportDocumentsCSV = () => {
        const headers = ['Document Title', 'Category', 'Verification Status', 'Expiry Date', 'Access Scope'];
        const rows = (documents || []).map(d => [d.title, d.type, d.ocrStatus, d.expiry, 'HR Only']);
        downloadCSV('nucleus_document_vault.csv', headers, rows);
        showToast('Export Complete', 'Document Vault CSV downloaded.', 'success');
    };

    if (activeSubFeature === 'employee_flags') return <CoreHrWorkspace tab="people_core" activeSubFeature={activeSubFeature} />;

    return (
        <div className={styles.container}>
            {/* Header */}
            <div className={styles.headerRow}>
                <div className={styles.titleBlock}>
                    <h2><NavPageTitle fallback={t("components.Workspace.PeopleCoreView.PeopleCoreView_text_1", "People Core")} /></h2>
                    <p>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_2", "Every employee record, the organisation structure, positions and documents in one place.")}</p>
                </div>
                <div className={styles.headerActions}>
                    {(onNavigate || onSelectConsole) && (
                        <button
                            className={`${styles.btnSecondary} ${styles.btnSecondaryDynDisplayAlignItems}`}
                            onClick={() => {
                                if (onSelectConsole) onSelectConsole('S2');
                                if (onNavigate) onNavigate('dashboard', 'dashboard', 's2');
                            }}
                            title={t("components.Workspace.PeopleCoreView.PeopleCoreView_title_3", "Open HR Operations Console Dashboard")}
                        >
                            <ShieldCheck size={15} />{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_4", " HR Operations Console ↗")}</button>
                    )}
                    <button className={styles.btnSecondary} onClick={() => setIsBulkImportOpen(true)} title={t("components.Workspace.PeopleCoreView.title_bulk_employee_import_template_download", "Bulk employee import & template download")}>
                        <UploadCloud size={16} />  {t("components.Workspace.PeopleCoreView.text_bulk_onboarding", "Bulk Onboarding")}
                    </button>
                    <button className={styles.btnSecondary} onClick={exportDirectoryCSV} title={t("components.Workspace.PeopleCoreView.title_export_directory_to_csv", "Export directory to CSV")}>
                        <Download size={16} />  {t("components.Workspace.PeopleCoreView.text_export_csv", "Export CSV")}
                    </button>
                    <button className={styles.btnPrimary} onClick={() => setIsWizardOpen(true)} title={t("components.Workspace.PeopleCoreView.title_add_employee_wizard_117_fields", "Add employee wizard (117 fields)")}>
                        <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_add_employee", "Add Employee")}
                    </button>
                </div>
            </div>

            {/* Sub-Navigation Tabs */}
            <OverflowTabs className={styles.tabNav} aria-label={t("components.Workspace.PeopleCoreView.text_employee_directory", "Employee Directory")}>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'directory'}
                    className={`${styles.tabBtn} ${activeSection === 'directory' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('directory')}
                >
                    <Users size={16} />  {t("components.Workspace.PeopleCoreView.text_employee_directory", "Employee Directory")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'overview'}
                    className={`${styles.tabBtn} ${activeSection === 'overview' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('overview')}
                >
                    <ShieldCheck size={16} />  {t("components.Workspace.PeopleCoreView.text_governance_hub", "Governance Hub")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'entities'}
                    className={`${styles.tabBtn} ${activeSection === 'entities' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('entities')}
                >
                    <Building2 size={16} />  {t("components.Workspace.PeopleCoreView.text_legal_entities", "Legal Entities")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'locations'}
                    className={`${styles.tabBtn} ${activeSection === 'locations' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('locations')}
                >
                    <MapPin size={16} />  {t("components.Workspace.PeopleCoreView.text_locations", "Locations")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'orgchart'}
                    className={`${styles.tabBtn} ${activeSection === 'orgchart' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('orgchart')}
                >
                    <Network size={16} />  {t("components.Workspace.PeopleCoreView.text_org_chart", "Org Chart")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'positions'}
                    className={`${styles.tabBtn} ${activeSection === 'positions' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('positions')}
                >
                    <Layers size={16} />  {t("components.Workspace.PeopleCoreView.text_positions", "Positions")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'star_employees'}
                    className={`${styles.tabBtn} ${activeSection === 'star_employees' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('star_employees')}
                >
                    
                    {t("components.Workspace.PeopleCoreView.text_star_employees", "⭐ Star Employees")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'manpower'}
                    className={`${styles.tabBtn} ${activeSection === 'manpower' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('manpower')}
                >
                    <Users size={16} />  {t("components.Workspace.PeopleCoreView.text_manpower", "Manpower")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'documents'}
                    className={`${styles.tabBtn} ${activeSection === 'documents' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('documents')}
                >
                    <FileText size={16} />  {t("components.Workspace.PeopleCoreView.text_documents", "Documents")}
                </button>
                <button
                    type="button" role="tab" aria-selected={activeSection === 'audit'}
                    className={`${styles.tabBtn} ${activeSection === 'audit' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('audit')}
                >
                    <History size={16} />  {t("components.Workspace.PeopleCoreView.text_audit_trail", "Audit Trail")}
                </button>
            </OverflowTabs>

            {/* Metrics Row: every figure is computed from the organisation's employee records. */}
            {(() => {
                const shown = (n) => (directoryLoaded && !directoryFailed ? new Intl.NumberFormat(undefined).format(n) : t("common.not_available", "Not available"));
                const status = (e) => String(e.status || '').toLowerCase();
                const since = Date.now() - 30 * 86_400_000;
                const activeRows = directoryEmployees.filter((e) => status(e) === 'active');
                const byBand = new Map();
                activeRows.forEach((e) => { if (e.band) byBand.set(e.band, (byBand.get(e.band) ?? 0) + 1); });
                const onNotice = directoryEmployees.filter((e) => e.servingNotice === true || /notice/.test(status(e))).length;
                const departments = new Set(directoryEmployees.map((e) => e.dept).filter(Boolean)).size;
                const figures = {
                    active: byBand.size >= 2 ? kpiSplit(byBand) : kpiFigureFor({ value: activeRows.length, glyph: 'person' }),
                    joined: kpiFigureFor({ value: directoryEmployees.filter((e) => e.joiningDate && Date.parse(e.joiningDate) >= since).length, of: activeRows.length || null, glyph: 'person' }),
                    notice: kpiFigureFor({ value: onNotice, of: activeRows.length || null, glyph: 'person' }),
                    departments: kpiFigureFor({ value: departments, glyph: 'desk' }),
                };
                const metrics = [
                    { key: 'active', hue: 1, value: directoryEmployees.filter((e) => status(e) === 'active').length, label: t('components.Workspace.PeopleCoreView.kpi_active', 'Active employees') },
                    { key: 'joined', hue: 3, value: directoryEmployees.filter((e) => e.joiningDate && Date.parse(e.joiningDate) >= since).length, label: t('components.Workspace.PeopleCoreView.kpi_joined', 'Joined in the last 30 days') },
                    { key: 'notice', hue: 5, value: onNotice, label: t('components.Workspace.PeopleCoreView.kpi_notice', 'Serving notice') },
                    { key: 'departments', hue: 7, value: new Set(directoryEmployees.map((e) => e.dept).filter(Boolean)).size, label: t('components.Workspace.PeopleCoreView.kpi_departments', 'Departments') },
                ];
                return (
                    <div className={styles.statsGrid} aria-busy={!directoryLoaded}>
                        {metrics.map(({ key, hue, value, label }) => (
                            <div key={key} className={`${styles.statCard} ${styles.statCardGlass}`}>
                                <div className={styles.statBody}>
                                    <div className={styles.statHead}>
                                        <div className={styles.statValue} data-unavailable={directoryLoaded && !directoryFailed ? undefined : 'true'}>{shown(value)}</div>
                                        <GlassKpiIcon metricKey={key} />
                                    </div>
                                    <div className={styles.statLabel}>{label}</div>
                                    {directoryLoaded && !directoryFailed && <span className={styles.statFigure}><KpiFigure figure={figures[key]} hue={hue} /></span>}
                                </div>
                            </div>
                        ))}
                    </div>
                );
            })()}

            {/* Section 0: People Core Governance Hub Overview */}
            {activeSection === 'overview' && (
                <div className={styles.dynDisplayFlexDirection}>
                    <div className={styles.dynBackgroundBorder}>
                        <h3 className={styles.dynMarginFontSize}>
                            <Building2 size={20} className={styles.dynColor} />  {t("components.Workspace.PeopleCoreView.text_people_core_enterprise_governance_overvi", "People Core & Enterprise Governance Overview")}
                        </h3>
                        <p className={styles.dynMarginFontSize2}>
                            
                            {t("components.Workspace.PeopleCoreView.text_central_organizational_architecture_corp", "Central organizational architecture, corporate legal entity registration, manufacturing plant work sites, position registries, and headcount quotas for Nucleus HR Solutions.")}
                        </p>
                    </div>

                    <div className={styles.dynDisplayGridTemplateColumns}>
                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('directory')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight}>
                                        <Users size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_employee_master_records", "Employee Master Records")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_inspect_active_staff_open_full_360_dossi", "Inspect active staff, open full 360 dossiers, edit placements, and configure statutory numbers.")}
                            </p>
                        </div>

                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('entities')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight2}>
                                        <Building2 size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_legal_entities_scr-001", "Legal Entities (SCR-001)")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_registered_corporate_legal_entities_cin_", "Registered corporate legal entities, CIN, PAN, TAN, and statutory enterprise registrations.")}
                            </p>
                        </div>

                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('locations')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight3}>
                                        <MapPin size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_plants_locations_scr-002", "Plants & Locations (SCR-002)")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_plant_facilities_corporate_offices_facto", "Plant facilities, corporate offices, factory act time zones, and geo-scoped boundaries.")}
                            </p>
                        </div>

                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('orgchart')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight4}>
                                        <Network size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_organization_tree_chart_scr-014", "Organization Tree Chart (SCR-014)")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_smart_advanced_hierarchical_tree_visuali", "Smart, advanced hierarchical tree visualization with reporting chains and branch expansion.")}
                            </p>
                        </div>

                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('positions')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight5}>
                                        <Layers size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_position_register_scr-012", "Position Register (SCR-012)")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_position_slots_vacancy_tracking_and_repl", "Position slots, vacancy tracking, and replacement requisition against vacated position codes.")}
                            </p>
                        </div>

                        <div className={styles.dynBackgroundBorder2} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('manpower')}>
                            <div className={styles.dynDisplayAlignItems}>
                                <div className={styles.dynDisplayAlignItems2}>
                                    <div className={styles.dynWidthHeight6}>
                                        <Users size={18} />
                                    </div>
                                    <h4 className={styles.dynMarginFontSize3}>{t("components.Workspace.PeopleCoreView.text_approved_manpower_scr-013", "Approved Manpower (SCR-013)")}</h4>
                                </div>
                                <ArrowUpRight size={16} className={styles.dynColor2} />
                            </div>
                            <p className={styles.dynMarginFontSize4}>
                                
                                {t("components.Workspace.PeopleCoreView.text_department-wise_sanctioned_strength_and_", "Department-wise sanctioned strength and manpower caps.")}
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {/* Section 1: Employee Directory */}
            {activeSection === 'directory' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <div>
                            <h3>{t("components.Workspace.PeopleCoreView.text_employee_master_directory_scr-011", "Employee directory")}</h3>
                            <p className={styles.dynFontSizeColor}>
                                
                                {t("components.Workspace.PeopleCoreView.text_full_employee_records_roster_with_360_do", "Search, view and update every employee record.")}
                            </p>
                        </div>
                        <div className={styles.directoryTools}>
                            <FilledField
                                id="people-directory-search"
                                type="search"
                                compact
                                className={styles.searchField}
                                label={t("components.Workspace.PeopleCoreView.aria_search_directory", "Search employees")}
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                endAdornment={<Search size={16} aria-hidden="true" />}
                            />
                            {/* Export and Add employee live once, in the page header above. */}
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={`${styles.table} ${styles.dirTable}`}>
                            <thead>
                                <tr>
                                    <th onClick={() => { if (sortColumn === 'name') setSortAsc(!sortAsc); else { setSortColumn('name'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_21", "Employee")} {sortColumn === 'name' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'id') setSortAsc(!sortAsc); else { setSortColumn('id'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_22", "ID / Band")} {sortColumn === 'id' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'dept') setSortAsc(!sortAsc); else { setSortColumn('dept'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_23", "Department")} {sortColumn === 'dept' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'manager') setSortAsc(!sortAsc); else { setSortColumn('manager'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_24", "Reporting Manager")} {sortColumn === 'manager' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'location') setSortAsc(!sortAsc); else { setSortColumn('location'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_25", "Location")} {sortColumn === 'location' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'status') setSortAsc(!sortAsc); else { setSortColumn('status'); setSortAsc(true); } }} className={styles.dynCursorUserSelect}>
                                        {t("components.Workspace.PeopleCoreView.PeopleCoreView_text_26", "Status")} {sortColumn === 'status' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_actions", "Actions")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paginatedEmployees.map((emp) => (
                                    <tr key={emp.id}>
                                        <td>
                                            <div className={styles.employeeCell}>
                                                <NextImage
                                                    unoptimized
                                                    width={32}
                                                    height={32}
                                                    src={`${avatarDataUri(emp.name)}`}
                                                    className={styles.avatar}
                                                    alt={emp.name}
                                                />
                                                <div className={styles.cellStack}>
                                                    <strong className={styles.cellText} title={emp.name}>{emp.name}</strong>
                                                    <span className={`${styles.cellText} ${styles.cellSub}`} title={emp.role}>{emp.role}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div><strong>{emp.id}</strong></div>
                                            <span className={styles.dynFontSizeColor2}>{emp.band}</span>
                                        </td>
                                        <td><span className={styles.cellText} title={emp.dept}>{emp.dept}</span></td>
                                        <td>
                                            <div className={styles.managerCell}>
                                                <span className={styles.cellText} title={emp.manager || t(`components.Workspace.PeopleCoreView.text_no_manager`, 'No reporting manager')}>{emp.manager || t(`components.Workspace.PeopleCoreView.text_no_manager`, 'No reporting manager')}</span>
                                                <button
                                                    type="button"
                                                    className={styles.rowActionBtn}
                                                    onClick={() => {
                                                        setReassignTarget(emp);
                                                    }}
                                                    aria-label={t("components.Workspace.PeopleCoreView.aria_change_manager", "Change reporting manager of {name}", { name: emp.name })}
                                                    title={t("components.Workspace.PeopleCoreView.PeopleCoreView_title_28", "Reassign who this employee reports to")}
                                                >
                                                    <UserCog size={16} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                        <td><span className={styles.cellText} title={emp.location}>{emp.location}</span></td>
                                        <td><span className={`${styles.badge} ${styles.badgeActive}`}>{emp.status}</span></td>
                                        <td className={styles.dynWhiteSpace}>
                                            <div className={styles.rowActions}>
                                                <button
                                                    type="button"
                                                    className={styles.rowActionBtn}
                                                    onClick={() => { setDossierTab('overview'); setSelectedDossierEmployee(emp); }}
                                                    aria-label={t("components.Workspace.PeopleCoreView.aria_view_profile", "View profile of {name}", { name: emp.name })}
                                                    title={t("components.Workspace.PeopleCoreView.title_view_profile", "View profile")}
                                                >
                                                    <Eye size={16} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    className={styles.rowActionBtn}
                                                    onClick={() => {
                                                        setEditingEmployee(emp);
                                                        setWizardMode('edit');
                                                        setIsWizardOpen(true);
                                                    }}
                                                    aria-label={t("components.Workspace.PeopleCoreView.aria_edit_employee", "Edit {name}", { name: emp.name })}
                                                    title={t("components.Workspace.PeopleCoreView.title_edit_employee_record", "Edit employee record")}
                                                >
                                                    <Edit size={16} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <TablePagination
                            currentPage={directoryPage}
                            totalItems={sortedEmployees.length}
                            pageSize={directoryPageSize}
                            onPageChange={setDirectoryPage}
                            onPageSizeChange={setDirectoryPageSize}
                        />
                    </div>
                </div>
            )}

            {/* Section 2: Dynamic Org Chart */}
            {activeSection === 'orgchart' && (
                <OrgChartView />
            )}

            {/* Section: Star Employees */}
            {activeSection === 'star_employees' && (
                <StarEmployeesPanel employees={employees} recognitionAwards={recognitionAwards} grantRecognitionAward={grantRecognitionAward} showToast={showToast} />
            )}

            {/* Section: Approved Manpower */}
            {activeSection === 'manpower' && (
                <ApprovedManpowerPanel employees={employees} positions={positions} sanctionedQuotas={sanctionedQuotas} calculateDepartmentCapacity={calculateDepartmentCapacity} />
            )}

            {activeSection === 'positions' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><Layers size={20} className={styles.dynColor3} />  {t("components.Workspace.PeopleCoreView.text_position_register_scr-012", "Position Register (SCR-012)")}</h3>
                        <div className={styles.dynDisplayGap}>
                            <button className={styles.btnSecondary} onClick={exportPositionsCSV}>
                                <Download size={15} />  {t("components.Workspace.PeopleCoreView.text_export_positions_csv", "Export Positions CSV")}
                            </button>
                            <button className={styles.btnPrimary} onClick={() => launchAction('position')}>
                                <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_new_position_slot", "New Position Slot")}
                            </button>
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_52", "Position ID")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_53", "Title")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_54", "Department")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_55", "Allocated Slots")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_56", "Filled")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_57", "Budgetary Band")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_58", "Status")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(positions || []).map((pos) => (
                                    <tr key={pos.id}>
                                        <td><strong>{pos.id}</strong></td>
                                        <td><strong>{pos.title}</strong></td>
                                        <td>{pos.dept}</td>
                                        <td>{pos.openSlots}</td>
                                        <td>{pos.filled}</td>
                                        <td className={styles.dynColorFontWeight}>{pos.budget}</td>
                                        <td>
                                            <span className={`${styles.badge} ${pos.status.includes('Active') ? styles.badgeNotice : styles.badgeActive}`}>
                                                {pos.status}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Section 4: Document Vault — the live, person-wise vault (upload, view, download) from the documents module */}
            {activeSection === 'documents' && (
                <DocumentsWorkspace organisation={tenantAccess?.tenant?.name} />
            )}

            {/* Section 5: Audit Trail */}
            {activeSection === 'audit' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><History size={20} color="var(--info)" />{t("components.Workspace.PeopleCoreView.text_audit_log", "Audit event log")}</h3>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_71", "Event ID")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_72", "Field Modified")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_73", "Previous Value")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_74", "New Value")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.PeopleCoreView_text_75", "Changed By")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_timestamp", "Timestamp")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(auditLogs || []).map((log) => (
                                    <tr key={log.id}>
                                        <td><code>{log.id}</code></td>
                                        <td><strong>{log.field}</strong></td>
                                        <td className={styles.dynColor4}>{log.oldValue}</td>
                                        <td className={styles.dynColorFontWeight}>{log.newValue}</td>
                                        <td>{log.changedBy}</td>
                                        <td className={styles.dynColor2}>{log.timestamp}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Section: Legal Entities Master (SCR-001) */}
            {activeSection === 'entities' && isEntitled('people.legal_entities.group_structure') && <GroupStructurePanel />}
            {activeSection === 'entities' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><Building2 size={20} className={styles.dynColor3} />  {t("components.Workspace.PeopleCoreView.text_legal_entity_master", "Legal Entity Master")} </h3>
                        <div className={styles.dynDisplayGap}>
                            <button className={styles.btnSecondary} onClick={exportEntitiesCSV}>
                                <Download size={15} />  {t("components.Workspace.PeopleCoreView.text_export_entities_csv", "Export Entities CSV")}
                            </button>
                            <button className={styles.btnPrimary} onClick={() => setIsEntityModalOpen(true)}>
                                <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_add_legal_entity", "Add Legal Entity")}
                            </button>
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("components.Workspace.PeopleCoreView.text_entity_code", "Entity Code")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_registered_name", "Registered Name")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_entity_type", "Entity Type")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_cin_llpin", "CIN / LLPIN")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_pan", "PAN")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_tan", "TAN")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_status", "Status")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {entitiesList.map((ent) => (
                                    <tr key={ent.entityCode}>
                                        <td><strong>{ent.entityCode}</strong></td>
                                        <td><strong>{ent.registeredName}</strong></td>
                                        <td>{ent.entityType}</td>
                                        <td><code>{ent.cinLlpin}</code></td>
                                        <td><code>{ent.entityPan}</code></td>
                                        <td><code>{ent.tan}</code></td>
                                        <td><span className={`${styles.badge} ${styles.badgeActive}`}>{ent.status}</span></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Section: Location / Work Site Master (SCR-002) */}
            {activeSection === 'locations' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><MapPin size={20} className={styles.dynColor3} />  {t("components.Workspace.PeopleCoreView.text_location_work_site_master_scr-002", "Location / Work Site Master (SCR-002)")}</h3>
                        <div className={styles.dynDisplayGap}>
                            <button className={styles.btnSecondary} onClick={exportLocationsCSV}>
                                <Download size={15} />  {t("components.Workspace.PeopleCoreView.text_export_locations_csv", "Export Locations CSV")}
                            </button>
                            <button className={styles.btnPrimary} onClick={() => setIsLocationModalOpen(true)}>
                                <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_add_location_master", "Add Location Master")}
                            </button>
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{t("components.Workspace.PeopleCoreView.text_location_code", "Location Code")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_location_name", "Location Name")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_legal_entity", "Legal Entity")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_type", "Type")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_state", "State")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_time_zone", "Time Zone")}</th>
                                    <th>{t("components.Workspace.PeopleCoreView.text_status", "Status")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {locationsList.map((loc) => (
                                    <tr key={loc.locationCode}>
                                        <td><strong>{loc.locationCode}</strong></td>
                                        <td><strong>{loc.locationName}</strong></td>
                                        <td>{loc.entityCode}</td>
                                        <td>{loc.locationType}</td>
                                        <td>{loc.stateCode}</td>
                                        <td>{loc.timeZone}</td>
                                        <td><span className={`${styles.badge} ${styles.badgeActive}`}>{loc.status}</span></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Reassign Reporting Manager (kit review side panel) */}
            {reassignTarget && (
                <ReassignManagerDrawer
                    target={reassignTarget}
                    managerOptions={managerOptions}
                    onClose={() => setReassignTarget(null)}
                    onReassigned={(managerName) => setManagerOverrides((current) => ({ ...current, [reassignTarget.id]: managerName }))}
                    showToast={showToast}
                />
            )}

            {/* Modal Wizards & Dialogs */}
            <EmployeeCreationWizard
                isOpen={isWizardOpen}
                existingEmployees={directoryEmployees}
                onClose={() => {
                    setIsWizardOpen(false);
                    setEditingEmployee(null);
                    setWizardMode('create');
                }}
                onSave={(savedEmp) => {
                    // The wizard has already saved through the people API (create or edit, with validation,
                    // idempotency and audit). Re-read the directory from the server; write nothing a second time.
                    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('nucleus:people-changed', { detail: { id: savedEmp?.dbId } }));
                    showToast(wizardMode === 'edit' ? t(`components.Workspace.PeopleCoreView.toast_employee_updated`, 'Employee updated') : t(`components.Workspace.PeopleCoreView.toast_employee_created`, 'Employee created'), t(`components.Workspace.PeopleCoreView.toast_employee_saved_body`, 'The record was saved.'), 'success');
                }}
                mode={wizardMode}
                initialData={editingEmployee}
            />

            {/* Employee 360 Dossier Modal */}
            <EmployeeDossierModal
                key={selectedDossierEmployee ? `${selectedDossierEmployee.details?.id || selectedDossierEmployee.id}:${dossierTab}` : 'none'}
                employee={selectedDossierEmployee}
                initialTab={dossierTab}
                showToast={showToast}
                onClose={() => { setSelectedDossierEmployee(null); setDossierTab('overview'); }}
                onEdit={(emp) => {
                    setSelectedDossierEmployee(null);
                    setEditingEmployee(emp);
                    setWizardMode('edit');
                    setIsWizardOpen(true);
                }}
            />

            <BulkOnboardingModal
                isOpen={isBulkImportOpen}
                onClose={() => setIsBulkImportOpen(false)}
                onIngest={(batch) => setCustomEmployees(prev => [...batch, ...prev])}
            />

            <LegalEntityModal
                isOpen={isEntityModalOpen}
                onClose={() => setIsEntityModalOpen(false)}
                onSave={(ent) => setEntitiesList(prev => [ent, ...prev])}
                existingEntities={entitiesList}
            />

            <LocationMasterModal
                isOpen={isLocationModalOpen}
                onClose={() => setIsLocationModalOpen(false)}
                onSave={(loc) => setLocationsList(prev => [loc, ...prev])}
                existingLocations={locationsList}
            />
        </div>
    );
};

// ── Star Employees Panel ──────────────────────────────────
function StarEmployeesPanel({ employees = [], recognitionAwards = [], grantRecognitionAward, showToast }) {
  const { t } = useTranslation();
    const NS = 'components.Workspace.PeopleCoreView';
    const categories = picklistOptions('PL_AWARD_CATEGORY', t);
    const [nominee, setNominee] = React.useState('');
    const [category, setCategory] = React.useState(categories[0]?.value ?? '');
    const [note, setNote] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const { locale } = useTranslation();
    const month = new Intl.DateTimeFormat(locale || undefined, { month: 'long', year: 'numeric' }).format(new Date());
    // Only employees read from the people API carry the database id the recognition API needs.
    const nominees = (employees || []).filter((e) => e.details?.id);

    const handleGrant = async () => {
        const emp = nominees.find((e) => e.details.id === nominee);
        if (!emp) { showToast(t(`${NS}.text_select_employee_title`, 'Select an employee'), t(`${NS}.text_select_employee_body`, 'Choose the employee to recognise.'), 'error'); return; }
        if (!note.trim()) { showToast(t(`${NS}.text_citation_required_title`, 'Citation required'), t(`${NS}.text_citation_required_body`, 'Describe the achievement being recognised.'), 'error'); return; }
        const categoryLabel = categories.find((option) => option.value === category)?.label ?? category;
        setBusy(true);
        const response = await fetch('/api/v1/recognition-events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({ recipientEmployeeId: emp.details.id, message: t(`${NS}.text_award_message`, '{category}: {note}', { category: categoryLabel, note: note.trim() }) })
        }).catch(() => null);
        const payload = response ? await response.json().catch(() => null) : null;
        setBusy(false);
        if (!response || !response.ok) {
            showToast(t(`${NS}.text_award_failed_title`, 'Not recorded'), payload?.error?.message || t(`${NS}.text_award_failed`, 'The recognition could not be saved. Try again.'), 'error');
            return;
        }
        grantRecognitionAward && grantRecognitionAward({ employeeId: emp.id, employeeName: emp.name, award: categoryLabel, awardCategory: category, period: month, note });
        showToast(t(`${NS}.text_award_granted_title`, 'Award granted'), t(`${NS}.text_award_granted`, '{name} recognised: {category}, {period}.', { name: emp.name, category: categoryLabel, period: month }), 'success');
        setNominee(''); setNote('');
    };

    return (
        <div className={styles.dynDisplayFlexDirection3}>
            {/* Nomination Form */}
            <div className={styles.dynBackgroundBorder5}>
                <h3 className={styles.dynMarginColor}>
                    
                    {t("components.Workspace.PeopleCoreView.text_nominate_star_employee", "⭐ Nominate Star Employee —")} {month}
                </h3>
                <div className={styles.dynDisplayGridTemplateColumns2}>
                    <FilledField as="select" id="star-nominee" label={t("components.Workspace.PeopleCoreView.text_employee", "Employee")} value={nominee} onChange={e => setNominee(e.target.value)}>
                            <option value="">{t("components.Workspace.PeopleCoreView.text_select_employee", "Select employee…")}</option>
                            {nominees.map(e => <option key={e.details.id} value={e.details.id}>{t(`${NS}.text_manager_option`, '{name} · {role}', { name: e.name, role: e.dept || e.role })}</option>)}
                    </FilledField>
                    <FilledField as="select" id="star-category" label={t("components.Workspace.PeopleCoreView.text_award_category", "Award Category")} value={category} onChange={e => setCategory(e.target.value)}>
                            {categories.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </FilledField>
                    <FilledField as="textarea" id="star-note" className={styles.dynGridColumnDisplay} label={t("components.Workspace.PeopleCoreView.text_citation_note", "Citation / Note")} value={note} onChange={e => setNote(e.target.value)} rows={2}
                        hint={t("components.Workspace.PeopleCoreView.placeholder_brief_description_of_achievement", "Brief description of achievement…")} />
                </div>
                <button type="button" onClick={handleGrant} disabled={busy} aria-busy={busy} className={styles.dynMarginTopPadding}>
                    
                    {t("components.Workspace.PeopleCoreView.text_grant_award", "⭐ Grant Award")}
                </button>
            </div>

            {/* Awards History */}
            <div className={styles.dynBackgroundBorder6}>
                <h3 className={styles.dynMarginColor2}>{t("components.Workspace.PeopleCoreView.text_recognition_history", "Recognition History")}</h3>
                {(recognitionAwards || []).length === 0 ? (
                    <div className={styles.dynColorTextAlign}>{t("components.Workspace.PeopleCoreView.text_no_awards_granted_yet", "No awards granted yet.")}</div>
                ) : (
                    <div className={styles.dynDisplayFlexDirection5}>
                        {[...(recognitionAwards || [])].reverse().map((award, i) => (
                            <div key={i} className={styles.dynDisplayAlignItems3}>
                                <span className={styles.dynFontSize}>⭐</span>
                                <div>
                                    <div className={styles.dynColorFontWeight2}>{award.employeeName || award.employee_name}</div>
                                    <div className={styles.dynColorFontSize2}>{award.award} · {award.period || award.date}</div>
                                    {award.note && <div className={styles.dynColorFontSize3}>{award.note}</div>}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

// ── Approved Manpower Panel (SCR-013) ─────────────────────────
function ApprovedManpowerPanel({ employees = [], positions = [], sanctionedQuotas = {}, calculateDepartmentCapacity }) {
  const { t } = useTranslation();
    const empList = Array.isArray(employees) ? employees : [];
    const posList = Array.isArray(positions) ? positions : [];
    const quotas = (sanctionedQuotas && typeof sanctionedQuotas === 'object') ? sanctionedQuotas : {};

    const depts = Array.from(new Set([
        ...empList.map(e => e.dept).filter(Boolean),
        ...Object.keys(quotas),
        'Engineering', 'Product', 'Design', 'Manufacturing', 'Supply Chain', 'Human Resources', 'Quality Assurance', 'Infrastructure'
    ])).filter(Boolean).sort();

    return (
        <div className={styles.dynBackgroundBorder7}>
            <div className={styles.dynDisplayAlignItems}>
                <div>
                    <h3 className={styles.dynMarginColor3}>
                        <Users size={18} className={styles.dynColor} />  {t("components.Workspace.PeopleCoreView.text_approved_manpower_vs_actual_headcount_sc", "Approved Manpower vs Actual Headcount (SCR-013)")}
                    </h3>
                    <p className={styles.dynColorFontSize4}>
                        
                        {t("components.Workspace.PeopleCoreView.text_department-wise_sanctioned_strength_and_", "Department-wise sanctioned strength and headcount caps with real-time variance and open requisition tracking.")}
                    </p>
                </div>
            </div>
            <div className={styles.dynOverflowXMarginTop}>
                <table className={styles.dynWidthBorderCollapse}>
                    <thead>
                        <tr className={styles.dynBackgroundBorderBottom}>
                            {['Department', 'Sanctioned Quota', 'Actual Headcount', 'Open Positions', 'Variance', 'Status'].map(h => (
                                <th key={h} className={styles.dynPaddingTextAlign}>{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {depts.map(dept => {
                            const quotaVal = quotas[dept];
                            const sanctioned = typeof quotaVal === 'object' && quotaVal !== null
                                ? (Number(quotaVal.sanctioned) || 10)
                                : (typeof quotaVal === 'number' ? quotaVal : 10);

                            const actual = empList.filter(e => e.dept === dept && String(e.status).toLowerCase() !== 'inactive').length;
                            const openPositions = posList.filter(p => p.dept === dept && String(p.status).toLowerCase() === 'open').length;
                            const variance = actual - sanctioned;
                            const isOver = variance > 0;
                            const isUnder = actual < sanctioned * 0.8;

                            return (
                                <tr key={dept} className={styles.dynBorderBottom}>
                                    <td className={styles.dynPaddingFontWeight}>{dept}</td>
                                    <td className={styles.dynPaddingColor}>{sanctioned}</td>
                                    <td className={styles.dynPaddingColor}>{actual}</td>
                                    <td className={styles.dynPaddingColor2}>{openPositions}</td>
                                    <td className={`${styles.varianceCell} ${isOver ? styles.varianceOver : isUnder ? styles.varianceUnder : ''}`}>
                                        {variance > 0 ? `+${variance}` : variance}
                                    </td>
                                    <td className={styles.dynPadding}>
                                        <span className={`${styles.varianceBadge} ${isOver ? styles.varianceBadgeOver : isUnder ? styles.varianceBadgeUnder : ''}`}>
                                            {isOver ? 'Over-strength' : isUnder ? 'Under-staffed' : 'On Target'}
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export default PeopleCoreView;
