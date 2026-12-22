import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

/**
 * Como JwtAuthGuard, pero nunca corta la petición: si viene un token válido deja al usuario en
 * req.user (para guardar la prueba en su historial); si no viene o no es válido, sigue sin usuario.
 */
@Injectable()
export class OptionalJwtGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (token) {
      try {
        const payload = this.jwt.verify(token);
        req.user = { id: payload.sub, email: payload.email };
      } catch {
        req.user = undefined;
      }
    }
    return true;
  }
}
