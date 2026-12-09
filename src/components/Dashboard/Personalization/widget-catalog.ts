/**
 * Personal dashboard widget catalog (typed visual config, moved out of src/config/ui/dashboard.widgets.json).
 * Text values are the English source for the locale keys under `components.Dashboard.Personalization.Widgets`
 * (`copy_*`, `template_*`, `description_*`, `link_*`); screens always read them through the translator.
 */
import type { WidgetDefinition } from '@/lib/dashboard-layout';
import type { WidgetRow } from './WidgetContent';

export type WidgetCatalog = {
    copy: { eyebrow: string; subtitle: string; localNotice: string; empty: string; libraryDescription: string; templateNames: Record<string, string>; roles: Record<string, string> };
    widgets: WidgetDefinition[];
    defaults: Record<string, string[]>;
    focused: Record<string, string[]>;
    /** Navigation rows for links widgets only. */
    datasets: Record<string, WidgetRow[]>;
};

export const WIDGET_CATALOG: WidgetCatalog = {
    "copy": {
        "eyebrow": "YOUR PERSONAL WORKSPACE",
        "subtitle": "A clearer view of the work that matters to you.",
        "localNotice": "Layout preferences are saved on this browser for your account. Card figures come from your workspace records.",
        "empty": "Start with a blank canvas. Customize your dashboard to add components from your permitted widget library.",
        "libraryDescription": "Only components allowed by your role and current module permissions appear here.",
        "templateNames": {
            "SUPER_ADMIN": "Governance overview",
            "HR_MANAGER": "HR daily briefing",
            "EMPLOYEE": "My working day"
        },
        "roles": {
            "SUPER_ADMIN": "System administrator",
            "HR_MANAGER": "HR manager",
            "EMPLOYEE": "Employee"
        }
    },
    "defaults": {
        "SUPER_ADMIN": [
            "governance",
            "access",
            "connectors",
            "platform-checklist"
        ],
        "HR_MANAGER": [
            "hr-priorities",
            "hr-pipeline",
            "hr-approvals",
            "hr-actions",
            "learning"
        ],
        "EMPLOYEE": [
            "my-day",
            "my-leave",
            "my-learning",
            "my-actions",
            "recognition"
        ]
    },
    "focused": {
        "SUPER_ADMIN": [
            "access",
            "platform-checklist"
        ],
        "HR_MANAGER": [
            "hr-priorities",
            "hr-approvals"
        ],
        "EMPLOYEE": [
            "my-day",
            "my-actions"
        ]
    },
    "widgets": [
        {
            "id": "governance",
            "title": "Workspace governance",
            "description": "Your administration launchpad",
            "roles": [
                "SUPER_ADMIN"
            ],
            "module": "settings",
            "kind": "links",
            "dataKey": "governance",
            "size": 2,
            "icon": "settings"
        },
        {
            "id": "access",
            "title": "Access review",
            "description": "Roles defined in your workspace and their members",
            "roles": [
                "SUPER_ADMIN"
            ],
            "module": "settings",
            "kind": "list",
            "dataKey": "access",
            "size": 1,
            "icon": "shield",
            "target": "access_control"
        },
        {
            "id": "connectors",
            "title": "Integration readiness",
            "description": "Integration connections configured for your workspace",
            "roles": [
                "SUPER_ADMIN"
            ],
            "module": "integrations",
            "kind": "list",
            "dataKey": "connectors",
            "size": 1,
            "icon": "integrations",
            "target": "integrations"
        },
        {
            "id": "platform-checklist",
            "title": "Launch readiness",
            "description": "Implementation milestones for your workspace",
            "roles": [
                "SUPER_ADMIN"
            ],
            "module": "settings",
            "kind": "list",
            "dataKey": "platform-checklist",
            "size": 2,
            "icon": "check",
            "target": "settings"
        },
        {
            "id": "hr-priorities",
            "title": "Today’s HR priorities",
            "description": "Open items across leave, compliance and hiring",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "people_core",
            "kind": "list",
            "dataKey": "hr-priorities",
            "size": 2,
            "icon": "people",
            "target": "people_core"
        },
        {
            "id": "hr-pipeline",
            "title": "Hiring pipeline",
            "description": "Candidate applications by hiring stage",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "recruitment",
            "kind": "bars",
            "dataKey": "hr-pipeline",
            "size": 1,
            "icon": "people",
            "target": "recruitment"
        },
        {
            "id": "hr-approvals",
            "title": "Approval queue",
            "description": "Leave requests waiting for a decision",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "leaves",
            "kind": "list",
            "dataKey": "hr-approvals",
            "size": 2,
            "icon": "check",
            "target": "leaves"
        },
        {
            "id": "hr-actions",
            "title": "HR shortcuts",
            "description": "Move directly to your core workflows",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "people_core",
            "kind": "links",
            "dataKey": "hr-actions",
            "size": 1,
            "icon": "bolt"
        },
        {
            "id": "learning",
            "title": "Learning priorities",
            "description": "Course completion across enrolled employees",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "learning",
            "kind": "bars",
            "dataKey": "learning",
            "size": 1,
            "icon": "school",
            "target": "learning"
        },
        {
            "id": "hr-payroll",
            "title": "Payroll checklist",
            "description": "Status of the most recent payroll run",
            "roles": [
                "HR_MANAGER"
            ],
            "module": "payroll",
            "kind": "list",
            "dataKey": "hr-payroll",
            "size": 2,
            "icon": "wallet",
            "target": "payroll"
        },
        {
            "id": "my-day",
            "title": "My day",
            "description": "Your shift, attendance and next leave",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "attendance",
            "kind": "list",
            "dataKey": "my-day",
            "size": 2,
            "icon": "clock",
            "target": "attendance"
        },
        {
            "id": "my-leave",
            "title": "My leave overview",
            "description": "Your available leave balances",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "leaves",
            "kind": "metrics",
            "dataKey": "my-leave",
            "size": 1,
            "icon": "calendar",
            "target": "leaves"
        },
        {
            "id": "my-learning",
            "title": "My learning",
            "description": "Courses assigned to you and their status",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "learning",
            "kind": "bars",
            "dataKey": "my-learning",
            "size": 1,
            "icon": "school",
            "target": "learning"
        },
        {
            "id": "my-actions",
            "title": "My shortcuts",
            "description": "The self-service places you use most",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "people_core",
            "kind": "links",
            "dataKey": "my-actions",
            "size": 2,
            "icon": "bolt"
        },
        {
            "id": "recognition",
            "title": "Moments of recognition",
            "description": "Recent appreciation shared across the workplace",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "experience",
            "kind": "list",
            "dataKey": "recognition",
            "size": 1,
            "icon": "award",
            "target": "experience"
        },
        {
            "id": "my-documents",
            "title": "My documents",
            "description": "Your payslips and profile",
            "roles": [
                "EMPLOYEE"
            ],
            "module": "payroll",
            "kind": "links",
            "dataKey": "my-documents",
            "size": 1,
            "icon": "wallet"
        },
        {
            "id": "support",
            "title": "Need a hand?",
            "description": "Find the right place to get help",
            "roles": [
                "HR_MANAGER",
                "EMPLOYEE"
            ],
            "module": "helpdesk",
            "kind": "links",
            "dataKey": "support",
            "size": 1,
            "icon": "help"
        }
    ],
    "datasets": {
        "governance": [
            {
                "label": "Workspace preferences",
                "detail": "Review the organization setup",
                "target": "settings",
                "module": "settings"
            },
            {
                "label": "Role visibility",
                "detail": "Review console and module access",
                "target": "access_control",
                "module": "settings"
            },
            {
                "label": "Connector catalogue",
                "detail": "Review integration configuration",
                "target": "integrations",
                "module": "integrations"
            }
        ],
        "hr-actions": [
            {
                "label": "Employee directory",
                "detail": "People records",
                "target": "people_core",
                "module": "people_core"
            },
            {
                "label": "Recruitment",
                "detail": "Candidate workflows",
                "target": "recruitment",
                "module": "recruitment"
            },
            {
                "label": "Leave requests",
                "detail": "Review the queue",
                "target": "leaves",
                "module": "leaves"
            },
            {
                "label": "Performance",
                "detail": "Reviews and development",
                "target": "performance",
                "module": "performance"
            }
        ],
        "my-actions": [
            {
                "label": "Attendance history",
                "detail": "Review your working time",
                "target": "attendance",
                "module": "attendance"
            },
            {
                "label": "Leave requests",
                "detail": "Request and track your leave",
                "target": "leaves",
                "module": "leaves"
            },
            {
                "label": "Learning catalogue",
                "detail": "Find your next development activity",
                "target": "learning",
                "module": "learning"
            },
            {
                "label": "Help & support",
                "detail": "Raise and follow support requests",
                "target": "helpdesk",
                "module": "helpdesk"
            }
        ],
        "my-documents": [
            {
                "label": "Payslips",
                "detail": "Your payroll information",
                "target": "payroll",
                "module": "payroll"
            },
            {
                "label": "My profile",
                "detail": "Review your profile",
                "target": "people_core",
                "module": "people_core"
            }
        ],
        "support": [
            {
                "label": "Helpdesk",
                "detail": "Raise and follow support requests",
                "target": "helpdesk",
                "module": "helpdesk"
            },
            {
                "label": "People directory",
                "detail": "Find workplace context",
                "target": "people_core",
                "module": "people_core"
            }
        ]
    }
};
