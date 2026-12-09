'use client';
import { readData } from '../../services/workspace-data.mjs';

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { ShieldAlert } from 'lucide-react';
import styles from './RoleProtected.module.css';

export default function RoleProtected({ children, moduleKey = null, allowedRoles = [], fallback = null }) {
    const {
        user,
        isLoading,
        isModuleAllowed
    } = useAuth();

    if (isLoading) {
        return <div className={styles.dynPaddingTextAlign} >{readData("components.auth.RoleProtected", "content_text_1")}</div>;
    }

    if (!user) {
        return fallback || (
            <div className={styles.dynPaddingTextAlign2} >{readData("components.auth.RoleProtected", "content_text_2")}</div>
        );
    }

    // The role is shown by its tenant name (roleLabel), never the internal code.
    // Dynamic Permission Evaluation (resolves user-specific overrides then role baseline)
    const isAllowed = moduleKey
        ? isModuleAllowed(moduleKey, user.role, user.id || user.email)
        : (allowedRoles.length === 0 || allowedRoles.includes(user.role) || user.role === 'SUPER_ADMIN');

    if (!isAllowed) {
        return fallback || (
            <div className={styles.dynBackgroundBorder} >
                <div className={styles.dynWidthHeight} >
                    <ShieldAlert size={32} />
                </div>
                <div>
                    <h3 className={styles.dynFontSizeFontWeight} >{readData("components.auth.RoleProtected", "content_text_3")}</h3>
                    <p className={styles.dynColorFontSize} >{readData("components.auth.RoleProtected", "content_text_4")}<strong className={styles.dynColor} >{user?.roleLabel || String(user?.role || 'EMPLOYEE').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}</strong>{readData("components.auth.RoleProtected", "content_text_5")}</p>
                </div>
            </div>
        );
    }

    return children;
}

