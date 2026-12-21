// Импортируется первым: окружение для интеграционных тестов задаётся до чтения config.js.
// Тесты работают в отдельной базе (по умолчанию mutual_visits_test) и удаляют её.
import 'dotenv/config'; // чтобы TEST_MONGODB_DB можно было задать в .env

process.env.NODE_ENV = 'test';
process.env.AUTH_MODE = 'demo';
process.env.SIGNATURE_MODE = 'demo';
process.env.MONGODB_DB = process.env.TEST_MONGODB_DB || 'mutual_visits_test';
delete process.env.SMTP_HOST;
