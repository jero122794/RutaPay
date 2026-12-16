// frontend/lib/api-error.ts
import axios from "axios";

const TRANSLATIONS: Array<[RegExp, string]> = [
  [/not found/i, "No se encontró el registro solicitado."],
  [/do not have access|no tienes acceso|forbidden/i, "No tienes acceso a este recurso."],
  [/permission/i, "No tienes permiso para realizar esta acción."],
  [/already reversed/i, "Este pago ya fue anulado."],
  [/validation error/i, "Revisa los datos del formulario."]
];

/** User-facing message from an API/axios error (Spanish, never blames the user). */
export const getApiErrorMessage = (error: unknown, fallback = "No se pudo completar la acción. Intenta de nuevo."): string => {
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return "Sin conexión con el servidor. Revisa tu internet e intenta de nuevo.";
    }
    const message = (error.response.data as { message?: string } | undefined)?.message;
    if (!message) return fallback;
    const translated = TRANSLATIONS.find(([re]) => re.test(message));
    return translated ? translated[1] : message;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
};
