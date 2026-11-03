import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { envs } from '../../config/envs.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: envs.jwtSecret,
      passReqToCallback: true,
    });
  }

  async validate(
    req: any,
    payload: {
      sub: string;
      ownersub?: string | null;
    },
  ) {
    const { sub } = payload;
    if ((payload as { type?: string }).type === 'staff') {
      throw new UnauthorizedException('Token de Staff no válido para Owner');
    }

    const token = req.headers.authorization?.replace('Bearer ', '');

    if (!sub) {
      throw new UnauthorizedException('Token inválido o incompleto');
    }

    const user = await this.userRepository.findOneBy({ id: sub });

    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Usuario desactivado');
    }

    return user;
  }
}
