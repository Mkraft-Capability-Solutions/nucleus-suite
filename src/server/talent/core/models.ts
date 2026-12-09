import { z } from 'zod';

export const jobRequisitionSchema = z.object({
  id: z.guid().optional(),
  tenantId: z.guid(),
  title: z.string().min(3),
  department: z.string(),
  status: z.enum(['DRAFT', 'OPEN', 'CLOSED', 'CANCELLED']),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

export type JobRequisition = z.infer<typeof jobRequisitionSchema>;
