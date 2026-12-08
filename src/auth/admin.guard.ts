import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config';

// Solo deja pasar requests con un JWT válido de un usuario admin.
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const header = request.headers?.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token no proporcionado');
    }
    let payload: any;
    try {
      payload = jwt.verify(header.slice('Bearer '.length), getJwtSecret(), { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Token inválido');
    }
    if (!payload || payload.admin !== true) {
      throw new ForbiddenException('Se requiere ser administrador');
    }
    request.user = payload;
    return true;
  }
}
