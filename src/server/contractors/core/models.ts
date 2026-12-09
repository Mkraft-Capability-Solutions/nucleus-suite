import { z } from 'zod';

export const contractorSchema = z.object({
  id: z.guid().optional(),
  tenantId: z.guid(),
  contractorName: z.string().min(2),
  agencyId: z.guid().optional().nullable(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'TERMINATED']),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

export type Contractor = z.infer<typeof contractorSchema>;
