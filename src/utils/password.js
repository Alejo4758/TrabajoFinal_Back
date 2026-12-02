// Reglas de contraseña segura: las mismas que PASSWORD_RULES de src/utils/constants.js del front.
// El front las muestra mientras se escribe, pero el back no puede confiar en eso: cualquiera puede llamar a la API directo.

// bcrypt solo usa los primeros 72 bytes: más largo no suma seguridad y dos contraseñas distintas podrían dar el mismo hash
export const PASSWORD_MAX_BYTES = 72;

export const PASSWORD_RULES = [
  { id: "length", label: "al menos 8 caracteres", test: (pwd) => pwd.length >= 8 },
  { id: "upper", label: "una letra mayúscula (A-Z)", test: (pwd) => /[A-Z]/.test(pwd) },
  { id: "lower", label: "una letra minúscula (a-z)", test: (pwd) => /[a-z]/.test(pwd) },
  { id: "number", label: "un número (0-9)", test: (pwd) => /\d/.test(pwd) },
  { id: "special", label: "un carácter especial (!@#$%...)", test: (pwd) => /[^A-Za-z0-9\s]/.test(pwd) },
  { id: "noSpaces", label: "sin espacios en blanco", test: (pwd) => !/\s/.test(pwd) },
];

// Devuelve { error } con las reglas que no se cumplen, o {} si la contraseña es válida
export const validatePassword = (password) => {
  if (typeof password !== "string" || password.length === 0) {
    return { error: "La contraseña es obligatoria." };
  }

  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    return { error: `La contraseña es demasiado larga (máximo ${PASSWORD_MAX_BYTES} caracteres).` };
  }

  const failed = PASSWORD_RULES.filter((rule) => !rule.test(password));
  if (failed.length > 0) {
    return {
      error: `La contraseña no cumple con los requisitos de seguridad. Requisitos pendientes: ${failed.map((r) => r.label).join(", ")}.`,
      failedRules: failed.map((r) => r.id),
    };
  }

  return {};
};
