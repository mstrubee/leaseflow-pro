/**
 * Volver a la vista de celular después de iniciar sesión (en iPhone, la app
 * agregada a la pantalla de inicio pide su propia sesión). El resto de las
 * rutas sigue entrando por el Inicio.
 */
const KEY = "returnPath";
export const MOBILE_AUTHORIZATIONS_PATH = "/autorizar";

export const rememberReturnPath = (path: string) => {
  if (path === MOBILE_AUTHORIZATIONS_PATH) sessionStorage.setItem(KEY, path);
};
/** No borra al leer: el inicio de sesión navega dos veces. Lo borra la vista al abrirse. */
export const readReturnPath = () => sessionStorage.getItem(KEY) || "/";
export const clearReturnPath = () => sessionStorage.removeItem(KEY);
