'use client';
import React, { useState, useRef, useEffect } from 'react';
import LanguageIcon from '@mui/icons-material/Language';
import CheckIcon from '@mui/icons-material/Check';
import { useTranslation } from '@/context/I18nContext';
import styles from './LanguageSelector.module.css';
import iconSize from "@/styles/icon-size.module.css";

export default function LanguageSelector() {
    const { t } = useTranslation();
  const { locale, setLocale, supportedLanguages } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const activeLang = supportedLanguages.find((l) => l.code === locale) || supportedLanguages[0];

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const internationalLangs = supportedLanguages.filter((l) => l.category === 'international');
  const indianLangs = supportedLanguages.filter((l) => l.category === 'indian');

  return (
    <div className={styles.container} ref={dropdownRef}>
      <button
        type="button"
        className={styles.triggerButton}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={`Current language: ${activeLang.nativeName}. Click to change language.`}
        title={`Change Language (${activeLang.nativeName})`}
      >
        <LanguageIcon className={`${styles.icon} ${iconSize.s16}`} />
        <span className={styles.langBadge}>{activeLang.code.toUpperCase()}</span>
      </button>

      {isOpen && (
        <div className={styles.dropdown} role="menu" tabIndex={-1}>
          <div className={styles.header}>
            <span className={styles.headerTitle}>{t("components.LanguageSelector.text_select_language", "Select Language / भाषा चुनें")}</span>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHeader}>{t("components.LanguageSelector.text_international_languages", "International Languages")}</div>
            {internationalLangs.map((lang) => {
              const isSelected = lang.code === locale;
              return (
                <button
                  key={lang.code}
                  type="button"
                  role="menuitem"
                  className={`${styles.menuItem} ${isSelected ? styles.menuItemActive : ''}`}
                  onClick={() => {
                    setLocale(lang.code);
                    setIsOpen(false);
                  }}
                >
                  <span className={styles.codeTag}>{lang.code.toUpperCase()}</span>
                  <div className={styles.labelCol}>
                    <span className={styles.nativeLabel}>{lang.nativeName}</span>
                    <span className={styles.englishLabel}>{lang.name}</span>
                  </div>
                  {isSelected && <CheckIcon className={`${styles.checkIcon} ${iconSize.s14}`} />}
                </button>
              );
            })}
          </div>

          <div className={styles.sectionDivider} />

          <div className={styles.section}>
            <div className={styles.sectionHeader}>{t("components.LanguageSelector.text_indian_languages", "Indian Languages (भारतीय भाषाएं)")}</div>
            {indianLangs.map((lang) => {
              const isSelected = lang.code === locale;
              return (
                <button
                  key={lang.code}
                  type="button"
                  role="menuitem"
                  className={`${styles.menuItem} ${isSelected ? styles.menuItemActive : ''}`}
                  onClick={() => {
                    setLocale(lang.code);
                    setIsOpen(false);
                  }}
                >
                  <span className={styles.codeTag}>{lang.code.toUpperCase()}</span>
                  <div className={styles.labelCol}>
                    <span className={styles.nativeLabel}>{lang.nativeName}</span>
                    <span className={styles.englishLabel}>{lang.name}</span>
                  </div>
                  {isSelected && <CheckIcon className={`${styles.checkIcon} ${iconSize.s14}`} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
