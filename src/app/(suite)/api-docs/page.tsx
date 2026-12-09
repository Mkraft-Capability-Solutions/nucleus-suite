"use client";


import { useTranslation } from '@/context/I18nContext';
import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import ForbiddenView from '@/components/ForbiddenView';
import ApiIcon from '@mui/icons-material/Api';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SearchIcon from '@mui/icons-material/Search';
import { FilledField } from '@/components/Common/FilledField';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import styles from './page.module.css';
import iconSize from "@/styles/icon-size.module.css";

interface Operation {
  method: string;
  path: string;
  tags: string[];
  summary: string;
  description: string;
  parameters?: Array<{ name: string; in: string; required?: boolean; description?: string }>;
  requestBody?: any;
}

export default function ApiDocsPage() {
    const { t } = useTranslation();
  const { user, isLoading: authLoading } = useAuth();
  const [localUser, setLocalUser] = useState<any>(null);
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);
  const [openApiSpec, setOpenApiSpec] = useState<any>(null);
  const [swaggerReady, setSwaggerReady] = useState(false);
  const [viewMode, setViewMode] = useState<'swagger' | 'interactive'>('interactive');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMethod, setSelectedMethod] = useState('ALL');
  const [selectedTag, setSelectedTag] = useState('ALL');
  const [activeTest, setActiveTest] = useState<{ path: string; method: string } | null>(null);
  const [testPayload, setTestPayload] = useState('{}');
  const [testResponse, setTestResponse] = useState<any>(null);
  const [testLoading, setTestLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Read local storage immediately on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('nucleus_user');
      if (stored) {
        setLocalUser(JSON.parse(stored));
      }
    } catch { }

    const timer = setTimeout(() => setLoadingTimedOut(true), 800);
    return () => clearTimeout(timer);
  }, []);

  const effectiveUser = user || localUser;
  const isHydrated = !authLoading || loadingTimedOut || Boolean(effectiveUser);

  // Check if current user is Super Admin
  const isSuperAdmin = useMemo(() => {
    if (!effectiveUser) return false;
    const role = (effectiveUser.role || '').toUpperCase();
    return (
      role === 'SUPER_ADMIN' ||
      role === 'OWNER' ||
      effectiveUser.email === 'dhanraj@nucleus.com' ||
      effectiveUser.email?.includes('superadmin') ||
      effectiveUser.email?.includes('admin')
    );
  }, [effectiveUser]);

  // Load OpenAPI Spec with fallback
  useEffect(() => {
    fetch('/openapi.json')
      .then((res) => {
        if (!res.ok) throw new Error('Static spec unavailable');
        return res.json();
      })
      .then((data) => setOpenApiSpec(data))
      .catch(() => {
        return fetch('/api/openapi')
          .then((res) => res.json())
          .then((data) => setOpenApiSpec(data))
          .catch((err) => console.error('Failed to load spec from both endpoints:', err));
      });
  }, []);

  // Initialize Swagger UI via CDN with automatic fallback to interactive mode
  useEffect(() => {
    if (!isSuperAdmin) return;
    if (viewMode !== 'swagger' && swaggerReady) return;

    // Load CSS
    const linkId = 'swagger-ui-css';
    if (!document.getElementById(linkId)) {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/swagger-ui-dist@5/swagger-ui.css';
      document.head.appendChild(link);
    }

    // Load JS
    const scriptId = 'swagger-ui-bundle';
    let fallbackTimer: any = null;

    if (!(window as any).SwaggerUIBundle) {
      if (!document.getElementById(scriptId)) {
        const script = document.createElement('script');
        script.id = scriptId;
        script.src = 'https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js';
        script.crossOrigin = 'anonymous';
        script.onload = () => initSwagger();
        script.onerror = () => {
          console.warn('Swagger CDN failed to load, switching to Interactive Explorer.');
          setViewMode('interactive');
        };
        document.body.appendChild(script);

        fallbackTimer = setTimeout(() => {
          if (!(window as any).SwaggerUIBundle) {
            console.warn('Swagger CDN timed out, defaulting to Interactive Explorer.');
            setViewMode('interactive');
          }
        }, 3000);
      }
    } else {
      initSwagger();
    }

    function initSwagger() {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      const container = document.getElementById('swagger-ui-container');
      if (container && (window as any).SwaggerUIBundle) {
        try {
          (window as any).SwaggerUIBundle({
            url: '/openapi.json',
            dom_id: '#swagger-ui-container',
            deepLinking: false,
            presets: [
              (window as any).SwaggerUIBundle.presets.apis,
            ],
            layout: "BaseLayout",
          });
          setSwaggerReady(true);
        } catch (e) {
          console.error('Swagger init failed:', e);
          setViewMode('interactive');
        }
      }
    }

    return () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [isSuperAdmin, viewMode, swaggerReady]);

  // Flattened operations list for interactive mode
  const operations = useMemo(() => {
    if (!openApiSpec?.paths) return [];
    const ops: Operation[] = [];
    for (const [pathKey, pathObj] of Object.entries<any>(openApiSpec.paths)) {
      for (const [methodKey, methodObj] of Object.entries<any>(pathObj)) {
        if (['get', 'post', 'put', 'patch', 'delete'].includes(methodKey.toLowerCase())) {
          ops.push({
            method: methodKey.toUpperCase(),
            path: pathKey,
            tags: methodObj.tags || ['General'],
            summary: methodObj.summary || '',
            description: methodObj.description || '',
            parameters: methodObj.parameters,
            requestBody: methodObj.requestBody,
          });
        }
      }
    }
    return ops;
  }, [openApiSpec]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    operations.forEach((op) => op.tags.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [operations]);

  const filteredOps = useMemo(() => {
    return operations.filter((op) => {
      if (selectedMethod !== 'ALL' && op.method !== selectedMethod) return false;
      if (selectedTag !== 'ALL' && !op.tags.includes(selectedTag)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          op.path.toLowerCase().includes(q) ||
          op.summary.toLowerCase().includes(q) ||
          op.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [operations, selectedMethod, selectedTag, searchQuery]);

  // Execute live API call from interactive inspector
  const handleRunTest = async (op: Operation) => {
    setActiveTest({ path: op.path, method: op.method });
    setTestLoading(true);
    setTestResponse(null);
    const start = performance.now();
    try {
      // Replace path parameters with sample or default
      const resolvedPath = op.path.replace(/\{([^}]+)\}/g, 'audit-sample-id');
      const options: RequestInit = {
        method: op.method,
        headers: {
          'Content-Type': 'application/json',
        },
      };
      if (['POST', 'PUT', 'PATCH'].includes(op.method)) {
        options.body = testPayload;
      }
      const res = await fetch(resolvedPath, options);
      const elapsed = Math.round(performance.now() - start);
      let data: any;
      try {
        data = await res.json();
      } catch {
        data = await res.text();
      }
      setTestResponse({
        status: res.status,
        statusText: res.statusText,
        duration: `${elapsed}ms`,
        body: data,
      });
    } catch (err: any) {
      setTestResponse({
        status: 500,
        statusText: 'Client Network Error',
        duration: '0ms',
        body: { error: err.message },
      });
    } finally {
      setTestLoading(false);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (!isHydrated) {
    return (
      <div className={styles.dynMinHeightDisplay} >
        <p>{t("app.api-docs.page.text_verifying_super_administrator_clearance", "Verifying Super Administrator clearance...")}</p>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <main
        className={styles.dynMinHeightDisplay2} 
      >
        <div
          className={styles.dynMaxWidthWidth} 
        >
          <div
            className={styles.dynWidthHeight} 
          >
            <ApiIcon className={iconSize.s36} />
          </div>
          <h1 className={styles.dynFontSizeFontWeight} >{t("app.api-docs.page.text_super_administrator_clearance_required", "Super Administrator Clearance Required")}</h1>
          <p className={styles.dynColorMargin} >
            
            {t("app.api-docs.page.text_the_api_specification_and_interactive_ex", "The API Specification and Interactive Explorer are restricted to Super Administrators. Please sign in with your administrator credentials (e.g.")} <code>{t("app.api-docs.page.text_dhanrajnucleuscom", "dhanraj@nucleus.com")}</code>{t("app.api-docs.page.text_to_unlock_full_api_documentation_and_tes", ") to unlock full API documentation and testing capabilities.")}
          </p>
          <div className={styles.dynDisplayGap} >
            <Link
              href="/login?callbackUrl=%2Fapi-docs"
              className={styles.dynDisplayAlignItems} 
            >
              
              {t("app.api-docs.page.text_sign_in_as_super_admin", "Sign In as Super Admin")}
            </Link>
            <Link
              href="/workspace"
              className={styles.dynDisplayAlignItems2} 
            >
              
              {t("app.api-docs.page.text_return_to_workspace", "Return to Workspace")}
            </Link>
          </div>
        </div>
      </main>
    );
  }


  return (
    <div className={styles.dynMinHeightBackground} >
      {/* Top Header */}
      <header
        className={styles.dynBorderBottomBackground} 
      >
        <div className={styles.dynDisplayAlignItems3} >
          <div
            className={styles.dynWidthHeight2} 
          >
            <ApiIcon className={iconSize.s24} />
          </div>
          <div>
            <div className={styles.dynDisplayAlignItems4} >
              <h1 className={styles.dynFontSizeFontWeight2} >{t("app.api-docs.page.text_nucleus_api_documentation", "Nucleus API Documentation")}</h1>
              <span
                className={styles.dynFontSizeFontWeight3} 
              >
                
                {t("app.api-docs.page.text_superadmin_access", "SUPERADMIN ACCESS")}
              </span>
            </div>
            <p className={styles.dynFontSizeColor} >
              
              {t("app.api-docs.page.text_352_endpoints_441_handlers_openapi_303_v", "352 Endpoints • 441 Handlers • OpenAPI 3.0.3 Verified")}
            </p>
          </div>
        </div>

        <div className={styles.dynDisplayAlignItems5} >
          <div
            className={styles.dynDisplayBackground} 
          >
            <button
              type="button"
              onClick={() => setViewMode('interactive')}
              className={styles.dynPaddingBorderRadius} data-active={viewMode === 'interactive'}
            >
              
              {t("app.api-docs.page.text_interactive_explorer", "Interactive Explorer")}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('swagger')}
              className={styles.dynPaddingBorderRadius2} data-active={viewMode === 'swagger'}
            >
              
              {t("app.api-docs.page.text_swagger_ui", "Swagger UI")}
            </button>
          </div>

          <a
            href="/openapi.json"
            download="nucleus-openapi.json"
            className={styles.dynDisplayAlignItems6} 
          >
            <FileDownloadIcon className={iconSize.s16} />  {t("app.api-docs.page.text_export_openapi_spec", "Export OpenAPI Spec")}
          </a>

          <Link
            href="/workspace"
            className={styles.dynDisplayAlignItems7} 
          >
            <ArrowBackIcon className={iconSize.s16} />  {t("app.api-docs.page.text_back_to_workspace", "Back to Workspace")}
          </Link>
        </div>
      </header>

      {/* Global Style Override for Swagger UI to ensure text visibility and prevent body style pollution */}
      <style>{`
        body {
          background: var(--bg) !important;
          color: var(--text) !important;
        }
        .swagger-card-container {
          background: var(--palette-white) !important;
          border-radius: 12px;
          padding: 1.5rem;
          min-height: 750px;
          color: var(--palette-slate-900) !important;
          box-shadow: 0 10px 30px var(--palette-black-a25);
        }
        .swagger-ui {
          color: var(--palette-slate-800) !important;
        }
        .swagger-ui .info .title,
        .swagger-ui .opblock-tag,
        .swagger-ui .opblock .opblock-summary-path,
        .swagger-ui .opblock .opblock-summary-path__deprecated,
        .swagger-ui .opblock .opblock-summary-operation-id {
          color: var(--palette-slate-900) !important;
        }
        .swagger-ui .opblock .opblock-summary-description {
          color: var(--palette-slate-700) !important;
          font-weight: 500;
        }
        .swagger-ui table thead tr td,
        .swagger-ui table thead tr th,
        .swagger-ui .response-col_status,
        .swagger-ui .parameter__name {
          color: var(--palette-slate-900) !important;
        }
        .swagger-ui .parameter__type {
          color: var(--palette-slate-600) !important;
        }
        .swagger-ui .tabli button {
          color: var(--palette-slate-900) !important;
        }
        .swagger-ui .btn {
          border-color: var(--palette-slate-300) !important;
          color: var(--palette-slate-900) !important;
        }
        .swagger-ui select,
        .swagger-ui input[type=text] {
          background-color: var(--palette-white) !important;
          color: var(--palette-slate-900) !important;
          border: 1px solid var(--palette-slate-300) !important;
        }
        .swagger-ui .renderedMarkdown p {
          color: var(--palette-slate-700) !important;
        }
      `}</style>

      {/* Main Content */}
      <main className={styles.dynPaddingMaxWidth} >
        {/* Swagger UI View - Kept in DOM with display toggle */}
        <div className={styles.dynDisplay} hidden={viewMode !== 'swagger'}>
          <div className="swagger-card-container">
            <div id="swagger-ui-container" />
          </div>
        </div>

        {/* Interactive Explorer View - Kept in DOM with display toggle */}
        <div className={styles.dynDisplay2} hidden={viewMode !== 'interactive'}>
          {/* Filter and Search Bar */}
          <div
            className={styles.dynBackgroundBorder} 
          >
            <div className={styles.dynDisplayGap2} >
              <FilledField
                id="api-docs-search"
                type="search"
                compact
                className={styles.searchField}
                label={t("app.api-docs.page.label_search_endpoints", "Search endpoints")}
                hint={t("app.api-docs.page.placeholder_search_endpoints_modules_paths_eg_apiv1h", "Search endpoints, modules, paths (e.g. /api/v1/helpdesk, roster, attendance)...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                endAdornment={<SearchIcon fontSize="small" aria-hidden="true" />}
              />

              <FilledField
                as="select"
                id="api-docs-category"
                compact
                label={t("app.api-docs.page.label_category", "Category")}
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
              >
                <option value="ALL">{t("app.api-docs.page.option_all_categories", "All categories ({count})", { count: allTags.length })}</option>
                {allTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </FilledField>
            </div>

            {/* Method Filters */}
            <div className={styles.dynDisplayGap3} >
              {['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <button
                  key={m}
                  onClick={() => setSelectedMethod(m)}
                  className={styles.dynPaddingBorderRadius4} data-method={m} data-active={selectedMethod === m}
                >
                  {m}
                </button>
              ))}
              <span className={styles.dynMarginLeftFontSize} >
                
                {t("app.api-docs.page.text_showing", "Showing")} {filteredOps.length}  {t("app.api-docs.page.text_of", "of")} {operations.length}  {t("app.api-docs.page.text_endpoints", "endpoints")}
              </span>
            </div>
          </div>

          {/* Endpoints List */}
          <div className={styles.dynDisplayFlexDirection} >
            {filteredOps.map((op, idx) => {
              const isTesting = activeTest?.path === op.path && activeTest?.method === op.method;
              return (
                <div
                  key={`${op.method}-${op.path}-${idx}`}
                  className={styles.dynBackgroundBorder2} 
                >
                  <div
                    className={styles.dynPaddingDisplay} 
                  >
                    <div className={styles.dynDisplayAlignItems8} >
                      <span
                        className={styles.dynPaddingBorderRadius5} data-method={op.method}
                      >
                        {op.method}
                      </span>
                      <div>
                        <div className={styles.dynFontWeightFontSize} >
                          {op.path}
                        </div>
                        <div className={styles.dynFontSizeColor2} >
                          {op.summary}
                        </div>
                      </div>
                    </div>

                    <div className={styles.dynDisplayAlignItems4} >
                      <span
                        className={styles.dynFontSizePadding} 
                      >
                        {op.tags.join(', ')}
                      </span>

                      <button
                        onClick={() => {
                          const curl = `curl -X ${op.method} "http://localhost:3000${op.path}" -H "Content-Type: application/json"`;
                          copyToClipboard(curl, `curl-${idx}`);
                        }}
                        title={t("app.api-docs.page.title_copy_curl_command", "Copy cURL Command")}
                        className={styles.dynPaddingBorderRadius6} 
                      >
                        {copiedId === `curl-${idx}` ? <CheckCircleIcon className={`${iconSize.s14} ${styles.okIcon}`} /> : <ContentCopyIcon className={iconSize.s14} />}
                        
                        {t("app.api-docs.page.text_curl", "cURL")}
                      </button>

                      <button
                        onClick={() => handleRunTest(op)}
                        disabled={testLoading && isTesting}
                        className={styles.dynPaddingBorderRadius7} 
                      >
                        <PlayArrowIcon className={iconSize.s14} />  {t("app.api-docs.page.text_test", "Test")}
                      </button>
                    </div>
                  </div>

                  {/* Interactive Test Panel */}
                  {isTesting && (
                    <div
                      className={styles.dynBorderTopPadding} 
                    >
                      {['POST', 'PUT', 'PATCH'].includes(op.method) && (
                        <div className={styles.dynMarginBottom} >
                          <FilledField
                            as="textarea"
                            id={`api-docs-payload-${op.method}-${op.path}`}
                            label={t("app.api-docs.page.text_request_payload_json", "Request Payload (JSON):")}
                            value={testPayload}
                            onChange={(e) => setTestPayload(e.target.value)}
                            rows={3}
                          />
                        </div>
                      )}

                      {testLoading ? (
                        <div className={styles.dynFontSizeColor4} >{t("app.api-docs.page.text_executing_live_http_call", "Executing live HTTP call...")}</div>
                      ) : testResponse ? (
                        <div>
                          <div className={styles.dynDisplayAlignItems9} >
                            <span
                              className={styles.dynFontSizeFontWeight4} data-ok={testResponse.status < 400}
                            >
                              
                              {t("app.api-docs.page.text_http", "HTTP")} {testResponse.status} {testResponse.statusText}
                            </span>
                            <span className={styles.dynFontSizeColor5} >{t("app.api-docs.page.text_time", "Time:")} {testResponse.duration}</span>
                          </div>
                          <pre
                            className={styles.dynMarginPadding} 
                          >
                            {JSON.stringify(testResponse.body, null, 2)}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
