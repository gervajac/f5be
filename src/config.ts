import { existsSync } from 'fs';

// Carga .env en desarrollo local (en Render/hosting las variables vienen del panel).
if (existsSync('.env') && typeof (process as any).loadEnvFile === 'function') {
  (process as any).loadEnvFile('.env');
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Ver .env.example`);
  }
  return value;
}

export function getMongoUri(): string {
  return required('MONGODB_URI');
}

export function getJwtSecret(): string {
  const secret = required('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET debe tener al menos 32 caracteres');
  }
  return secret;
}

export function getCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS || 'https://f5stats.netlify.app,http://localhost:5173';
  return raw.split(',').map((o) => o.trim()).filter(Boolean);
}
