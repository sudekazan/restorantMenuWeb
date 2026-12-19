import { z } from 'zod';
import { email, objectId, password } from './common.js';
import { userCreateSchema } from './admin.validators.js';

export const platformRestaurantCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: email.optional(),
  phone: z.string().trim().max(20).optional(),
});

export const platformRestaurantUpdateSchema = z.object({
  isActive: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/** Restoranın admin hesabı: kurallar yöneticinin personel eklemesiyle aynı, rol her zaman "admin". */
export const platformAdminCreateSchema = userCreateSchema.omit({ role: true });

/** Restoran admininin şifresini sıfırlama: şifre kuralı personel sıfırlamasıyla aynı. */
export const platformAdminParams = z.object({ id: objectId, userId: objectId });
export const platformAdminPasswordSchema = z.object({ password });
