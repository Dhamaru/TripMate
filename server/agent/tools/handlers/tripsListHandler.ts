// Trips List Handler - lists trips for authenticated user only.
// userId MUST come from session/context (executor injects); args userId is ignored.

import type { ToolResult } from '../../types';
import { TripModel } from '@shared/schema';

export async function tripsListHandler(
    args: { userId?: string },
    contextUserId?: string,
): Promise<ToolResult> {
    const start = Date.now();
    try {
        const userId = (contextUserId || '').trim();
        if (!userId) {
            return { success: false, error: 'Authenticated userId is required', durationMs: Date.now() - start };
        }
        // If caller attempted to pass a different userId, reject.
        if (args?.userId && String(args.userId).trim() && String(args.userId).trim() !== userId) {
            return { success: false, error: 'userId mismatch', durationMs: Date.now() - start };
        }

        const docs = await TripModel.find({ userId })
            .select('destination startDate endDate status days budget currency')
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();

        return {
            success: true,
            data: {
                trips: docs.map((d: any) => ({
                    id: d._id,
                    destination: d.destination,
                    startDate: d.startDate,
                    endDate: d.endDate,
                    status: d.status,
                    days: d.days,
                    budget: d.budget,
                    currency: d.currency || 'INR',
                })),
                count: docs.length,
            },
            durationMs: Date.now() - start,
        };
    } catch (err: any) {
        return { success: false, error: err.message || 'Failed to list trips', durationMs: Date.now() - start };
    }
}
