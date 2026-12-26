// Значения для локальной демонстрации без .env. Они лежат в открытом коде и ничего не защищают,
// поэтому с настоящими людьми (OIDC или ЭЦП) приложение с ними не запускается: см. npm run secrets.
export const DEV_SECRETS = {
  SESSION_SECRET: 'dev-only-session-secret-change-me',
  IIN_ENC_KEY: 'dev-only-iin-encryption-key',
  IIN_HMAC_KEY: 'dev-only-iin-hmac-key',
};
