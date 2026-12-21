/** Ошибка предметной области: code — ключ строки i18n (err_*, sigerr_*). */
export class AppError extends Error {
  constructor(status, code, details = undefined) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = () => new AppError(404, 'err_not_found');
export const forbidden = () => new AppError(403, 'err_forbidden');
