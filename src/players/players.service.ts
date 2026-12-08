import { Injectable, HttpException, HttpStatus, Logger, OnModuleInit, UnauthorizedException, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Players } from './schemas/players.schema';
import { League } from 'src/league/schemas/league.schema';
import * as jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config';
import { hashPassword, verifyPassword } from '../auth/password';
import { clearFailedLogins, isLoginBlocked, registerFailedLogin } from '../auth/login-throttle';
import { optionalImageUrl, optionalString, requireObjectId, requireString } from '../validation';

@Injectable()
export class PlayersService implements OnModuleInit {
    private readonly logger = new Logger(PlayersService.name);

    constructor(
        @InjectModel(Players.name) private playersModel: Model<Players>,
        @InjectModel(League.name) private leagueModel: Model<League>,
    ) {}

    async onModuleInit() {
        await this.hashLegacyPasswords();
        await this.seedAdmin();
    }

    // Migra contraseñas viejas guardadas en texto plano a hash.
    private async hashLegacyPasswords() {
        const legacy = await this.playersModel
            .find({ password: { $type: 'string', $not: /^scrypt\$/ } })
            .select('+password')
            .exec();
        for (const player of legacy) {
            if (!player.password) continue;
            player.password = hashPassword(player.password);
            await player.save();
        }
        if (legacy.length > 0) {
            this.logger.log(`Contraseñas migradas a hash: ${legacy.length}`);
        }
    }

    // ADMIN_USER / ADMIN_PASSWORD: crea ese admin si no existe; si existe, le pone esa clave y lo hace admin.
    // Sirve para recuperar el acceso desde el panel del hosting cuando se olvida la contraseña.
    private async seedAdmin() {
        const fullname = process.env.ADMIN_USER;
        const password = process.env.ADMIN_PASSWORD;
        if (!fullname || !password) return;
        if (password.length < 10) {
            this.logger.warn('ADMIN_PASSWORD tiene menos de 10 caracteres: no se crea el admin inicial');
            return;
        }
        const existing = await this.playersModel.findOne({ fullname }).select('+password').exec();
        if (existing) {
            if (existing.admin === true && existing.password && verifyPassword(password, existing.password)) return;
            existing.password = hashPassword(password);
            existing.admin = true;
            await existing.save();
            this.logger.log(`Clave de admin actualizada desde ADMIN_PASSWORD: ${fullname}`);
            return;
        }
        await new this.playersModel({ fullname, password: hashPassword(password), admin: true }).save();
        this.logger.log(`Admin inicial creado: ${fullname}`);
    }

    async loginUser(loginData: any, clientKey: string) {
        // Exigir strings evita inyección de operadores de Mongo ({ "$ne": null }).
        const fullname = requireString(loginData?.fullname, 'fullname');
        const password = requireString(loginData?.password, 'password', 200);

        if (isLoginBlocked(clientKey)) {
            throw new HttpException('Demasiados intentos, probá más tarde', HttpStatus.TOO_MANY_REQUESTS);
        }

        const user = await this.playersModel.findOne({ fullname }).select('+password').exec();
        if (!user || !verifyPassword(password, user.password)) {
            registerFailedLogin(clientKey);
            throw new UnauthorizedException('Credenciales incorrectas');
        }
        clearFailedLogins(clientKey);

        const token = jwt.sign(
            { id: user.id, fullname: user.fullname, admin: user.admin === true },
            getJwtSecret(),
            { expiresIn: '60d', algorithm: 'HS256' },
        );
        return { token };
    }

    async getPlayers() {
        const players = await this.playersModel.find().exec();
        return {
            message: 'Jugadores encontrados exitosamente',
            count: players.length,
            players,
        };
    }

    async postPlayer(playerData: any) {
        // Solo se aceptan campos conocidos: nunca `admin` ni otros desde el body.
        const fullname = requireString(playerData?.fullname, 'fullname');
        const image = optionalImageUrl(playerData?.image);
        const sex = optionalString(playerData?.sex, 'sex', 20);
        const password = optionalString(playerData?.password, 'password', 200);
        const leagueId = playerData?.leagueId ? requireObjectId(playerData.leagueId, 'leagueId') : undefined;

        const duplicateUser = await this.playersModel.findOne({ fullname }).exec();
        if (duplicateUser) {
            throw new BadRequestException('El usuario ya existe');
        }

        const league = leagueId ? await this.leagueModel.findById(leagueId).exec() : null;
        if (leagueId && !league) {
            throw new NotFoundException('Liga no encontrada');
        }

        const newPlayer = new this.playersModel({
            fullname,
            ...(image ? { image } : {}),
            ...(sex ? { sex } : {}),
            ...(password ? { password: hashPassword(password) } : {}),
        });
        const savedPlayer = await newPlayer.save();

        if (league) {
            league.players.push(savedPlayer.id);
            await league.save();
        }

        return {
            message: 'Jugador creado exitosamente',
            player: {
                _id: savedPlayer.id,
                fullname: savedPlayer.fullname,
                image: savedPlayer.image,
                sex: savedPlayer.sex,
                admin: savedPlayer.admin,
                createdAt: savedPlayer.createdAt,
            },
        };
    }
}
