import { Request, Response, NextFunction } from 'express'
import logger from '../logger'

export const requestLoggerMiddleware = (
    req: Request, res: Response, next: NextFunction
) => {
    const start = Date.now()
    res.on('finish', () => {
        const safePath = (req.path || '').replace(/(\/(?:invite|join)\/)[^/?#]+/g, '$1[REDACTED]')
        logger.info('API_REQUEST', {
            method: req.method,
            path: safePath,
            statusCode: res.statusCode,
            durationMs: Date.now() - start,
            requestId: req.requestId ?? 'unknown',
        })
    })
    next()
}
