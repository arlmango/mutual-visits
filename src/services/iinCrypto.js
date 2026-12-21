import { config } from '../config.js';
import { createIinCrypto } from '../domain/iin.js';

export const iinCrypto = createIinCrypto(config.iinEncKey, config.iinHmacKey);
