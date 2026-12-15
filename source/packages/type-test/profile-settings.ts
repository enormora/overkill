import { z } from 'zod';

export const typeTestSettingsSchema = z.strictObject({ projectConfigPath: z.string().min(1) }).readonly();

export type TypeTestSettings = z.output<typeof typeTestSettingsSchema>;
