// HU1 - Registro e inicio de sesión (Sprint 1)
import { BadRequestException, ConflictException, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

const jwt = new JwtService({ secret: 'secreto-de-prueba', signOptions: { expiresIn: '1h' } });

function prismaFalso(usuarios: any[] = []) {
  return {
    user: {
      findUnique: jest.fn(async ({ where }) => usuarios.find((u) => u.email === where.email) ?? null),
      create: jest.fn(async ({ data }) => {
        const u = { id: 'u-' + (usuarios.length + 1), ...data };
        usuarios.push(u);
        return u;
      }),
    },
  } as any;
}

function contexto(headers: Record<string, string>) {
  const req: any = { headers };
  return { req, ctx: { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext };
}

describe('HU1 - Registro e inicio de sesión', () => {
  describe('AuthService.register', () => {
    it('PU-HU1-01 registra un usuario nuevo y guarda la contraseña cifrada con bcrypt', async () => {
      const prisma = prismaFalso();
      const service = new AuthService(prisma, jwt);
      const r = await service.register('qa@mobileaudit.dev', 'Clave123');
      const guardado = prisma.user.create.mock.calls[0][0].data;
      expect(r.email).toBe('qa@mobileaudit.dev');
      expect(guardado.passwordHash).not.toBe('Clave123');
      expect(await bcrypt.compare('Clave123', guardado.passwordHash)).toBe(true);
    });

    it('PU-HU1-02 devuelve un token JWT con el id y el email del usuario', async () => {
      const service = new AuthService(prismaFalso(), jwt);
      const r = await service.register('qa@mobileaudit.dev', 'Clave123');
      const payload = jwt.verify(r.token);
      expect(payload.sub).toBe(r.id);
      expect(payload.email).toBe('qa@mobileaudit.dev');
    });

    it('PU-HU1-03 rechaza un email ya registrado (409)', async () => {
      const service = new AuthService(prismaFalso([{ id: 'u-1', email: 'qa@mobileaudit.dev', passwordHash: 'x' }]), jwt);
      await expect(service.register('qa@mobileaudit.dev', 'otra')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('AuthService.login', () => {
    const hash = bcrypt.hashSync('Clave123', 10);
    const usuarios = () => [{ id: 'u-1', email: 'qa@mobileaudit.dev', passwordHash: hash }];

    it('PU-HU1-04 inicia sesión con email y contraseña correctos', async () => {
      const r = await new AuthService(prismaFalso(usuarios()), jwt).login('qa@mobileaudit.dev', 'Clave123');
      expect(r.id).toBe('u-1');
      expect(jwt.verify(r.token).sub).toBe('u-1');
    });

    it('PU-HU1-05 rechaza una contraseña incorrecta (401)', async () => {
      await expect(new AuthService(prismaFalso(usuarios()), jwt).login('qa@mobileaudit.dev', 'mala')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('PU-HU1-06 rechaza un email que no existe con el mismo mensaje (401)', async () => {
      const service = new AuthService(prismaFalso(usuarios()), jwt);
      const e1 = await service.login('nadie@mobileaudit.dev', 'Clave123').catch((e) => e);
      const e2 = await service.login('qa@mobileaudit.dev', 'mala').catch((e) => e);
      expect(e1).toBeInstanceOf(UnauthorizedException);
      expect(e1.message).toBe(e2.message);
    });
  });

  describe('AuthController', () => {
    const service = { register: jest.fn(async () => ({ ok: 1 })), login: jest.fn(async () => ({ ok: 2 })) } as any;
    const controller = new AuthController(service);

    it('PU-HU1-07 exige email y contraseña para registrarse (400)', () => {
      expect(() => controller.register({ email: 'qa@mobileaudit.dev' })).toThrow(BadRequestException);
      expect(() => controller.register({ password: 'x' })).toThrow(BadRequestException);
      expect(() => controller.register(undefined as any)).toThrow(BadRequestException);
    });

    it('PU-HU1-08 exige email y contraseña para iniciar sesión (400)', () => {
      expect(() => controller.login({ email: '' , password: 'x' })).toThrow(BadRequestException);
    });

    it('PU-HU1-09 con datos completos delega en el servicio', async () => {
      await expect(controller.register({ email: 'a@b.c', password: 'x' })).resolves.toEqual({ ok: 1 });
      await expect(controller.login({ email: 'a@b.c', password: 'x' })).resolves.toEqual({ ok: 2 });
    });
  });

  describe('JwtAuthGuard', () => {
    const guard = new JwtAuthGuard(jwt);

    it('PU-HU1-10 sin encabezado Authorization responde 401', () => {
      expect(() => guard.canActivate(contexto({}).ctx)).toThrow(UnauthorizedException);
    });

    it('PU-HU1-11 con un token alterado o vencido responde 401', () => {
      const vencido = jwt.sign({ sub: 'u-1', email: 'a@b.c' }, { expiresIn: -10 });
      expect(() => guard.canActivate(contexto({ authorization: 'Bearer abc.def.ghi' }).ctx)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(contexto({ authorization: `Bearer ${vencido}` }).ctx)).toThrow(UnauthorizedException);
    });

    it('PU-HU1-12 con un token válido deja pasar y carga el usuario en la petición', () => {
      const { req, ctx } = contexto({ authorization: `Bearer ${jwt.sign({ sub: 'u-1', email: 'a@b.c' })}` });
      expect(guard.canActivate(ctx)).toBe(true);
      expect(req.user).toEqual({ id: 'u-1', email: 'a@b.c' });
    });
  });
});
