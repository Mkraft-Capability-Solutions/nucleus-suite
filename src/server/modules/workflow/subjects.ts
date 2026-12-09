import "server-only";

import { registerSubjectAdapter } from "./service";
import { LEAVE_CODE, leaveAdapter } from "./adapters/leave";
import { REGULARIZATION_CODE, regularizationAdapter } from "./adapters/attendance";
import { JOINER_CODE, joinerAdapter } from "./adapters/joiner";

/** Subject adapters committed inside engine transitions (imported once by `decideTask`). */
registerSubjectAdapter(LEAVE_CODE, leaveAdapter);
registerSubjectAdapter(REGULARIZATION_CODE, regularizationAdapter);
registerSubjectAdapter(JOINER_CODE, joinerAdapter);

export const REGISTERED_SUBJECTS = [LEAVE_CODE, REGULARIZATION_CODE, JOINER_CODE] as const;
