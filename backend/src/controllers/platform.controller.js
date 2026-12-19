import { Restaurant, Table, User } from '../models/index.js';
import { AppError } from '../utils/AppError.js';
import { slugify } from '../utils/text.js';
import { ok } from '../utils/response.js';
import { disconnectRestaurantSockets } from '../sockets/emitter.js';

async function uniqueRestaurantSlug(name) {
  const base = slugify(name) || 'restoran';
  let slug = base;
  for (let i = 2; await Restaurant.exists({ slug }); i++) slug = `${base}-${i}`;
  return slug;
}

const SUMMARY_FIELDS = 'name slug email phone isActive suspendedAt suspendedReason createdAt';

/** Restoranı liste satırı biçimine çevirir (admin sayısı, ilk admin e-postası, masa sayısı). */
function toSummary(restaurant, { admins = [], tableCount = 0 } = {}) {
  const r = restaurant.toObject ? restaurant.toObject() : restaurant;
  return {
    _id: r._id,
    name: r.name,
    slug: r.slug,
    email: r.email,
    phone: r.phone,
    isActive: r.isActive,
    suspendedAt: r.suspendedAt,
    suspendedReason: r.suspendedReason,
    createdAt: r.createdAt,
    adminCount: admins.length,
    firstAdminEmail: admins[0]?.email ?? null,
    tableCount,
  };
}

async function summaryFor(restaurant) {
  const [admins, tableCount] = await Promise.all([
    User.find({ restaurant: restaurant._id, role: 'admin' }).sort({ createdAt: 1 }).select('email').lean(),
    Table.countDocuments({ restaurant: restaurant._id }),
  ]);
  return toSummary(restaurant, { admins, tableCount });
}

export async function listRestaurants(_req, res) {
  const restaurants = await Restaurant.find().sort({ createdAt: -1 }).select(SUMMARY_FIELDS).lean();
  const ids = restaurants.map((r) => r._id);
  const [admins, tables] = await Promise.all([
    User.aggregate([
      { $match: { restaurant: { $in: ids }, role: 'admin' } },
      { $sort: { createdAt: 1 } },
      { $group: { _id: '$restaurant', emails: { $push: '$email' } } },
    ]),
    Table.aggregate([{ $match: { restaurant: { $in: ids } } }, { $group: { _id: '$restaurant', count: { $sum: 1 } } }]),
  ]);
  const adminMap = new Map(admins.map((a) => [a._id.toString(), a.emails.map((e) => ({ email: e }))]));
  const tableMap = new Map(tables.map((t) => [t._id.toString(), t.count]));

  ok(
    res,
    restaurants.map((r) =>
      toSummary(r, { admins: adminMap.get(r._id.toString()) || [], tableCount: tableMap.get(r._id.toString()) || 0 })
    )
  );
}

export async function createRestaurant(req, res) {
  const { name, email, phone } = req.body;
  const restaurant = await Restaurant.create({ name, slug: await uniqueRestaurantSlug(name), email, phone });
  ok(res, toSummary(restaurant), 201);
}

export async function setRestaurantActive(req, res) {
  const { isActive, reason } = req.body;
  const update = isActive
    ? { $set: { isActive: true }, $unset: { suspendedAt: 1, suspendedBy: 1, suspendedReason: 1 } }
    : {
        $set: { isActive: false, suspendedAt: new Date(), suspendedBy: req.user._id, ...(reason && { suspendedReason: reason }) },
        ...(!reason && { $unset: { suspendedReason: 1 } }),
      };
  const restaurant = await Restaurant.findByIdAndUpdate(req.validated.params.id, update, { returnDocument: 'after' });
  if (!restaurant) throw AppError.notFound('Restoran bulunamadı.', 'RESTAURANT_NOT_FOUND');
  if (!isActive) disconnectRestaurantSockets(restaurant._id);
  ok(res, await summaryFor(restaurant));
}

export async function createRestaurantAdmin(req, res) {
  const restaurant = await Restaurant.findById(req.validated.params.id);
  if (!restaurant) throw AppError.notFound('Restoran bulunamadı.', 'RESTAURANT_NOT_FOUND');

  const { name, email, password, phone } = req.body;
  if (await User.exists({ email })) throw AppError.conflict('Bu e-posta adresi zaten kayıtlı.', 'EMAIL_TAKEN');

  const user = await User.create({ restaurant: restaurant._id, name, email, password, phone, role: 'admin' });
  ok(res, { user, restaurant: await summaryFor(restaurant) }, 201);
}

export async function listRestaurantAdmins(req, res) {
  const restaurantId = req.validated.params.id;
  if (!(await Restaurant.exists({ _id: restaurantId }))) throw AppError.notFound('Restoran bulunamadı.', 'RESTAURANT_NOT_FOUND');
  const admins = await User.find({ restaurant: restaurantId, role: 'admin' })
    .sort({ createdAt: 1 })
    .select('name email isActive createdAt')
    .lean();
  ok(res, admins);
}

/** Restoran admininin şifresini sıfırlar; pre-save hook passwordChangedAt'i günceller, eski token'lar geçersizleşir. */
export async function resetRestaurantAdminPassword(req, res) {
  const { id, userId } = req.validated.params;
  // Yalnız bu restorana ait "admin" rolündeki kullanıcı; başka restoranın kullanıcısı ve super_admin bulunamaz.
  const user = await User.findOne({ _id: userId, restaurant: id, role: 'admin' });
  if (!user) throw AppError.notFound('Yönetici bulunamadı.', 'USER_NOT_FOUND');
  user.password = req.body.password;
  await user.save();
  ok(res, { _id: user._id, name: user.name, email: user.email, isActive: user.isActive, createdAt: user.createdAt });
}
