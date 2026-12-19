import { Router } from 'express';
import * as platform from '../controllers/platform.controller.js';
import { authorize, protect } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import { idParam } from '../validators/common.js';
import {
  platformAdminCreateSchema,
  platformRestaurantCreateSchema,
  platformRestaurantUpdateSchema,
} from '../validators/platform.validators.js';

/** Platform yöneticisi (super_admin) uçları: /api/v1/platform/... */
const router = Router();
router.use(protect, authorize('super_admin'));

router.get('/restaurants', platform.listRestaurants);
router.post('/restaurants', validate({ body: platformRestaurantCreateSchema }), platform.createRestaurant);
router.patch('/restaurants/:id', validate({ params: idParam, body: platformRestaurantUpdateSchema }), platform.setRestaurantActive);
router.post('/restaurants/:id/admins', validate({ params: idParam, body: platformAdminCreateSchema }), platform.createRestaurantAdmin);

export default router;
