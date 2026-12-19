import multer from 'multer';
import { AppError } from '../utils/AppError.js';
import { IMAGE_TYPES } from '../storage/index.js';

/**
 * Tek görsel yükleme (form-data alanı: "image"). Dosya belleğe alınır (en fazla 3 MB);
 * diske ya da S3'e yazmayı controller, depolama katmanı (src/storage) üzerinden yapar.
 */
export const uploadProductImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_TYPES[file.mimetype]) return cb(null, true);
    cb(AppError.badRequest('Yalnızca JPG, PNG veya WEBP görseller yüklenebilir.', 'INVALID_FILE_TYPE'));
  },
}).single('image');
