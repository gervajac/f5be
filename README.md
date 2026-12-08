# Futbol 5 APP — backend

API NestJS + MongoDB para llevar las estadísticas de los partidos de fútbol 5.
Frontend: repo `f5fe` (https://f5stats.netlify.app).

## Variables de entorno

Ver `.env.example`. Nunca commitear `.env`.

| Variable | Para qué |
|---|---|
| `MONGODB_URI` | Conexión a MongoDB (obligatoria) |
| `JWT_SECRET` | Firma de los tokens, mínimo 32 caracteres (obligatoria) |
| `CORS_ORIGINS` | Orígenes permitidos, separados por coma |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Admin inicial; se crea al arrancar si no existe |
| `PORT` | Puerto (default 3002) |

## Desarrollo

```bash
docker run -d --name f5-mongo-dev -p 127.0.0.1:27027:27017 mongo:7
cp .env.example .env   # completar valores
npm install
npm run start:dev
```

## Tests

```bash
E2E_MONGODB_URI=mongodb://127.0.0.1:27027/f5test npm run test:e2e
```

Sin `E2E_MONGODB_URI` se usa un Mongo en memoria.

## Seguridad

- Lecturas (`GET`) públicas; todas las escrituras requieren token de admin.
- Contraseñas guardadas con hash (scrypt) y nunca devueltas por la API.
- Login con límite de intentos fallidos por IP.
