// backend/src/shared/business-error.ts

/**
 * Expected domain/validation failure raised by services. Unlike a plain `Error`
 * (which the error handler reports as 500), a BusinessError carries a 4xx status
 * so clients and monitoring can tell "user did something not allowed" apart from
 * real server faults.
 *
 * When no status is given it is inferred from the message so existing service
 * messages keep their meaning without having to annotate every throw site.
 */
export class BusinessError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = BusinessError.nameForStatus(statusCode ?? BusinessError.inferStatus(message));
    this.statusCode = statusCode ?? BusinessError.inferStatus(message);
  }

  static inferStatus(message: string): number {
    const m = message.toLowerCase();
    if (/not found|no encontrad|no existe/.test(m)) return 404;
    if (
      /permission|do not have access|you have no|only .* can|only administrators|no tienes acceso|no tienes permiso|forbidden/.test(m)
    ) {
      return 403;
    }
    if (/already|ya (est|se|fue)|duplicate|duplicad/.test(m)) return 409;
    return 400;
  }

  private static nameForStatus(status: number): string {
    switch (status) {
      case 403:
        return "Forbidden";
      case 404:
        return "Not Found";
      case 409:
        return "Conflict";
      default:
        return "Bad Request";
    }
  }
}
