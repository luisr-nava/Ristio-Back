import { ConflictException, Injectable } from '@nestjs/common';
import { CreateAuthDto } from './dto/create-auth.dto.js';
import { UpdateAuthDto } from './dto/update-auth.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from './entities/user.entity.js';
import { DeepPartial, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly authRepository: Repository<User>,
  ) {}
  async create(createUserDto: CreateUserDto) {
    const { password, ...user } = createUserDto;
    const createUserPayload: DeepPartial<User> = {
      ...user,
      password: bcrypt.hashSync(password, 10),
    };
    await this.validateEmailUnique(user.email);

    const newUser = this.authRepository.create(createUserPayload);

    const savedUser = await this.authRepository.save(newUser);
    // await this.sendVerificationCode(
    //   savedUser.id,
    //   savedUser.email,
    //   savedUser.fullName,
    // );

    return {
      message:
        'Usuario creado correctamente. Se ha enviado un código de verificación a tu email',
      userId: savedUser.id,
    };
  }

  findAll() {
    return `This action returns all auth`;
  }

  findOne(id: number) {
    return `This action returns a #${id} auth`;
  }

  update(id: number, updateAuthDto: UpdateAuthDto) {
    return `This action updates a #${id} auth`;
  }

  remove(id: number) {
    return `This action removes a #${id} auth`;
  }

  private async validateEmailUnique(email: string): Promise<void> {
    const userExist = await this.authRepository.findOne({
      where: { email },
    });
    if (userExist) {
      throw new ConflictException(`El email ${email} ya está registrado.`);
    }
  }
}
