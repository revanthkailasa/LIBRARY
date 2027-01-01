'use strict';

/**
 * Owner: Gurrampally Ganesh
 * Role-Based Access Control (RBAC) and ownership authorization middleware.
 */
const AppError = require('../utils/AppError');

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required before role authorization.', 401, 'AUTH_REQUIRED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access denied. Role '${req.user.role}' is not permitted to perform this action.`,
          403,
          'FORBIDDEN',
          { requiredRoles: allowedRoles },
        ),
      );
    }
    return next();
  };
}

/**
 * Allows staff (admin/librarian) OR the member who owns the target resource ID.
 */
function authorizeSelfOrRoles(paramKey = 'id', staffRoles = ['admin', 'librarian']) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401, 'AUTH_REQUIRED'));
    }
    if (staffRoles.includes(req.user.role)) {
      return next();
    }
    const targetId = Number(req.params[paramKey]);
    if (Number.isInteger(targetId) && targetId === req.user.id) {
      return next();
    }
    return next(new AppError('You can only access your own records.', 403, 'FORBIDDEN'));
  };
}

module.exports = { authorize, authorizeSelfOrRoles };
