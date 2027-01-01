'use strict';

const AppError = require('../utils/AppError');

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    field: issue.path.join('.') || 'root',
    message: issue.message,
  }));
}

function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      return next(
        new AppError(
          `Validation failed for request ${source}.`,
          400,
          'VALIDATION_ERROR',
          formatZodIssues(result.error.issues),
        ),
      );
    }
    req[source] = result.data;
    return next();
  };
}

module.exports = { validate };
