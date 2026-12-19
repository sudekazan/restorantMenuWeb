import { Router } from 'express';
import * as platform from '../controllers/platform.controller.js';
import { authorize, protect } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import { idParam } from '../validators/common.js';
import {
  platformAdminCreateSchema,
  platformAdminParams,
  platformAdminPasswordSchema,
  platformRestaurantCreateSchema,
  platformRestaurantUpdateSchema,
} from '../validators/platform.validators.js';

/** Platform yöneticisi (super_admin) uçları: /api/v1/platform/... */
const router = Router();
router.use(protect, authorize('super_admin'));

router.get('/restaurants', platform.listRestaurants);
router.post('/restaurants', validate({ body: platformRestaurantCreateSchema }), platform.createRestaurant);
router.patch('/restaurants/:id', validate({ params: idParam, body: platformRestaurantUpdateSchema }), platform.setRestaurantActive);
router.get('/restaurants/:id/admins', validate({ params: idParam }), platform.listRestaurantAdmins);
router.post('/restaurants/:id/admins', validate({ params: idParam, body: platformAdminCreateSchema }), platform.createRestaurantAdmin);
router.patch(
  '/restaurants/:id/admins/:userId/password',
  validate({ params: platformAdminParams, body: platformAdminPasswordSchema }),
  platform.resetRestaurantAdminPassword
);

export default router;
