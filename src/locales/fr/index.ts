import assistant from './assistant.json';
import publicContent from './public.json';
import errors from './errors.json';
import enums from './enums.json';
import common from './common.json';
import auth from './auth.json';
import leave from './leave.json';
import attendance from './attendance.json';
import payroll from './payroll.json';
import workflow from './workflow.json';
import people from './people.json';
import navigation from './navigation.json';
import validation from './validation.json';
import reports from './reports.json';
// Interface namespaces translated for this locale; any namespace not listed falls back to English.
import interfaceOverlay from './interface.json';

export const fr = {
  ...interfaceOverlay,
  common,
  auth,
  leave,
  attendance,
  payroll,
  workflow,
  people,
  navigation,
  validation,
  reports,
  enums,
  errors,
  assistant,
  publicContent,
};

export default fr;
