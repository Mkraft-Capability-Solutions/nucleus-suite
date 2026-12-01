"use client";
import {useTranslation} from '@/context/I18nContext';

import NextImage from 'next/image';
import Dialog from '@mui/material/Dialog';

import { readData } from '../../services/workspace-data.mjs';

import React, { useMemo, useState, useEffect } from 'react';
import {
    Users, Network, FileText, History, Layers, ShieldCheck,
    Search, Plus, Filter, Download, ArrowUpRight, CheckCircle2, AlertCircle,
    Building2, MapPin, UploadCloud, Edit
} from 'lucide-react';
import styles from './PeopleCoreView.module.css';
import { useHRMS } from '@/context/HRMSContext';
import { useAuth } from '@/context/AuthContext';
import { launchAction } from '@/lib/action-launcher';
import { getWorkbookRowsForModule, recordCellValue } from '@/lib/demo-workbook-adapter.mjs';
import EmployeeCreationWizard from './EmployeeCreationWizard';
import EmployeeDossierModal from './EmployeeDossierModal';
import GroupStructurePanel from '@/components/People/GroupStructurePanel';
import BulkOnboardingModal from './BulkOnboardingModal';
import LegalEntityModal from './LegalEntityModal';
import LocationMasterModal from './LocationMasterModal';
import OrgChartView from './OrgChartView';
import { downloadCSV } from '@/utils/exportUtils';
import TablePagination from '../Common/TablePagination';
import { avatarDataUri } from "@/lib/avatar";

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

    // Follow the sub-feature chosen in the navigation (state adjusted while rendering, not in an effect).
    const [syncedSubFeature, setSyncedSubFeature] = useState(null);
    if (activeSubFeature !== syncedSubFeature) {
        setSyncedSubFeature(activeSubFeature);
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
    const [selectedNewManager, setSelectedNewManager] = useState('');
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
                if (stored) return JSON.parse(stored);
            } catch (_) {}
        }
        return [];
    });

    // Live Database Ingestion for Nucleus
    useEffect(() => {
        let active = true;
        async function fetchDbEmployees() {
            try {
                const res = await fetch('/api/v1/people?pageSize=200');
                if (!res.ok) return;
                const json = await res.json();
                if (active && Array.isArray(json.data) && json.data.length > 0) {
                    const dbPeople = json.data.map(item => ({
                        id: item.employeeCode || item.id,
                        name: `${item.firstName || ''} ${item.lastName || ''}`.trim() || 'Employee',
                        role: item.designation || '',
                        dept: item.department || '',
                        manager: item.managerName || item.manager || '',
                        location: item.location || '',
                        status: item.status || 'active',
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
            } catch (err) {
                console.warn('People live fetch:', err);
            }
        }
        fetchDbEmployees();
        return () => { active = false; };
    }, []);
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
        manager: record.source['Manager name'] || readData("components.Workspace.PeopleCoreView", "fallback_1"),
        location: recordCellValue(record, 'Location'),
        status: recordCellValue(record, 'Status'),
        band: record.source['Worker class'] || readData("components.Workspace.PeopleCoreView", "fallback_2"),
    })), []);

    // Deduplicate workbook entries against custom/database employees and sort alphabetically by name
    const directoryEmployees = useMemo(() => {
        const customIds = new Set(customEmployees.map(e => e.id));
        const workbookUnique = workbookEmployees
            .filter(e => !customIds.has(e.id))
            .map(employee => ({
                ...employee,
                manager: managerOverrides[employee.id] || employee.manager
            }));
        const combined = [...customEmployees, ...workbookUnique];
        return combined.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
    }, [customEmployees, workbookEmployees, managerOverrides]);

    const [directoryPage, setDirectoryPage] = useState(1);
    const [directoryPageSize, setDirectoryPageSize] = useState(15);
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

    return (
        <div className={styles.container}>
            {/* Header */}
            <div className={styles.headerRow}>
                <div className={styles.titleBlock}>
                    <h2>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_1")}</h2>
                    <p>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_2")}</p>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                    {(onNavigate || onSelectConsole) && (
                        <button
                            className={styles.btnSecondary}
                            onClick={() => {
                                if (onSelectConsole) onSelectConsole('S2');
                                if (onNavigate) onNavigate('dashboard', 'dashboard', 's2');
                            }}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                                border: '1px solid var(--info)',
                                background: 'var(--info-wash)',
                                color: 'var(--info)',
                                fontWeight: 700
                            }}
                            title={readData("components.Workspace.PeopleCoreView", "PeopleCoreView_title_3")}
                        >
                            <ShieldCheck size={15} />{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_4")}</button>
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
            <div className={styles.tabNav}>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'directory' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('directory')}
                >
                    <Users size={16} />  {t("components.Workspace.PeopleCoreView.text_employee_directory", "Employee Directory")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'overview' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('overview')}
                >
                    <ShieldCheck size={16} />  {t("components.Workspace.PeopleCoreView.text_governance_hub", "Governance Hub")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'entities' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('entities')}
                >
                    <Building2 size={16} />  {t("components.Workspace.PeopleCoreView.text_legal_entities", "Legal Entities")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'locations' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('locations')}
                >
                    <MapPin size={16} />  {t("components.Workspace.PeopleCoreView.text_locations", "Locations")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'orgchart' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('orgchart')}
                >
                    <Network size={16} />  {t("components.Workspace.PeopleCoreView.text_org_chart", "Org Chart")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'positions' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('positions')}
                >
                    <Layers size={16} />  {t("components.Workspace.PeopleCoreView.text_positions", "Positions")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'star_employees' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('star_employees')}
                >
                    
                    {t("components.Workspace.PeopleCoreView.text_star_employees", "⭐ Star Employees")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'manpower' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('manpower')}
                >
                    <Users size={16} />  {t("components.Workspace.PeopleCoreView.text_manpower", "Manpower")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'documents' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('documents')}
                >
                    <FileText size={16} />  {t("components.Workspace.PeopleCoreView.text_documents", "Documents")}
                </button>
                <button
                    className={`${styles.tabBtn} ${activeSection === 'audit' ? styles.activeTab : ''}`}
                    onClick={() => setActiveSection('audit')}
                >
                    <History size={16} />  {t("components.Workspace.PeopleCoreView.text_audit_trail", "Audit Trail")}
                </button>
            </div>

            {/* Metrics Row */}
            <div className={styles.statsGrid}>
                <div className={styles.statCard}>
                    <div className={styles.statIcon} style={{ background: 'var(--info-wash)', color: 'var(--info)' }}>
                        <Users size={24} />
                    </div>
                    <div>
                        <div className={styles.statValue}>{directoryEmployees.length}</div>
                        <div className={styles.statLabel}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_12")}</div>
                    </div>
                </div>
                <div className={styles.statCard}>
                    <div className={styles.statIcon} style={{ background: 'var(--pending-wash)', color: 'var(--pending)' }}>
                        <Layers size={24} />
                    </div>
                    <div>
                        <div className={styles.statValue}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_13")}</div>
                        <div className={styles.statLabel}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_14")}</div>
                    </div>
                </div>
                <div className={styles.statCard}>
                    <div className={styles.statIcon} style={{ background: 'var(--signal-wash)', color: 'var(--signal)' }}>
                        <ShieldCheck size={24} />
                    </div>
                    <div>
                        <div className={styles.statValue}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_15")}</div>
                        <div className={styles.statLabel}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_16")}</div>
                    </div>
                </div>
                <div className={styles.statCard}>
                    <div className={styles.statIcon} style={{ background: 'var(--agent-wash)', color: 'var(--agent)' }}>
                        <History size={24} />
                    </div>
                    <div>
                        <div className={styles.statValue}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_17")}</div>
                        <div className={styles.statLabel}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_18")}</div>
                    </div>
                </div>
            </div>

            {/* Section 0: People Core Governance Hub Overview */}
            {activeSection === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div style={{
                        background: 'var(--card)',
                        border: '1px solid var(--line)',
                        borderRadius: 'var(--r-card)',
                        padding: '1.5rem',
                        boxShadow: 'var(--shadow-raise)'
                    }}>
                        <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.15rem', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Building2 size={20} style={{ color: 'var(--signal)' }} />  {t("components.Workspace.PeopleCoreView.text_people_core_enterprise_governance_overvi", "People Core & Enterprise Governance Overview")}
                        </h3>
                        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-2)', lineHeight: 1.5 }}>
                            
                            {t("components.Workspace.PeopleCoreView.text_central_organizational_architecture_corp", "Central organizational architecture, corporate legal entity registration, manufacturing plant work sites, position registries, and headcount quotas for Nucleus HR Solutions.")}
                        </p>
                    </div>

                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                        gap: '1.25rem'
                    }}>
                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('directory')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--signal-wash)', color: 'var(--signal-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Users size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_employee_master_records", "Employee Master Records")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_inspect_active_staff_open_full_360_dossi", "Inspect active staff, open full 360 dossiers, edit placements, and configure statutory numbers.")}
                            </p>
                        </div>

                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('entities')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--info-wash)', color: 'var(--info)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Building2 size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_legal_entities_scr-001", "Legal Entities (SCR-001)")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_registered_corporate_legal_entities_cin_", "Registered corporate legal entities, CIN, PAN, TAN, and statutory enterprise registrations.")}
                            </p>
                        </div>

                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('locations')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--pending-wash)', color: 'var(--pending)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <MapPin size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_plants_locations_scr-002", "Plants & Locations (SCR-002)")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_plant_facilities_corporate_offices_facto", "Plant facilities, corporate offices, factory act time zones, and geo-scoped boundaries.")}
                            </p>
                        </div>

                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('orgchart')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--signal-wash)', color: 'var(--signal)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Network size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_organization_tree_chart_scr-014", "Organization Tree Chart (SCR-014)")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_smart_advanced_hierarchical_tree_visuali", "Smart, advanced hierarchical tree visualization with reporting chains and branch expansion.")}
                            </p>
                        </div>

                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('positions')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--surface-2)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Layers size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_position_register_scr-012", "Position Register (SCR-012)")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_position_slots_vacancy_tracking_and_repl", "Position slots, vacancy tracking, and replacement requisition against vacated position codes.")}
                            </p>
                        </div>

                        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem', cursor: 'pointer' }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => setActiveSection('manpower')}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                    <div style={{ width: 36, height: 36, borderRadius: 'var(--r-control)', background: 'var(--flag-wash)', color: 'var(--flag)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Users size={18} />
                                    </div>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text)' }}>{t("components.Workspace.PeopleCoreView.text_approved_manpower_scr-013", "Approved Manpower (SCR-013)")}</h4>
                                </div>
                                <ArrowUpRight size={16} style={{ color: 'var(--text-2)' }} />
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-2)', lineHeight: 1.4 }}>
                                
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
                            <h3>{t("components.Workspace.PeopleCoreView.text_employee_master_directory_scr-011", "Employee Master Directory (SCR-011)")}</h3>
                            <p style={{ fontSize: '0.8rem', color: 'var(--text-2)', margin: '0.2rem 0 0 0' }}>
                                
                                {t("components.Workspace.PeopleCoreView.text_full_employee_records_roster_with_360_do", "Full employee records roster with 360 dossiers, position mapping, and profile editing")}
                            </p>
                        </div>
                        <div style={{ display: 'flex', gap: '0.65rem' }}>
                            <div className={styles.searchBox}>
                                <Search size={16} color="var(--text-2)" />
                                <input
                                    type="text"
                                    placeholder={readData("components.Workspace.PeopleCoreView", "PeopleCoreView_placeholder_20")}
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className={styles.searchInput}
                                />
                            </div>
                            <button className={styles.btnSecondary} onClick={exportDirectoryCSV}>
                                <Download size={15} />  {t("components.Workspace.PeopleCoreView.text_export_csv", "Export CSV")}
                            </button>
                            <button
                                className={styles.btnPrimary}
                                onClick={() => {
                                    setEditingEmployee(null);
                                    setWizardMode('create');
                                    setIsWizardOpen(true);
                                }}
                            >
                                <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_add_employee", "Add Employee")}
                            </button>
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th onClick={() => { if (sortColumn === 'name') setSortAsc(!sortAsc); else { setSortColumn('name'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_21")} {sortColumn === 'name' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'id') setSortAsc(!sortAsc); else { setSortColumn('id'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_22")} {sortColumn === 'id' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'dept') setSortAsc(!sortAsc); else { setSortColumn('dept'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_23")} {sortColumn === 'dept' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'manager') setSortAsc(!sortAsc); else { setSortColumn('manager'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_24")} {sortColumn === 'manager' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'location') setSortAsc(!sortAsc); else { setSortColumn('location'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_25")} {sortColumn === 'location' ? (sortAsc ? '▲' : '▼') : '↕'}
                                    </th>
                                    <th onClick={() => { if (sortColumn === 'status') setSortAsc(!sortAsc); else { setSortColumn('status'); setSortAsc(true); } }} style={{ cursor: 'pointer', userSelect: 'none' }}>
                                        {readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_26")} {sortColumn === 'status' ? (sortAsc ? '▲' : '▼') : '↕'}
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
                                                <div>
                                                    <strong style={{ display: 'block', color: 'var(--text)' }}>{emp.name}</strong>
                                                    <span style={{ fontSize: '0.8rem', color: 'var(--text-2)' }}>{emp.role}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div><strong>{emp.id}</strong></div>
                                            <span style={{ fontSize: '0.78rem', color: 'var(--text-2)' }}>{emp.band}</span>
                                        </td>
                                        <td>{emp.dept}</td>
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                                <span style={{ fontWeight: 600, color: 'var(--text)' }}>{emp.manager || readData("components.Workspace.PeopleCoreView", "fallback_3")}</span>
                                                <button
                                                    onClick={() => {
                                                        setReassignTarget(emp);
                                                        setSelectedNewManager(emp.manager || readData("components.Workspace.PeopleCoreView", "fallback_4"));
                                                    }}
                                                    style={{
                                                        background: 'var(--signal-wash)',
                                                        border: '1px solid var(--signal)',
                                                        borderRadius: '4px',
                                                        padding: '0.15rem 0.45rem',
                                                        fontSize: '12.5px',
                                                        color: 'var(--signal-ink)',
                                                        fontWeight: 700,
                                                        cursor: 'pointer'
                                                    }}
                                                    title={readData("components.Workspace.PeopleCoreView", "PeopleCoreView_title_28")}
                                                >{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_29")}</button>
                                            </div>
                                        </td>
                                        <td>{emp.location}</td>
                                        <td><span className={`${styles.badge} ${styles.badgeActive}`}>{emp.status}</span></td>
                                        <td style={{ whiteSpace: 'nowrap' }}>
                                            <div style={{ display: 'flex', gap: '0.45rem' }}>
                                                <button
                                                    className={styles.btnSecondary}
                                                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                                    onClick={() => setSelectedDossierEmployee(emp)}
                                                    title={t("components.Workspace.PeopleCoreView.title_view_full_360-degree_employee_dossier", "View full 360-degree employee dossier")}
                                                >
                                                    
                                                    {t("components.Workspace.PeopleCoreView.text_view_dossier", "View Dossier")}
                                                </button>
                                                <button
                                                    className={styles.btnSecondary}
                                                    style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                                    onClick={() => {
                                                        setEditingEmployee(emp);
                                                        setWizardMode('edit');
                                                        setIsWizardOpen(true);
                                                    }}
                                                    title={t("components.Workspace.PeopleCoreView.title_edit_employee_record", "Edit employee record")}
                                                >
                                                    <Edit size={13} />  {t("components.Workspace.PeopleCoreView.text_edit", "Edit")}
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
                        <h3><Layers size={20} style={{ color: 'var(--info)' }} />  {t("components.Workspace.PeopleCoreView.text_position_register_scr-012", "Position Register (SCR-012)")}</h3>
                        <div style={{ display: 'flex', gap: '0.65rem' }}>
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
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_52")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_53")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_54")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_55")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_56")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_57")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_58")}</th>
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
                                        <td style={{ color: 'var(--signal)', fontWeight: '600' }}>{pos.budget}</td>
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

            {/* Section 4: Document Vault */}
            {activeSection === 'documents' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><FileText size={20} color="var(--info)" />  {t("components.Workspace.PeopleCoreView.text_document_vault_scr-014", "Document Vault (SCR-014)")}</h3>
                        <div style={{ display: 'flex', gap: '0.65rem' }}>
                            <button className={styles.btnSecondary} onClick={exportDocumentsCSV}>
                                <Download size={15} />  {t("components.Workspace.PeopleCoreView.text_export_vault_csv", "Export Vault CSV")}
                            </button>
                            <button className={styles.btnPrimary} onClick={() => launchAction('document')}>
                                <Plus size={16} />  {t("components.Workspace.PeopleCoreView.text_upload_document", "Upload Document")}
                            </button>
                        </div>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_61")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_62")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_63")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_64")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_65")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_66")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(documents || []).map((doc) => (
                                    <tr key={doc.id}>
                                        <td>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <FileText size={18} color="var(--info)" />
                                                <strong>{doc.title}</strong>
                                            </div>
                                        </td>
                                        <td>{doc.type}</td>
                                        <td>
                                            <span className={`${styles.badge} ${styles.badgeVerified}`}>
                                                <CheckCircle2 size={12} style={{ display: 'inline', marginRight: '4px' }} />
                                                {doc.ocrStatus}
                                            </span>
                                        </td>
                                        <td>{doc.expiry}</td>
                                        <td><span className={`${styles.badge} ${styles.badgeActive}`}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_67")}</span></td>
                                        <td>
                                            <button className={styles.btnSecondary} style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }} onClick={() => showToast(translateText("components.Workspace.PeopleCoreView","text_1ee270b569"),translateText("components.Workspace.PeopleCoreView","text_e15db7c501"), 'success')}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_68")}</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Section 5: Audit Trail */}
            {activeSection === 'audit' && (
                <div className={styles.card}>
                    <div className={styles.cardHeader}>
                        <h3><History size={20} color="var(--info)" />{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_69")}</h3>
                        <span style={{ fontSize: '0.85rem', color: 'var(--signal)', fontWeight: '600' }}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_70")}</span>
                    </div>

                    <div className={styles.tableWrapper}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_71")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_72")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_73")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_74")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_75")}</th>
                                    <th>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_76")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(auditLogs || []).map((log) => (
                                    <tr key={log.id}>
                                        <td><code>{log.id}</code></td>
                                        <td><strong>{log.field}</strong></td>
                                        <td style={{ color: 'var(--flag)' }}>{log.oldValue}</td>
                                        <td style={{ color: 'var(--signal)', fontWeight: '600' }}>{log.newValue}</td>
                                        <td>{log.changedBy}</td>
                                        <td style={{ color: 'var(--text-2)' }}>{log.timestamp}</td>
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
                        <h3><Building2 size={20} style={{ color: 'var(--info)' }} />  {t("components.Workspace.PeopleCoreView.text_legal_entity_master", "Legal Entity Master")} </h3>
                        <div style={{ display: 'flex', gap: '0.65rem' }}>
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
                        <h3><MapPin size={20} style={{ color: 'var(--info)' }} />  {t("components.Workspace.PeopleCoreView.text_location_work_site_master_scr-002", "Location / Work Site Master (SCR-002)")}</h3>
                        <div style={{ display: 'flex', gap: '0.65rem' }}>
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

            {/* Reassign Reporting Manager Modal */}
            {reassignTarget && (
                <Dialog open onClose={() => setReassignTarget(null)} aria-labelledby="reassign-manager-title" fullWidth maxWidth="sm">
                    <div
                        style={{
                            background: 'var(--card)',
                            border: '1px solid rgba(45, 212, 168, 0.3)',
                            borderRadius: '14px',
                            width: '100%',
                            maxWidth: '100%',
                            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.7)',
                            padding: '1.5rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '1.25rem'
                        }}
                        onClick={e => e.stopPropagation()}
                    >
                        <div>
                            <h3 id="reassign-manager-title" style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text)' }}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_77")}</h3>
                            <p style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', color: 'var(--text-2)' }}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_78")}<strong>{reassignTarget.name}</strong>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_79")}{reassignTarget.role}{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_80")}</p>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                            <label style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-2)', textTransform: 'uppercase' }}>{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_81")}</label>
                            <select
                                aria-label={readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_81")}
                                value={selectedNewManager}
                                onChange={e => setSelectedNewManager(e.target.value)}
                                style={{
                                    background: 'var(--card-2)',
                                    border: '1px solid rgba(255, 255, 255, 0.15)',
                                    borderRadius: 8,
                                    padding: '0.65rem 0.85rem',
                                    color: 'var(--text)',
                                    fontSize: '0.84rem',
                                    outline: 'none',
                                    cursor: 'pointer'
                                }}
                            >
                                <option value="Executive Leadership">{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_82")}</option>
                                {directoryEmployees.map((employee) => <option key={employee.id} value={employee.name}>{employee.name}{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_83")}{employee.role}</option>)}
                            </select>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '0.5rem' }}>
                            <button
                                className={styles.btnSecondary}
                                onClick={() => setReassignTarget(null)}
                            >{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_84")}</button>
                            <button
                                className={styles.btnPrimary}
                                onClick={async () => {
                                    try {
                                        await fetch(`/api/v1/people/${reassignTarget.id}`, {
                                            method: 'PATCH',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({
                                                metadata: { manager: selectedNewManager, managerId: selectedNewManager }
                                            })
                                        });
                                    } catch (err) {
                                        console.warn('Manager reassign sync warning:', err);
                                    }
                                    setManagerOverrides((current) => ({ ...current, [reassignTarget.id]: selectedNewManager }));
                                    showToast(translateText("components.Workspace.PeopleCoreView","text_353f98aa9a"),translateText("components.Workspace.PeopleCoreView","text_2703bfa588", {value1: String(reassignTarget.name), value2: String(selectedNewManager)}), 'success');
                                    setReassignTarget(null);
                                }}
                            >{readData("components.Workspace.PeopleCoreView", "PeopleCoreView_text_85")}</button>
                        </div>
                    </div>
                </Dialog>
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
                onSave={async (savedEmp) => {
                    if (wizardMode === 'edit') {
                        setCustomEmployees(prev => {
                            const idx = prev.findIndex(e => e.id === savedEmp.id);
                            const next = [...prev];
                            if (idx >= 0) {
                                next[idx] = { ...next[idx], ...savedEmp };
                            } else {
                                next.unshift(savedEmp);
                            }
                            if (typeof window !== 'undefined') {
                                try {
                                    localStorage.setItem('nucleus_custom_employees', JSON.stringify(next));
                                } catch (_) {}
                            }
                            return next;
                        });
                        setManagerOverrides(prev => ({ ...prev, [savedEmp.id]: savedEmp.manager }));
                    } else {
                        setCustomEmployees(prev => {
                            const next = [savedEmp, ...prev.filter(e => e.id !== savedEmp.id)];
                            if (typeof window !== 'undefined') {
                                try {
                                    localStorage.setItem('nucleus_custom_employees', JSON.stringify(next));
                                } catch (_) {}
                            }
                            return next;
                        });
                    }

                    if (typeof addEmployee === 'function') {
                        addEmployee(savedEmp);
                    }

                    try {
                        const details = savedEmp.details || {};
                        const safeUUID = (typeof crypto !== 'undefined' && crypto?.randomUUID)
                            ? crypto.randomUUID()
                            : `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

                        const nameParts = (savedEmp.name || '').trim().split(/\s+/);
                        const fallbackFirst = nameParts[0] || 'Employee';
                        const fallbackLast = nameParts.slice(1).join(' ') || '-';

                        const fullPayload = {
                            ...details,
                            employeeCode: savedEmp.id,
                            firstName: details.firstName || fallbackFirst,
                            lastName: details.lastName || fallbackLast,
                            workEmail: details.officialEmail || details.personalEmail || `${savedEmp.id.toLowerCase().replace(/[^a-z0-9]/g, '')}@nucleus.com`,
                            designation: savedEmp.role || details.designation || 'Associate',
                            department: savedEmp.dept || details.department || 'General',
                            location: savedEmp.location || details.location || 'Head Office',
                            joiningDate: details.joiningDate || new Date().toISOString().split('T')[0],
                            workerCategory: details.workerCategory || 'PERM',
                            hasRestDays: details.hasRestDays ?? true,
                            otEligibility: details.otEligibility || 'ALL_DAYS',
                            salaryLocationScope: details.salaryLocationScope || 'PLANT',
                            isTrainee: Boolean(details.isTrainee),
                            traineeType: details.traineeType || undefined,
                            assignedShift: details.assignedShift || 'GENERAL',
                            panNumber: details.panNumber || details.panToken || details.pan || undefined,
                            panToken: details.panToken || details.panNumber || details.pan || undefined,
                            aadhaarLast4: details.aadhaarNumber || details.aadhaarToken || details.aadhaar ? (details.aadhaarNumber || details.aadhaarToken || details.aadhaar).slice(-4) : undefined,
                            aadhaarToken: details.aadhaarToken || details.aadhaarNumber || details.aadhaar || undefined,
                            uan: details.uan || undefined,
                            esicNumber: details.esicNumber || details.esiIp || details.esic || undefined,
                            bankAccountNo: details.accountToken || details.bankAccountNo || undefined,
                            bankIfsc: details.ifsc || details.bankIfsc || undefined,
                            bankName: details.bankName || undefined,
                            emergencyContactName: details.emergencyName || details.emergencyContactName || undefined,
                            emergencyContactPhone: details.emergencyPhone || details.emergencyContactPhone || undefined,
                            emergencyContactRelation: details.emergencyRelation || details.emergencyContactRelation || undefined,
                            biometricEnrolId: details.biometricEnrolId || details.biometricEnrolmentId || undefined,
                            accessCardNo: details.accessCardNo || details.accessCardNumber || undefined,
                            lockerNo: details.lockerNo || details.lockerNumber || undefined,
                            details: {
                                ...details,
                                employeeCode: savedEmp.id,
                            }
                        };

                        const cleanPayload = {};
                        for (const [k, v] of Object.entries(fullPayload)) {
                            if (v !== undefined && v !== null && v !== '') {
                                cleanPayload[k] = v;
                            }
                        }

                        const isEdit = wizardMode === 'edit';
                        const url = isEdit ? `/api/v1/people/${encodeURIComponent(savedEmp.id)}` : '/api/v1/people';
                        const method = isEdit ? 'PATCH' : 'POST';

                        const res = await fetch(url, {
                            method,
                            headers: {
                                'Content-Type': 'application/json',
                                'Idempotency-Key': safeUUID,
                            },
                            body: JSON.stringify(cleanPayload),
                        });

                        if (!res.ok) {
                            const errBody = await res.json().catch(() => ({}));
                            console.warn('Individual employee database sync returned error status:', res.status, errBody);
                            showToast('Database Sync Issue', errBody?.error?.message || `Database returned status ${res.status}.`, 'warning');
                        } else {
                            const resData = await res.json();
                            const persistedRecord = resData?.data?.attributes || resData?.data;
                            if (persistedRecord) {
                                setCustomEmployees(prev => {
                                    const next = prev.map(p => p.id === savedEmp.id ? { ...p, ...persistedRecord, details: { ...p.details, ...persistedRecord } } : p);
                                    if (typeof window !== 'undefined') {
                                        try {
                                            localStorage.setItem('nucleus_custom_employees', JSON.stringify(next));
                                        } catch (_) {}
                                    }
                                    return next;
                                });
                            }
                            showToast(isEdit ? 'Employee Updated' : 'Database Synchronized', `Employee record successfully saved to database.`, 'success');
                        }
                    } catch (e) {
                        console.warn('Individual employee database sync error:', e);
                        showToast('Database Error', 'Could not reach database service.', 'error');
                    }
                }}
                mode={wizardMode}
                initialData={editingEmployee}
            />

            {/* Employee 360 Dossier Modal */}
            <EmployeeDossierModal
                employee={selectedDossierEmployee}
                onClose={() => setSelectedDossierEmployee(null)}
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
    const [nominee, setNominee] = React.useState('');
    const [category, setCategory] = React.useState('Star Employee of the Month');
    const [note, setNote] = React.useState('');
    const [month] = React.useState(new Date().toLocaleString('default', { month: 'long', year: 'numeric' }));

    const handleGrant = async () => {
        if (!nominee) { showToast('Select Employee', 'Please select an employee to nominate.', 'error'); return; }
        const emp = employees.find(e => e.name === nominee || e.id === nominee);
        const targetEmpId = emp?.id || nominee;
        try {
            await fetch('/api/v1/recognition-events', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
                body: JSON.stringify({
                    recipientEmployeeId: targetEmpId,
                    message: `${category}: ${note || 'Star performance recognition'}`,
                    points: 250
                })
            });
        } catch (err) {
            console.warn('Recognition event sync warning:', err);
        }
        grantRecognitionAward && grantRecognitionAward({ employeeId: targetEmpId, employeeName: emp?.name || nominee, award: category, period: month, note });
        showToast('🌟 Award Granted', `${emp?.name || nominee} recognized as ${category} for ${month}!`, 'success');
        setNominee(''); setNote('');
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Nomination Form */}
            <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, padding: '1.25rem', borderTop: '3px solid var(--pending)' }}>
                <h3 style={{ margin: '0 0 1rem', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 8, fontSize: '1rem' }}>
                    
                    {t("components.Workspace.PeopleCoreView.text_nominate_star_employee", "⭐ Nominate Star Employee —")} {month}
                </h3>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span style={{ color: 'var(--text-2)', fontSize: '0.8rem', fontWeight: 600 }}>{t("components.Workspace.PeopleCoreView.text_employee", "Employee")}</span>
                        <select value={nominee} onChange={e => setNominee(e.target.value)}
                            style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: '0.83rem' }}>
                            <option value="">{t("components.Workspace.PeopleCoreView.text_select_employee", "Select employee…")}</option>
                            {(employees || []).map(e => <option key={e.id} value={e.id}>{e.name} — {e.dept}</option>)}
                        </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span style={{ color: 'var(--text-2)', fontSize: '0.8rem', fontWeight: 600 }}>{t("components.Workspace.PeopleCoreView.text_award_category", "Award Category")}</span>
                        <select value={category} onChange={e => setCategory(e.target.value)}
                            style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: '0.83rem' }}>
                            <option>{t("components.Workspace.PeopleCoreView.text_star_employee_of_the_month", "Star Employee of the Month")}</option>
                            <option>{t("components.Workspace.PeopleCoreView.text_best_team_player", "Best Team Player")}</option>
                            <option>{t("components.Workspace.PeopleCoreView.text_innovation_award", "Innovation Award")}</option>
                            <option>{t("components.Workspace.PeopleCoreView.text_customer_champion", "Customer Champion")}</option>
                            <option>{t("components.Workspace.PeopleCoreView.text_leadership_excellence", "Leadership Excellence")}</option>
                            <option>{t("components.Workspace.PeopleCoreView.text_safety_champion", "Safety Champion")}</option>
                        </select>
                    </label>
                    <label style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span style={{ color: 'var(--text-2)', fontSize: '0.8rem', fontWeight: 600 }}>{t("components.Workspace.PeopleCoreView.text_citation_note", "Citation / Note")}</span>
                        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
                            placeholder={t("components.Workspace.PeopleCoreView.placeholder_brief_description_of_achievement", "Brief description of achievement…")}
                            style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: '0.83rem', resize: 'vertical' }} />
                    </label>
                </div>
                <button onClick={handleGrant}
                    style={{ marginTop: '0.75rem', padding: '8px 20px', background: 'var(--pending)', color: 'var(--bg)', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer', fontSize: '0.85rem' }}>
                    
                    {t("components.Workspace.PeopleCoreView.text_grant_award", "⭐ Grant Award")}
                </button>
            </div>

            {/* Awards History */}
            <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, padding: '1.25rem' }}>
                <h3 style={{ margin: '0 0 1rem', color: 'var(--text)', fontSize: '1rem' }}>{t("components.Workspace.PeopleCoreView.text_recognition_history", "Recognition History")}</h3>
                {(recognitionAwards || []).length === 0 ? (
                    <div style={{ color: 'var(--text-3)', textAlign: 'center', padding: '2rem' }}>{t("components.Workspace.PeopleCoreView.text_no_awards_granted_yet", "No awards granted yet.")}</div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {[...(recognitionAwards || [])].reverse().map((award, i) => (
                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--line-soft)' }}>
                                <span style={{ fontSize: '1.4rem' }}>⭐</span>
                                <div>
                                    <div style={{ color: 'var(--text)', fontWeight: 600, fontSize: '0.87rem' }}>{award.employeeName || award.employee_name}</div>
                                    <div style={{ color: 'var(--text-2)', fontSize: '0.75rem' }}>{award.award} · {award.period || award.date}</div>
                                    {award.note && <div style={{ color: 'var(--text-3)', fontSize: '12.5px', marginTop: 2 }}>{award.note}</div>}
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
        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--r-card)', padding: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                <div>
                    <h3 style={{ margin: 0, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 8, fontSize: '1rem', fontWeight: 600 }}>
                        <Users size={18} style={{ color: 'var(--signal)' }} />  {t("components.Workspace.PeopleCoreView.text_approved_manpower_vs_actual_headcount_sc", "Approved Manpower vs Actual Headcount (SCR-013)")}
                    </h3>
                    <p style={{ color: 'var(--text-2)', fontSize: '0.8rem', margin: '0.3rem 0 0' }}>
                        
                        {t("components.Workspace.PeopleCoreView.text_department-wise_sanctioned_strength_and_", "Department-wise sanctioned strength and headcount caps with real-time variance and open requisition tracking.")}
                    </p>
                </div>
            </div>
            <div style={{ overflowX: 'auto', marginTop: '1rem' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                    <thead>
                        <tr style={{ background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
                            {['Department', 'Sanctioned Quota', 'Actual Headcount', 'Open Positions', 'Variance', 'Status'].map(h => (
                                <th key={h} style={{ padding: '10px 14px', textAlign: 'left', color: 'var(--text-2)', fontWeight: 600 }}>{h}</th>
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
                                <tr key={dept} style={{ borderBottom: '1px solid var(--line-soft)' }}>
                                    <td style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--text)' }}>{dept}</td>
                                    <td style={{ padding: '10px 14px', color: 'var(--text)' }}>{sanctioned}</td>
                                    <td style={{ padding: '10px 14px', color: 'var(--text)' }}>{actual}</td>
                                    <td style={{ padding: '10px 14px', color: 'var(--signal)', fontWeight: 600 }}>{openPositions}</td>
                                    <td style={{ padding: '10px 14px', color: isOver ? '#ef4444' : isUnder ? '#f59e0b' : 'var(--status-ok)', fontWeight: 700 }}>
                                        {variance > 0 ? `+${variance}` : variance}
                                    </td>
                                    <td style={{ padding: '10px 14px' }}>
                                        <span style={{
                                            background: isOver ? 'rgba(239, 68, 68, 0.12)' : isUnder ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.12)',
                                            color: isOver ? '#ef4444' : isUnder ? '#f59e0b' : 'var(--status-ok)',
                                            borderRadius: 'var(--r-pill)',
                                            padding: '3px 10px',
                                            fontSize: '12.5px',
                                            fontWeight: 600,
                                            display: 'inline-block'
                                        }}>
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
