/** An error the API reports to the caller with a specific HTTP status. */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Read-only demo mode: let reads through and refuse anything that would
 * change data. The one POST still allowed is a CSV dry run, which validates
 * a file and writes nothing.
 */
export function readOnlyGuard(req, res, next) {
  if (!req.app.locals.readOnly || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const isDryRun = req.method === 'POST' && req.path === '/imports/outages' && req.body?.dry_run === true;
  if (isDryRun) return next();
  return next(new ApiError(403, 'read_only', 'This is a read-only demo, so changes are turned off.'));
}

export const notFound = (what) => new ApiError(404, 'not_found', `${what} not found`);

/** `details` is a list of { field, message } the client shows next to inputs. */
export const invalid = (details, message = 'Request failed validation') =>
  new ApiError(422, 'validation_error', message, details);

/** Parse `input` with a zod schema or throw a 422 listing every problem. */
export function parse(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw invalid(
    result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  );
}

// Express error-handling middleware is recognised by its four arguments.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'too_large', message: 'Request body is too large' } });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_json', message: 'Request body is not valid JSON' } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'internal_error', message: 'Unexpected server error' } });
}
