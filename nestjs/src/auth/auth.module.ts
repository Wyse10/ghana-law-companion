import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { SessionGuard } from "./auth.guard";
import { DatabaseService } from "./database.service";
import { EmailService } from "./email.service";
import { SameOriginGuard } from "./same-origin.guard";

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionGuard,
    SameOriginGuard,
    DatabaseService,
    EmailService,
  ],
  exports: [AuthService, SessionGuard],
})
export class AuthModule {}
