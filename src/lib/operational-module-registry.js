import { readData, workspaceDataRevision } from '../services/workspace-data.mjs';

export const getOperationalModules = () => readData('lib.operational-module-registry', 'modules');
export const getOperationalNavigationGroups = () => readData('lib.operational-module-registry', 'groups');
export const getOperationalNavigationDomains = () => readData('lib.operational-module-registry', 'domains');

const normalise = (value) => value.toLowerCase().replace(/-/g, '_');

/**
 * Position of the first module for each lookup key, per matching rule; rebuilt when the loaded configuration changes.
 * Menus resolve every item through getOperationalModule on each render, and scanning a fresh copy of the whole
 * registry per call cost most of a second per page.
 */
let lookup = null;

function moduleLookup() {
    const revision = workspaceDataRevision();
    if (lookup?.revision === revision) return lookup;
    const modules = getOperationalModules();
    const rules = { id: new Map(), form: new Map(), formNormalised: new Map(), screen: new Map(), screenNormalised: new Map() };
    const remember = (rule, key, position) => {
        if (!rule.has(key)) rule.set(key, position);
    };
    modules.forEach((item, position) => {
        remember(rules.id, item.id, position);
        if (typeof item.formId === 'string') {
            remember(rules.form, item.formId.toLowerCase(), position);
            remember(rules.formNormalised, normalise(item.formId), position);
        }
        if (typeof item.screenId === 'string') {
            remember(rules.screen, item.screenId.toLowerCase(), position);
            remember(rules.screenNormalised, normalise(item.screenId), position);
        }
    });
    lookup = { revision, modules, ...rules };
    return lookup;
}

/**
 * The first registry module whose id, form id or screen id matches `id` (case-insensitive, `-` and `_` equivalent),
 * as the caller's own copy; undefined when none does or `id` is not a string.
 */
export function getOperationalModule(id) {
    if (!id || typeof id !== 'string') return undefined;
    const { modules, ...rules } = moduleLookup();
    const lower = id.toLowerCase();
    const cleanId = normalise(id);
    const positions = [
        rules.id.get(id),
        rules.id.get(cleanId),
        rules.form.get(lower),
        rules.formNormalised.get(cleanId),
        rules.screen.get(lower),
        rules.screenNormalised.get(cleanId),
    ].filter((position) => position !== undefined);
    return positions.length ? structuredClone(modules[Math.min(...positions)]) : undefined;
}
