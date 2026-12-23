import path from "path";
import type { NextFunction, Request, Response } from "express";
import type { FileFilterCallback } from "multer";
import { BadRequestError } from "../errors";

// multer's fileFilter only sees file.mimetype, which is the client-supplied
// Content-Type header on the multipart form part — an attacker can upload
// a file named "evil.html" with Content-Type: image/jpeg and the MIME check
// alone passes it straight through. Since the destination filename reuses
// path.extname(file.originalname), that .html extension survives onto disk
// and gets served back at /uploads/... with a real text/html Content-Type
// by express.static, which is a stored-file same-origin XSS vector — no
// image ever needs to be decoded for this exploit to work. Extension
// allowlisting closes it: even if the MIME header lies, only these
// extensions can ever land on disk.
const ALLOWED_IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]);

// The declared type is stored and served back as-is, so it must be a safe
// raster type too: "evil.png" declared as image/svg+xml used to pass.
export const SAFE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg", // non-standard, sent by some phones
  "image/png",
  "image/gif",
  "image/webp",
]);

export function isAllowedImageUpload(file: { mimetype: string; originalname: string }): boolean {
  if (!SAFE_IMAGE_TYPES.has(file.mimetype.toLowerCase())) return false;
  const ext = path.extname(file.originalname).toLowerCase();
  return ALLOWED_IMAGE_EXTENSIONS.has(ext);
}

export function imageFileFilter(_req: Request, file: Express.Multer.File, cb: FileFilterCallback) {
  if (isAllowedImageUpload(file)) {
    cb(null, true);
  } else {
    cb(null, false);
  }
}

function hasSignature(buffer: Buffer, signature: number[]): boolean {
  return signature.every((byte, index) => buffer[index] === byte);
}

export function isValidImageBuffer(buffer: Buffer, mimetype: string): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  const type = mimetype.toLowerCase();
  switch (type) {
    case "image/jpeg":
    case "image/jpg":
      return hasSignature(buffer, [0xff, 0xd8, 0xff]);
    case "image/png":
      return hasSignature(buffer, [0x89, 0x50, 0x4e, 0x47]);
    case "image/gif":
      return hasSignature(buffer, [0x47, 0x49, 0x46, 0x38]); // GIF8
    case "image/webp":
      return (
        hasSignature(buffer, [0x52, 0x49, 0x46, 0x46]) && // RIFF
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50 // WEBP
      );
    default:
      return false;
  }
}

export function assertSafeImageBuffer(file: { buffer: Buffer; mimetype: string }) {
  if (!isValidImageBuffer(file.buffer, file.mimetype)) {
    throw new BadRequestError("Invalid image file");
  }
}

export function validateUploadedImages(req: Request, _res: Response, next: NextFunction) {
  try {
    const files: Express.Multer.File[] = [];
    if (req.file) files.push(req.file);
    if (Array.isArray(req.files)) files.push(...(req.files as Express.Multer.File[]));
    for (const file of files) {
      assertSafeImageBuffer(file);
    }
    next();
  } catch (err) {
    next(err);
  }
}
