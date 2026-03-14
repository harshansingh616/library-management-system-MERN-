import { ApiError } from "../utils/api-error.js";

export function validate({ body, params, query }) {
  return (req, _res, next) => {
    try {
      if (body) req.body = body.parse(req.body);
      if (params) req.params = params.parse(req.params);
      if (query) req.query = query.parse(req.query);
      next();
    } catch (err) {
      // Zod throws an error with issues[]; we return a readable message.
      const message =
        err?.issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ") ||
        "Validation error";
      next(new ApiError(400, message));
    }
  };
}