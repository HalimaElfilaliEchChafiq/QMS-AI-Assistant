import { z } from 'zod';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Fields needed to open an 8D report; shared by the form and the API route. */
export const newEightDSchema = z.object({
  reference: z
    .string()
    .trim()
    .min(3, 'The reference needs at least 3 characters.')
    .max(40)
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, 'Use letters, digits and dashes, for example 8D-2026-020.'),
  title: z.string().trim().min(3, 'Describe the complaint in a few words.').max(200),
  customer: z.string().trim().min(1, 'Name the customer.').max(120),
  part: z.string().trim().min(1, 'Name the part.').max(120),
  receivedOn: z.string().regex(ISO_DATE, 'Use a date.'),
});

export type NewEightD = z.infer<typeof newEightDSchema>;
