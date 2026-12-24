import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireAdminSecret } from "../middleware/adminAuth.middleware";
import { readDailyCounts } from "../services/dailyCounts";

const router = Router();

router.get(
  "/daily",
  requireAdminSecret,
  asyncHandler(async (req, res) => {
    const days = Math.min(366, Math.max(1, parseInt(String(req.query.days), 10) || 30));
    res.json(await readDailyCounts(days));
  }),
);

export default router;
