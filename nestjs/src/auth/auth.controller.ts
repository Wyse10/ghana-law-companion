import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { IsEmail, IsString, MaxLength, MinLength } from "class-validator";
import { Request, Response } from "express";
import { AuthService } from "./auth.service";
import { assertSameOrigin, readCookie } from "./auth.guard";
import { createOpaqueToken } from "./password";
import { SameOriginGuard } from "./same-origin.guard";

const SESSION_COOKIE = "ghana_law_session";
const OAUTH_STATE_COOKIE = "ghana_google_state";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

class EmailDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

class CredentialsDto extends EmailDto {
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;
}

class VerificationDto {
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  token!: string;
}

class PasswordResetDto extends VerificationDto {
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;
}

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  register(@Body() request: CredentialsDto) {
    return this.authService.register(request.email, request.password);
  }

  @Post("login")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() request: CredentialsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(request.email, request.password);
    response.setHeader("Set-Cookie", this.sessionCookie(result.token));
    return { user: result.user };
  }

  @Get("me")
  async me(@Req() request: Request) {
    return {
      user: await this.authService.currentUser(
        readCookie(request, SESSION_COOKIE),
      ),
    };
  }

  @Get("options")
  options() {
    return { googleSignInEnabled: this.authService.googleSignInEnabled };
  }

  @Post("logout")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertSameOrigin(request);
    await this.authService.logout(readCookie(request, SESSION_COOKIE));
    response.setHeader("Set-Cookie", this.clearCookie(SESSION_COOKIE));
    return { message: "Signed out." };
  }

  @Post("verification/resend")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  resendVerification(@Body() request: EmailDto) {
    return this.authService.resendVerification(request.email);
  }

  @Post("verification/confirm")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Body() request: VerificationDto) {
    return this.authService.verifyEmail(request.token);
  }

  @Post("password-reset/request")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  requestPasswordReset(@Body() request: EmailDto) {
    return this.authService.requestPasswordReset(request.email);
  }

  @Post("password-reset/confirm")
  @UseGuards(SameOriginGuard)
  @HttpCode(HttpStatus.OK)
  confirmPasswordReset(@Body() request: PasswordResetDto) {
    return this.authService.confirmPasswordReset(
      request.token,
      request.password,
    );
  }

  @Get("google")
  async google(
    @Res() response: Response,
  ): Promise<void> {
    const state = createOpaqueToken();
    const url = await this.authService.createGoogleAuthorizationUrl(state);
    response.setHeader("Set-Cookie", this.stateCookie(state));
    response.redirect(url);
  }

  @Get("google/callback")
  async googleCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const expectedState = readCookie(request, OAUTH_STATE_COOKIE);
    if (!code || !state || !expectedState || state !== expectedState) {
      response.setHeader("Set-Cookie", this.clearCookie(OAUTH_STATE_COOKIE));
      response.redirect(`${this.authService.appOrigin}/?auth_error=google`);
      return;
    }

    try {
      const result = await this.authService.completeGoogleSignIn(code);
      response.setHeader("Set-Cookie", [
        this.sessionCookie(result.token),
        this.clearCookie(OAUTH_STATE_COOKIE),
      ]);
      response.redirect(this.authService.appOrigin);
    } catch {
      response.setHeader("Set-Cookie", this.clearCookie(OAUTH_STATE_COOKIE));
      response.redirect(`${this.authService.appOrigin}/?auth_error=google`);
    }
  }

  private sessionCookie(token: string): string {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure}`;
  }

  private stateCookie(state: string): string {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure}`;
  }

  private clearCookie(name: string): string {
    const path = name === OAUTH_STATE_COOKIE ? "/api/auth/google/callback" : "/";
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return `${name}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
}
